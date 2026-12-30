import { ConvexError, v } from "convex/values";
import { mutation } from "../_helpers/mutationWithTriggers";
import { internal } from "../_generated/api";
import { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  getAuthenticatedUser,
  PUESTOS_GESTION,
  requireActiveSubscription,
} from "../_helpers/permissions";
import {
  assertCanAccessClinic,
  assertCanManagePlan,
} from "../_helpers/authorization";
import { membershipEsPaciente } from "../_helpers/patientAccess";
import { ejercicioPrescritoArgs } from "../_helpers/validators";
import {
  type EjercicioPrescritoEntrada,
  sanearEjercicioPrescrito,
} from "../_helpers/exercises";
import { getCurrentDateInTz } from "../_helpers/datetime";
import { getPatientTz, tzOf } from "../_helpers/patientTz";
import {
  afterPlanChainChange,
  repairBrokenChain,
} from "../_helpers/planChainRepair";
import {
  closePlan,
  createNextVersion,
  planTieneActividadEnFecha,
  reopenAsNewVersion,
  sinCamposDeSistema,
} from "../_helpers/planLifecycle";
import {
  decidirEdicion,
  ejerciciosCambian,
  MOTIVO_FECHAS_INVALIDAS,
  notasFisioCambiadas,
} from "../_helpers/planEdicion";
import {
  planHaContado,
  requiereReabrirComoVersion,
} from "../_helpers/planStatus";
import { _syncPatientActiveStateInClinic } from "../snapshots/internal";

// Encola una push al paciente avisando de que tiene un plan nuevo o
// recién activado. Llamar SOLO cuando el plan pase a `estado === "activo"`
// (visible para el paciente). Idempotencia: el cliente decide su deep-link
// vía `data.type = "new_plan"`.
async function schedulePushNuevoPlan(
  ctx: MutationCtx,
  pacienteId: Id<"users">,
  planId: Id<"plans">,
  titulo: string,
): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.push.actions.sendPushToUser, {
    userId: pacienteId,
    title: "Nuevo plan disponible",
    body: titulo.trim() || "Tu fisio te ha asignado un nuevo plan",
    data: {
      type: "new_plan",
      planId,
    },
    notificationKey: "newPlan",
  });
}

const ejercicioPlanArgs = ejercicioPrescritoArgs;

export const FECHA_INVALIDA = "FECHA_INVALIDA";
const FORMATO_YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Normaliza una fecha de plan recibida del cliente: vacía (`""`, el valor
 * inicial del formulario) o `null` equivalen a ausente; cualquier otra debe
 * ser un día real en formato `YYYY-MM-DD`. Las fechas se comparan como
 * texto en todo el backend, así que un formato distinto rompería el orden.
 */
function normalizarFechaPlan(
  campo: string,
  valor: string | null | undefined,
): string | undefined {
  if (valor === undefined || valor === null || valor === "") return undefined;
  const m = FORMATO_YMD.exec(valor);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const fecha = new Date(Date.UTC(y, mo - 1, d));
    if (
      fecha.getUTCFullYear() === y &&
      fecha.getUTCMonth() === mo - 1 &&
      fecha.getUTCDate() === d
    ) {
      return valor;
    }
  }
  throw new ConvexError({
    code: FECHA_INVALIDA,
    message: `${campo} debe ser una fecha válida con formato AAAA-MM-DD.`,
  });
}

function normalizarFechasPlan(args: {
  fechaInicio?: string | null;
  fechaFin?: string | null;
}): { fechaInicio?: string; fechaFin?: string } {
  return {
    fechaInicio: normalizarFechaPlan("fechaInicio", args.fechaInicio),
    fechaFin: normalizarFechaPlan("fechaFin", args.fechaFin),
  };
}

/**
 * Un plan con `planSucesor` es historia: `modificado` (versionado) o cerrado
 * y reabierto como versión nueva. Solo se gestiona su última versión.
 */
