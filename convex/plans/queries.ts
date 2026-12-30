import { v } from "convex/values";
import { query, type QueryCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";
import {
  esPaciente,
  getAuthenticatedUser,
  tieneGestion,
} from "../_helpers/permissions";
import {
  clinicaPermitida,
  loadPlanesPermitidos,
  resolveAndAssertPacienteAndClinic,
} from "../_helpers/patientAccess";
import { assertCanAccessPlan } from "../_helpers/authorization";
import { batchGetMap } from "../_helpers/batchGet";
import { getDateOffsetInTz, getDiaSemana } from "../_helpers/datetime";
import { getPatientToday, getPatientTz, TzCache } from "../_helpers/patientTz";
import {
  getExpectedExercisesForPatientOnDate,
  loadPlanesPaciente,
} from "../_helpers/expectedExercises";
import { isPlanEnCurso, planHaContado } from "../_helpers/planStatus";

function fullName(user: Doc<"users"> | undefined): string {
  if (!user) return "";
  return `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim();
}

// Adjunta `pacienteNombre`/`fisioNombre` derivados al vuelo. Sustituye a la
// denormalización previa en schema.
async function attachUserNames(ctx: QueryCtx, plans: Doc<"plans">[]) {
  const userIds = [
    ...plans.map((p) => p.pacienteId),
    ...plans.map((p) => p.fisioId),
  ];
  const [usersMap, sucesorExiste] = await Promise.all([
    batchGetMap<"users">(ctx, userIds),
    loadSucesorExiste(ctx, plans),
  ]);
  return plans.map((p) => ({
    ...p,
    pacienteNombre: fullName(usersMap.get(p.pacienteId)),
    fisioNombre: fullName(usersMap.get(p.fisioId)),
    sucesorExiste: sucesorExiste.get(p._id) ?? false,
  }));
}

// `sucesorExiste`: true si el plan tiene `planSucesor` y ese sucesor sigue
// existiendo, en cualquier estado: una versión sucesora cancelada es el
// último eslabón válido de un plan eliminado y se puede consultar. El cliente
// lo usa para no ofrecer "Ver versión más reciente" hacia un plan borrado.
async function loadSucesorExiste(
  ctx: QueryCtx,
  plans: Doc<"plans">[],
): Promise<Map<Id<"plans">, boolean>> {
  const sucesorIds = plans.map((p) => p.planSucesor).filter((id) => id != null);
  const sucesores = sucesorIds.length
    ? await batchGetMap<"plans">(ctx, sucesorIds)
    : new Map<Id<"plans">, Doc<"plans">>();
  const out = new Map<Id<"plans">, boolean>();
  for (const p of plans) {
    const s = p.planSucesor ? sucesores.get(p.planSucesor) : undefined;
    out.set(p._id, !!s);
  }
  return out;
}

// Carga los planExercises de cada plan + el catálogo de exercises asociado
// en lote, evitando el patrón N+1 anterior (1 query por plan + 1 por ejercicio).
async function enrichPlans(ctx: QueryCtx, plans: Doc<"plans">[]) {
  const allPlanExercises = await Promise.all(
    plans.map((p) =>
      ctx.db
        .query("planExercises")
        .withIndex("by_planId_sort", (q) => q.eq("planId", p._id))
        .collect(),
    ),
  );

  const exerciseIds = allPlanExercises
    .flat()
    .map((pe) => pe.exerciseId)
    .filter(Boolean);
  const userIds = [
    ...plans.map((p) => p.pacienteId),
    ...plans.map((p) => p.fisioId),
  ];
  const [exercisesMap, usersMap, sucesorExiste] = await Promise.all([
    batchGetMap<"exercises">(ctx, exerciseIds),
    batchGetMap<"users">(ctx, userIds),
    loadSucesorExiste(ctx, plans),
  ]);

  return plans.map((plan, i) => {
    const ejercicios = (allPlanExercises[i] ?? []).map((pe) => {
      const exercise = pe.exerciseId
        ? exercisesMap.get(pe.exerciseId) ?? null
        : null;
      return {
        ...pe,
        ejercicio: exercise
          ? {
              _id: exercise._id,
              nombreEjercicio: exercise.nombreEjercicio,
              descripcion: exercise.descripcion,
              tipo: exercise.tipo,
              duracionDefectoSeg: exercise.duracionDefectoSeg,
              portada: exercise.portada,
              video: exercise.video,
            }
          : null,
      };
    });
    return {
      ...plan,
      ejercicios,
      pacienteNombre: fullName(usersMap.get(plan.pacienteId)),
      pacienteEmail: usersMap.get(plan.pacienteId)?.email ?? "",
      fisioNombre: fullName(usersMap.get(plan.fisioId)),
      sucesorExiste: sucesorExiste.get(plan._id) ?? false,
    };
  });
}

async function enrichPlan(ctx: QueryCtx, plan: Doc<"plans">) {
  const [enriched] = await enrichPlans(ctx, [plan]);
  return enriched;
}

async function loadPlanExercises(ctx: QueryCtx, planId: Id<"plans">) {
  const exercises = await ctx.db
    .query("planExercises")
    .withIndex("by_planId_sort", (q) => q.eq("planId", planId))
    .collect();
  const exerciseIds = exercises
    .map((pe) => pe.exerciseId)
    .filter(Boolean);
  const exercisesMap = await batchGetMap<"exercises">(ctx, exerciseIds);
  return exercises.map((pe) => {
    const exercise = pe.exerciseId
      ? exercisesMap.get(pe.exerciseId) ?? null
      : null;
    return {
      ...pe,
      ejercicio: exercise
        ? {
            _id: exercise._id,
            nombreEjercicio: exercise.nombreEjercicio,
            descripcion: exercise.descripcion,
            tipo: exercise.tipo,
            duracionDefectoSeg: exercise.duracionDefectoSeg,
            portada: exercise.portada,
            video: exercise.video,
          }
        : null,
    };
  });
}

// ─── LIST PACIENTES CON PLAN EN CURSO EN UN CONJUNTO DE CLÍNICAS ───
//
// Devuelve los pacienteIds que, en alguna de las clínicas indicadas, tienen
// al menos un plan "en curso": estado='activo' y (fechaInicio ≤ hoy o nula)
// y (fechaFin ≥ hoy o nula). "Hoy" se calcula en zona Europe/Madrid para
// alinear con crons y rollups.

/** Zonas con el «hoy» más retrasado (UTC−12) y más adelantado (UTC+14). */
const TZ_MAS_RETRASADA = "Etc/GMT+12";
const TZ_MAS_ADELANTADA = "Pacific/Kiritimati";

export const listEnCursoPacientesInClinics = query({
  args: {
    clinicIds: v.array(v.id("clinics")),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    if (args.clinicIds.length === 0) return [];

    // Solo quien gestiona TODAS las clínicas pedidas (el cliente envía la
    // clínica activa) puede listar a sus pacientes.
    const misMembresias = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .collect();
    const gestionadas = new Set(
      misMembresias.filter((m) => tieneGestion(m.puesto)).map((m) => m.clinicId),
    );
    if (!args.clinicIds.every((cid) => gestionadas.has(cid))) {
      throw new Error("No tienes permisos para esta acción en esta clínica");
    }

    const memberships = (
      await Promise.all(
        args.clinicIds.map((cid) =>
          ctx.db
            .query("clinicMemberships")
            .withIndex("by_clinicId", (q) => q.eq("clinicId", cid))
            .collect(),
        ),
      )
    ).flat();

    const pacienteIds = Array.from(
      new Set(
        memberships
          .filter((m) => esPaciente(m.puesto))
          .map((m) => m.userId),
      ),
    );

    // "En curso hoy" se evalúa en el día de CADA paciente (su TZ). Para no
    // leer el usuario de cada paciente (S04, plan `rendimiento`), se acota
    // primero con los extremos posibles de «hoy» en cualquier zona: si el
    // veredicto es el mismo en ambos, no depende de la TZ. Sin planes
    // activos, el paciente queda fuera sin más lecturas.
    const now = new Date();
    const hoyMin = getDateOffsetInTz(TZ_MAS_RETRASADA, 0, now);
    const hoyMax = getDateOffsetInTz(TZ_MAS_ADELANTADA, 0, now);
    const tzCache = new TzCache(ctx);
    const results = await Promise.all(
      pacienteIds.map(async (pid) => {
        const plans = await ctx.db
          .query("plans")
          .withIndex("by_pacienteId_estado", (q) =>
            q.eq("pacienteId", pid).eq("estado", "activo"),
          )
          .collect();
        if (plans.length === 0) return null;
        // Un plan en curso en ambos extremos lo está en todo el intervalo
        // (sus límites son fechas): en curso para cualquier TZ.
        if (
          plans.some(
            (p) => isPlanEnCurso(p, hoyMin) && isPlanEnCurso(p, hoyMax),
          )
        ) {
          return pid;
        }
        // Ningún plan se solapa con el intervalo: fuera para cualquier TZ.
        if (
          !plans.some(
            (p) =>
              (!p.fechaInicio || p.fechaInicio <= hoyMax) &&
              (!p.fechaFin || p.fechaFin >= hoyMin),
          )
        ) {
          return null;
        }
        const today = getDateOffsetInTz(await tzCache.get(pid), 0, now);
        return plans.some((p) => isPlanEnCurso(p, today)) ? pid : null;
      }),
    );

    return results.filter((id): id is Id<"users"> => id !== null);
  },
});

// ─── LIST BY FISIO ───

export const listByFisio = query({
  args: {
    estado: v.optional(
      v.union(
        v.literal("borrador"),
        v.literal("activo"),
        v.literal("completado"),
        v.literal("modificado"),
        v.literal("cancelado"),
      ),
    ),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);

    let plans;
    if (args.estado) {
      plans = await ctx.db
        .query("plans")
        .withIndex("by_fisioId_estado", (q) =>
          q.eq("fisioId", user._id).eq("estado", args.estado!),
        )
        .collect();
    } else {
      const all = await ctx.db
        .query("plans")
        .withIndex("by_fisioId", (q) => q.eq("fisioId", user._id))
        .collect();
      plans = all.filter(
        (p) => p.estado !== "cancelado" && p.estado !== "modificado",
      );
    }
    return await attachUserNames(ctx, plans);
  },
});

// ─── LIST BY PACIENTE ───

export const listByPaciente = query({
  args: {
    pacienteId: v.optional(v.string()),
    clinicId: v.optional(v.id("clinics")),
    estado: v.optional(
      v.union(
        v.literal("borrador"),
        v.literal("activo"),
        v.literal("completado"),
        v.literal("modificado"),
        v.literal("cancelado"),
      ),
    ),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const { pacienteId: targetId, clinicIdsPermitidas: permitidas } =
      await resolveAndAssertPacienteAndClinic(
        ctx,
        args.pacienteId,
        args.clinicId,
        user._id,
      );

    let plans;
    if (args.estado) {
      plans = await ctx.db
        .query("plans")
        .withIndex("by_pacienteId_estado", (q) =>
          q.eq("pacienteId", targetId).eq("estado", args.estado!),
        )
        .collect();
    } else {
      const all = await ctx.db
        .query("plans")
        .withIndex("by_pacienteId", (q) => q.eq("pacienteId", targetId))
        .collect();
      plans = all.filter(
        (p) => p.estado !== "cancelado" && p.estado !== "modificado",
      );
    }
    plans = plans.filter((p) => clinicaPermitida(p.clinicId, permitidas));
    return await attachUserNames(ctx, plans);
  },
});

// ─── GET BY ID (with exercises) ───

export const getById = query({
  args: { planId: v.id("plans") },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const plan = await assertCanAccessPlan(ctx, user._id, args.planId);
    return enrichPlan(ctx, plan);
  },
});

// ─── GET ACTIVE PLANS FOR PATIENT TODAY ───

export const getActiveForPatientToday = query({
  args: {
    pacienteId: v.optional(v.string()),
    clinicId: v.optional(v.id("clinics")),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const { pacienteId: targetId, clinicIdsPermitidas: permitidas } =
      await resolveAndAssertPacienteAndClinic(
        ctx,
        args.pacienteId,
        args.clinicId,
        user._id,
      );
    // "Hoy" en la TZ del paciente: a las 23:xx en Canarias su plan del día
    // sigue vigente aunque en Madrid ya sea mañana.
    const today = await getPatientToday(ctx, targetId);

    const activePlans = await ctx.db
      .query("plans")
      .withIndex("by_pacienteId_estado", (q) =>
        q.eq("pacienteId", targetId).eq("estado", "activo"),
      )
      .collect();

    const filtered = activePlans.filter((p) => {
      if (p.fechaInicio && p.fechaInicio > today) return false;
      if (p.fechaFin && p.fechaFin < today) return false;
      return clinicaPermitida(p.clinicId, permitidas);
    });

    return await enrichPlans(ctx, filtered);
  },
});

// ─── GET ACTIVE AND FUTURE PLANS ───

export const getActiveAndFuture = query({
  args: {
    pacienteId: v.optional(v.string()),
    clinicId: v.optional(v.id("clinics")),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const { pacienteId: targetId, clinicIdsPermitidas: permitidas } =
      await resolveAndAssertPacienteAndClinic(
        ctx,
        args.pacienteId,
        args.clinicId,
        user._id,
      );
    const today = await getPatientToday(ctx, targetId);

    const activePlans = await ctx.db
      .query("plans")
      .withIndex("by_pacienteId_estado", (q) =>
        q.eq("pacienteId", targetId).eq("estado", "activo"),
      )
      .collect();

    const filtered = activePlans.filter((p) => {
      if (p.fechaFin && p.fechaFin < today) return false;
      return clinicaPermitida(p.clinicId, permitidas);
    });

    return await enrichPlans(ctx, filtered);
  },
});

// ─── LIST EXERCISES BY PLAN ID (con datos de ejercicio embebidos) ───

export const listExercisesByPlanId = query({
  args: {
    planId: v.id("plans"),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    await assertCanAccessPlan(ctx, user._id, args.planId);
    return await loadPlanExercises(ctx, args.planId);
  },
});

// ─── GET NEXT SESSION FOR PATIENT ───

/** Días máximos que mira `getNextSessionForPatient`. */
export const NEXT_SESSION_MAX_LOOKAHEAD = 60;

export const getNextSessionForPatient = query({
  args: {
    pacienteId: v.optional(v.string()),
    clinicId: v.optional(v.id("clinics")),
    maxDaysLookahead: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const {
      pacienteId: targetId,
      clinicId: targetClinicId,
      clinicIdsPermitidas: permitidas,
    } =
      await resolveAndAssertPacienteAndClinic(
        ctx,
        args.pacienteId,
        args.clinicId,
        user._id,
      );
    // Tope (S04, plan `rendimiento`): cada día evaluado cuesta lecturas.
    const lookahead = Math.min(
      Math.max(1, Math.floor(args.maxDaysLookahead ?? 30)),
      NEXT_SESSION_MAX_LOOKAHEAD,
    );
    const tz = await getPatientTz(ctx, targetId);
    // Se leen una vez: el bucle evalúa hasta `lookahead` días.
    const planesPaciente =
      (await loadPlanesPermitidos(ctx, targetId, permitidas)) ??
      (await loadPlanesPaciente(ctx, targetId));

    for (let offset = 1; offset <= lookahead; offset++) {
      const fecha = getDateOffsetInTz(tz, offset);
      const diaSemana = getDiaSemana(fecha);
      const expected = await getExpectedExercisesForPatientOnDate(
        ctx,
        targetId,
        fecha,
        diaSemana,
        targetClinicId,
        planesPaciente,
      );
      if (expected.length === 0) continue;

      const planIds = Array.from(new Set(expected.map((e) => e.planId)));
      const planes = await Promise.all(planIds.map((id) => ctx.db.get(id)));
      const planConFechaMasAntigua = planes
        .filter((p): p is Doc<"plans"> => p !== null)
        .sort((a, b) =>
          (a.fechaInicio ?? "").localeCompare(b.fechaInicio ?? ""),
        )[0];

      const totalEjercicios = expected.length;

      return {
        fecha,
        diaSemana,
        planTitulo: planConFechaMasAntigua?.titulo ?? null,
        totalEjercicios,
      };
    }
    return null;
  },
});

// ─── CHECK PLAN HAS ACTIVITY ───

/**
 * ¿Debe conservarse el plan en el historial al eliminarlo? Mismo criterio que
 * `plans.mutations.remove`: tiene ejecuciones o ya contó como programado algún
 * día pasado (esos días forman parte de la adherencia del paciente). El
 * cliente lo usa para avisar de si el plan se cancelará o se borrará.
 */
export const checkPlanHasActivity = query({
  args: { planId: v.id("plans") },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const plan = await assertCanAccessPlan(ctx, user._id, args.planId);

    const anyExecution = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_planId", (q) => q.eq("planId", args.planId))
      .first();
    if (anyExecution !== null) return true;

    return planHaContado(plan, await getPatientToday(ctx, plan.pacienteId));
  },
});
