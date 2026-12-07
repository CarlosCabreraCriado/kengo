import { v } from "convex/values";
import { mutation } from "../_helpers/mutationWithTriggers";
import { internal } from "../_generated/api";
import { Id } from "../_generated/dataModel";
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
  reopenAsNewVersion,
} from "../_helpers/planLifecycle";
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
  ctx: any,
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

async function deletePlanExercises(ctx: any, planId: any) {
  const exercises = await ctx.db
    .query("planExercises")
    .withIndex("by_planId", (q: any) => q.eq("planId", planId))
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
      args.fechaInicio && args.fechaFin && args.fechaFin >= today
        ? "activo"
        : "borrador";

    const planId = await ctx.db.insert("plans", {
      titulo: args.titulo,
      descripcion: args.descripcion,
      estado: estadoInicial,
      fechaInicio: args.fechaInicio,
      fechaFin: args.fechaFin,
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

    const today = getCurrentDateInTz(
      await getPatientTz(ctx, plan.pacienteId),
    );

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

async function planHasActivity(ctx: any, planId: any): Promise<boolean> {
  const anyExecution = await ctx.db
    .query("exerciseExecutions")
    .withIndex("by_planId", (q: any) => q.eq("planId", planId))
    .first();
  return anyExecution !== null;
}

// ─── UPDATE (metadata siempre; ejercicios solo si no hay actividad) ───

export const update = mutation({
  args: {
    planId: v.id("plans"),
    titulo: v.optional(v.string()),
    descripcion: v.optional(v.string()),
    fechaInicio: v.optional(v.string()),
    fechaFin: v.optional(v.string()),
    ejercicios: v.optional(v.array(ejercicioPlanArgs)),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const plan = await assertCanManagePlan(ctx, user._id, args.planId);
    assertEsUltimaVersion(plan);
    await requireActiveSubscription(ctx, plan.clinicId);

    if (args.ejercicios) {
      if (await planHasActivity(ctx, args.planId)) {
        throw new Error(
          "El plan tiene registros del paciente. Crea una nueva versión en lugar de editarlo.",
        );
      }
    }

    const patch: Record<string, unknown> = {};
    if (args.titulo !== undefined) patch["titulo"] = args.titulo;
    if (args.descripcion !== undefined) patch["descripcion"] = args.descripcion;
    if (args.fechaInicio !== undefined) patch["fechaInicio"] = args.fechaInicio;
    if (args.fechaFin !== undefined) patch["fechaFin"] = args.fechaFin;

    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(args.planId, patch);
    }

    if (args.ejercicios) {
      await deletePlanExercises(ctx, args.planId);
      await insertPlanExercises(ctx, args.planId, args.ejercicios);
    }

    if (args.fechaInicio !== undefined || args.fechaFin !== undefined) {
      // Cambiar fechas puede mover al paciente dentro/fuera de "en curso"
      // según `isPlanEnCurso(plan, hoyMadrid)`. Sincroniza el aggregate
      // `patientsWithActivePlanByClinic` para que `pacientesActivos` quede
      // coherente sin esperar al sweep diario.
      await _syncPatientActiveStateInClinic(
        ctx,
        plan.pacienteId,
        plan.clinicId,
      );
    }

    return args.planId;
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

    const today = getCurrentDateInTz(
      await getPatientTz(ctx, plan.pacienteId),
    );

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

// ─── VERSION (archive old + create new with exercises) ───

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

    // Fechas efectivas: la nueva versión rige desde HOY (el día del paciente
    // en su TZ, nunca retroactiva) y el plan viejo conserva su vigencia hasta
    // ayer — los días pasados se siguen evaluando contra la versión vigente
    // entonces (`computeVersionDates`). Versionar no reescribe la historia.
    const today = getCurrentDateInTz(
      await getPatientTz(ctx, oldPlan.pacienteId),
    );
    // El plan viejo pasa a `modificado` con la ventana recortada a ayer y
    // la versión nueva hereda la clínica (ver `createNextVersion`).
    const newPlanId = await createNextVersion(ctx, oldPlan, {
      modo: "versionar",
      titulo: args.titulo,
      descripcion: args.descripcion,
      fechaInicio: args.fechaInicio,
      fechaFin: args.fechaFin,
      ejercicios: args.ejercicios.map((ej) => sanearEjercicioPrescrito(ej)),
      fisioId: user._id,
      today,
    });

    await schedulePushNuevoPlan(
      ctx,
      oldPlan.pacienteId,
      newPlanId,
      args.titulo,
    );
    // version() siempre crea un plan activo nuevo: sync del aggregate de
    // activos + recompute de HOY (los esperados de hoy cambian con la
    // versión nueva). Ver `afterPlanChainChange`.
    await afterPlanChainChange(ctx, {
      pacienteId: oldPlan.pacienteId,
      clinicId: oldPlan.clinicId,
      today,
    });

    return newPlanId;
  },
});