function assertEsUltimaVersion(plan: {
  estado: string;
  planSucesor?: Id<"plans">;
}): void {
  if (plan.estado === "modificado" || plan.planSucesor) {
    throw new Error(
      "Este plan es una versión histórica y no se puede modificar. Gestiona su versión más reciente.",
    );
  }
}

async function insertPlanExercises(
  ctx: MutationCtx,
  planId: Id<"plans">,
  ejercicios: EjercicioPrescritoEntrada<Id<"exercises">>[],
) {
  for (const ej of ejercicios) {
    await ctx.db.insert("planExercises", {
      planId,
      ...sanearEjercicioPrescrito(ej),
    });
  }
}

async function deletePlanExercises(ctx: MutationCtx, planId: Id<"plans">) {
  const exercises = await ctx.db
    .query("planExercises")
    .withIndex("by_planId", (q) => q.eq("planId", planId))
    .collect();

  for (const ex of exercises) {
    await ctx.db.delete(ex._id);
  }

  return exercises;
}

// ─── CREATE ───

export const create = mutation({
  args: {
    titulo: v.string(),
    descripcion: v.optional(v.string()),
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
    fechaInicio: v.optional(v.string()),
    fechaFin: v.optional(v.string()),
    ejercicios: v.array(ejercicioPlanArgs),
  },
  handler: async (ctx, args) => {
    const fisio = await getAuthenticatedUser(ctx);
    const { fechaInicio, fechaFin } = normalizarFechasPlan(args);
    if (fechaInicio && fechaFin && fechaFin < fechaInicio) {
      throw new ConvexError({
        code: FECHA_INVALIDA,
        message: MOTIVO_FECHAS_INVALIDAS,
      });
    }

    await assertCanAccessClinic(ctx, fisio._id, args.clinicId, PUESTOS_GESTION);

    const pacienteMembership = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId_clinicId", (q) =>
        q.eq("userId", args.pacienteId).eq("clinicId", args.clinicId),
      )
      .unique();
    if (!membershipEsPaciente(pacienteMembership)) {
      throw new Error(
        "El paciente no pertenece a la clínica indicada como paciente.",
      );
    }

    await requireActiveSubscription(ctx, args.clinicId);

    const paciente = await ctx.db.get(args.pacienteId);
    if (!paciente) throw new Error("Paciente no encontrado");

    // Activación evaluada en el día del PACIENTE (su TZ, fallback Madrid).
    const today = getCurrentDateInTz(tzOf(paciente));
    const estadoInicial: "activo" | "borrador" =
      fechaInicio && fechaFin && fechaFin >= today ? "activo" : "borrador";

    const planId = await ctx.db.insert("plans", {
      titulo: args.titulo,
      descripcion: args.descripcion,
      estado: estadoInicial,
      fechaInicio,
      fechaFin,
      pacienteId: args.pacienteId,
      fisioId: fisio._id,
      clinicId: args.clinicId,
      version: 1,
    });

    await insertPlanExercises(ctx, planId, args.ejercicios);

    if (estadoInicial === "activo") {
      await schedulePushNuevoPlan(ctx, args.pacienteId, planId, args.titulo);
      await _syncPatientActiveStateInClinic(
        ctx,
        args.pacienteId,
        args.clinicId,
      );
    }

    return planId;
  },
});

// ─── UPDATE ESTADO ───
//
// Cerrar (cancelar, completar, volver a borrador) deja de contar el plan
// desde HOY sin tocar los días pasados (`closePlan` → `fechaCierre`).
// Reactivar un plan cerrado antes de hoy lo reabre como versión nueva para no
// reescribir los días intermedios; devuelve `planId` de la versión que queda
// activa (el cliente navega a ella si cambia).

export const updateEstado = mutation({
  args: {
    planId: v.id("plans"),
    estado: v.union(
      v.literal("borrador"),
      v.literal("activo"),
      v.literal("completado"),
      v.literal("cancelado"),
    ),
  },
  handler: async (ctx, args): Promise<{ planId: Id<"plans"> }> => {
    const user = await getAuthenticatedUser(ctx);
    const plan = await assertCanManagePlan(ctx, user._id, args.planId);
    assertEsUltimaVersion(plan);
    await requireActiveSubscription(ctx, plan.clinicId);
    if (args.estado === "activo") {
      if (!plan.fechaInicio || !plan.fechaFin) {
        throw new Error(
          "Un plan activo requiere fechaInicio y fechaFin definidas.",
        );
      }
    }
    if (plan.estado === args.estado) return { planId: plan._id };

    const today = getCurrentDateInTz(await getPatientTz(ctx, plan.pacienteId));

    let planIdActivo: Id<"plans"> = plan._id;
    if (args.estado === "activo") {
      if (requiereReabrirComoVersion(plan, today)) {
        if (plan.fechaFin! < today) {
          throw new Error(
            "Para reactivar el plan, amplía antes su fecha de fin: no puede ser anterior a hoy.",
          );
        }
        planIdActivo = await reopenAsNewVersion(ctx, plan, user._id, today);
      } else {
        // Publicar un borrador o deshacer un cierre del mismo día.
        await ctx.db.patch(plan._id, {
          estado: "activo",
          fechaCierre: undefined,
        });
      }
      await schedulePushNuevoPlan(
        ctx,
        plan.pacienteId,
        planIdActivo,
        plan.titulo,
      );
    } else {
      await closePlan(ctx, plan, args.estado, today);
    }

    await afterPlanChainChange(ctx, {
      pacienteId: plan.pacienteId,
      clinicId: plan.clinicId,
      today,
    });
    return { planId: planIdActivo };
  },
});

async function planHasActivity(
  ctx: MutationCtx,
  planId: Id<"plans">,
): Promise<boolean> {
  const anyExecution = await ctx.db
    .query("exerciseExecutions")
    .withIndex("by_planId", (q) => q.eq("planId", planId))
    .first();
  return anyExecution !== null;
}

// ─── EDITAR (update / version) ───
//
// El servidor decide si una edición se guarda en el mismo plan o crea una
// versión nueva (`decidirEdicion`, `_helpers/planEdicion.ts`): solo se
// versiona si la edición cambiaría días ya contados o los ejercicios de un
// plan con historial. Retrasar el inicio sin tocar ejercicios PAUSA el plan
// (el viejo deja de contar desde hoy); con ejercicios nuevos es una "nueva
// fase" (el viejo sigue hasta la víspera). Nunca se reescribe el historial.

interface CambiosEdicion {
  titulo?: string;
  descripcion?: string;
  /** `undefined` = sin cambio. */
  fechaInicio?: string;
  fechaFin?: string;
  ejercicios?: EjercicioPrescritoEntrada<Id<"exercises">>[];
}

/** Aplica la edición y devuelve el id del plan vigente tras ella. */
async function aplicarEdicion(
  ctx: MutationCtx,
  plan: Doc<"plans">,
  cambios: CambiosEdicion,
  fisioId: Id<"users">,
): Promise<Id<"plans">> {
  const today = getCurrentDateInTz(await getPatientTz(ctx, plan.pacienteId));
  const actuales = await ctx.db
    .query("planExercises")
    .withIndex("by_planId", (q) => q.eq("planId", plan._id))
    .collect();
  const nuevos = cambios.ejercicios?.map((ej) => sanearEjercicioPrescrito(ej));
  const cambianEjercicios = nuevos
    ? ejerciciosCambian(actuales, nuevos)
    : false;

  const decision = decidirEdicion({
    plan,
    pedidas: { fechaInicio: cambios.fechaInicio, fechaFin: cambios.fechaFin },
    hoy: today,
    actividadHoy: await planTieneActividadEnFecha(ctx, plan, today),
    hayEjecuciones: await planHasActivity(ctx, plan._id),
    ejerciciosCambian: cambianEjercicios,
  });

  if (decision.tipo === "rechazar") throw new Error(decision.motivo);

  if (decision.tipo === "versionar") {
    const titulo = cambios.titulo ?? plan.titulo;
    const newPlanId = await createNextVersion(ctx, plan, {
      modo: "versionar",
      titulo,
      descripcion: cambios.descripcion ?? plan.descripcion,
      fechaInicio: decision.fechas.fechaInicio,
      fechaFin: decision.fechas.fechaFin,
      ejercicios: nuevos ?? actuales.map(sinCamposDeSistema),
      fisioId,
      today,
      pausa: decision.pausa ? { limite: decision.limite } : undefined,
    });
    // En una pausa el paciente no tiene nada nuevo que hacer hoy: un
    // "Nuevo plan disponible" sería engañoso.
    if (!decision.pausa) {
      await schedulePushNuevoPlan(ctx, plan.pacienteId, newPlanId, titulo);
    }
    await afterPlanChainChange(ctx, {
      pacienteId: plan.pacienteId,
      clinicId: plan.clinicId,
      today,
    });
    return newPlanId;
  }

  // ── En sitio: los días ya contados no cambian. ──
  const patch: Partial<Doc<"plans">> = {};
  if (cambios.titulo !== undefined) patch.titulo = cambios.titulo;
  if (cambios.descripcion !== undefined)
    patch.descripcion = cambios.descripcion;
  if (decision.cambianFechas) {
    patch.fechaInicio = decision.fechas.fechaInicio;
    patch.fechaFin = decision.fechas.fechaFin;
  }
  if (decision.fechaCierre !== undefined)
    patch.fechaCierre = decision.fechaCierre;
  if (Object.keys(patch).length > 0) await ctx.db.patch(plan._id, patch);

  if (nuevos) {
    if (cambianEjercicios) {
      // `decidirEdicion` garantiza que el plan no tiene historial ni
      // ejecuciones: reinsertar no rompe ningún `planExerciseId`.
      await deletePlanExercises(ctx, plan._id);
      await insertPlanExercises(ctx, plan._id, nuevos);
    } else {
      // Misma prescripción: solo cambian (si acaso) las notas privadas, que
      // se parchean sin reinsertar.
      const ordenados = [...actuales].sort((a, b) => a.sort - b.sort);
      for (const { indice, notasFisio } of notasFisioCambiadas(
        actuales,
        nuevos,
      )) {
        await ctx.db.patch(ordenados[indice]._id, { notasFisio });
      }
    }
  }

  if (
    decision.cambianFechas ||
    cambianEjercicios ||
    decision.fechaCierre !== undefined
  ) {
    await afterPlanChainChange(ctx, {
      pacienteId: plan.pacienteId,
      clinicId: plan.clinicId,
      today,
    });
  }
  return plan._id;
}

// ─── UPDATE ───
// Devuelve el id del plan vigente: el mismo, o el de la versión nueva si la
// edición tuvo que versionar (el cliente navega a él si cambia).

export const update = mutation({
  args: {
    planId: v.id("plans"),
    titulo: v.optional(v.string()),
    descripcion: v.optional(v.string()),
    fechaInicio: v.optional(v.string()),
    fechaFin: v.optional(v.string()),
    ejercicios: v.optional(v.array(ejercicioPlanArgs)),
  },
  handler: async (ctx, args): Promise<Id<"plans">> => {
    const user = await getAuthenticatedUser(ctx);
    const plan = await assertCanManagePlan(ctx, user._id, args.planId);
    assertEsUltimaVersion(plan);
    await requireActiveSubscription(ctx, plan.clinicId);

    return await aplicarEdicion(
      ctx,
      plan,
      {
        titulo: args.titulo,
        descripcion: args.descripcion,
        ...normalizarFechasPlan(args),
        ejercicios: args.ejercicios,
      },
      user._id,
    );
  },
});

// ─── REMOVE ───
// "Eliminar" elimina el PLAN ENTERO, nunca resucita una versión anterior
// (antes, borrar la v2 devolvía la v1 a `activo` con su fechaFin original y el
// plan seguía contando ejercicios esperados: caso Javier, 24-nov-2026).
//
// - Si el plan tiene actividad o ya contó días pasados: soft-delete
//   (`cancelado` con `fechaCierre`) para preservar el historial. Las
//   versiones anteriores siguen `modificado` con su ventana real; una cadena
//   cuyo último eslabón está cancelado es un final válido.
// - Si no: hard-delete con cascade de planExercises. Si era una versión
//   sucesora, su predecesor (que se quedaría apuntando a un plan inexistente)
//   se CIERRA como cancelado, sin reactivarlo.
//
// `predecesorRestaurado` se mantiene en la respuesta (siempre null) por
// compatibilidad con bundles antiguos de las apps nativas.

export const remove = mutation({
  args: { planId: v.id("plans") },
  handler: async (
    ctx,
    args,
  ): Promise<{
    softDeleted: boolean;
    predecesorRestaurado: Id<"plans"> | null;
  }> => {
    const user = await getAuthenticatedUser(ctx);
    const plan = await assertCanManagePlan(ctx, user._id, args.planId);
    assertEsUltimaVersion(plan);
    await requireActiveSubscription(ctx, plan.clinicId);

    const today = getCurrentDateInTz(await getPatientTz(ctx, plan.pacienteId));

    const conservar =
      (await planHasActivity(ctx, args.planId)) || planHaContado(plan, today);

    let recomputeDesde: string | undefined;
    if (conservar) {
      if (plan.estado !== "cancelado") {
        await closePlan(ctx, plan, "cancelado", today);
      }
    } else {
      await deletePlanExercises(ctx, args.planId);
      await ctx.db.delete(args.planId);
      // Defensivo: si algún rollup pasado lo llegó a incluir (datos legacy),
      // se regenera sin él.
      if (plan.fechaInicio && plan.fechaInicio < today) {
        recomputeDesde = plan.fechaInicio;
      }

      const pred = plan.planAnterior
        ? await ctx.db.get(plan.planAnterior)
        : null;
      if (
        pred &&
        pred.estado === "modificado" &&
        pred.planSucesor === plan._id
      ) {
        await repairBrokenChain(ctx, pred, {
          today,
          motivo: "sucesor_inexistente",
          apply: true,
          migracion: "plans.remove",
        });
      }
    }

    await afterPlanChainChange(ctx, {
      pacienteId: plan.pacienteId,
      clinicId: plan.clinicId,
      today,
      recomputeDesde,
    });

    return { softDeleted: conservar, predecesorRestaurado: null };
  },
});

// ─── VERSION ───
// Lo llaman los bundles antiguos de las apps cuando el plan tiene actividad;
// el editor actual usa `update` y deja decidir al servidor. Aplica la misma
// decisión que `update`: si la edición no toca días ya contados se guarda en
// el mismo plan y se devuelve su id. `fechaInicio` ausente = inicio sin
// cambios (esas apps solo la envían si el fisio eligió una fecha futura).

export const version = mutation({
  args: {
    oldPlanId: v.id("plans"),
    titulo: v.string(),
    descripcion: v.optional(v.string()),
    fechaInicio: v.optional(v.string()),
    fechaFin: v.optional(v.string()),
    ejercicios: v.array(ejercicioPlanArgs),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const oldPlan = await assertCanManagePlan(ctx, user._id, args.oldPlanId);
    // Un plan ya versionado no puede volver a versionarse: se rompería la
    // cadena (dos sucesores para el mismo predecesor) y el plan quedaría
    // referenciado por una versión que nunca fue la vigente.
    if (oldPlan.estado === "modificado" || oldPlan.planSucesor) {
      throw new Error(
        "Este plan ya tiene una versión más reciente. Edita esa versión en su lugar.",
      );
    }
    await requireActiveSubscription(ctx, oldPlan.clinicId);

    return await aplicarEdicion(
      ctx,
      oldPlan,
      {
        titulo: args.titulo,
        descripcion: args.descripcion,
        ...normalizarFechasPlan(args),
        ejercicios: args.ejercicios,
      },
      user._id,
    );
  },
});
