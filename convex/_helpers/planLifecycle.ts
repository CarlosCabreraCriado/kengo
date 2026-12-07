/**
 * Ciclo de vida de un plan: cerrar, versionar y reabrir.
 *
 * Principio común (ver `planCuentaEnFecha` en `planStatus.ts`): ninguna de
 * estas operaciones reescribe días pasados. Cerrar un plan lo deja de contar
 * desde hoy (`fechaCierre`); versionar recorta la ventana del plan viejo a
 * ayer; reabrir un plan cerrado crea una versión nueva desde hoy.
 *
 * Estas funciones solo escriben `plans`/`planExercises`. El caller se encarga
 * de los efectos derivados (`afterPlanChainChange`) y de las notificaciones.
 * Deben invocarse desde mutations envueltas con `mutationWithTriggers` para
 * que los aggregates de planes activos no se desincronicen.
 */

import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import { computeFechaCierre } from "./planStatus";
import { computeVersionDates, resolveCanonicalPlanId } from "./planVersioning";

export type DestinoCierre = "cancelado" | "completado" | "borrador";

/** Campos de un `planExercises` sin los de sistema ni el `planId`. */
export type PlanExerciseData = Omit<
  Doc<"planExercises">,
  "_id" | "_creationTime" | "planId"
>;

export function sinCamposDeSistema(pe: Doc<"planExercises">): PlanExerciseData {
  const copia: Partial<Doc<"planExercises">> = { ...pe };
  delete copia._id;
  delete copia._creationTime;
  delete copia.planId;
  return copia as PlanExerciseData;
}

/**
 * ¿Ha completado hoy el paciente algún ejercicio de este plan (o de una
 * versión anterior de su cadena)?
 */
export async function planTieneActividadEnFecha(
  ctx: QueryCtx | MutationCtx,
  plan: Doc<"plans">,
  fecha: string,
): Promise<boolean> {
  const ejecuciones = await ctx.db
    .query("exerciseExecutions")
    .withIndex("by_pacienteId_fecha", (q) =>
      q.eq("pacienteId", plan.pacienteId).eq("fecha", fecha),
    )
    .collect();
  const cache = new Map<Id<"plans">, Id<"plans">>();
  for (const e of ejecuciones) {
    if (!e.completado) continue;
    if (e.planId === plan._id) return true;
    if ((await resolveCanonicalPlanId(ctx, e.planId, cache)) === plan._id) {
      return true;
    }
  }
  return false;
}

/**
 * Cierra el plan pasando a `destino` y fija su `fechaCierre`
 * (`computeFechaCierre`): deja de contar desde hoy, o desde mañana si el
 * paciente ya ha hecho hoy ejercicios suyos. `today` en la TZ del paciente.
 */
export async function closePlan(
  ctx: MutationCtx,
  plan: Doc<"plans">,
  destino: DestinoCierre,
  today: string,
): Promise<{ fechaCierre?: string }> {
  const actividadHoy =
    plan.estado === "activo" || plan.estado === "completado"
      ? await planTieneActividadEnFecha(ctx, plan, today)
      : false;
  const fechaCierre = computeFechaCierre(plan, today, actividadHoy);
  await ctx.db.patch(plan._id, {
    estado: destino,
    ...(fechaCierre !== undefined ? { fechaCierre } : {}),
  });
  return { fechaCierre };
}

/**
 * Crea la versión siguiente de `oldPlan` y enlaza la cadena en ambos
 * sentidos. Devuelve el id del plan nuevo (`activo`).
 *
 * - `modo: "versionar"` (`plans.version`): el plan viejo pasa a `modificado`
 *   con su ventana recortada a ayer (`computeVersionDates`) y la nueva
 *   versión rige desde la fecha solicitada (nunca antes de hoy).
 * - `modo: "reabrir"` (reactivar un plan cerrado antes de hoy): el plan viejo
 *   conserva estado, `fechaFin` y `fechaCierre` — sus días pasados no se
 *   tocan — y solo recibe `planSucesor`. La nueva versión rige desde hoy (o
 *   desde el inicio del plan viejo si aún no había empezado).
 */
export async function createNextVersion(
  ctx: MutationCtx,
  oldPlan: Doc<"plans">,
  args: {
    modo: "versionar" | "reabrir";
    titulo: string;
    descripcion?: string;
    fechaInicio?: string;
    fechaFin?: string;
    ejercicios: PlanExerciseData[];
    fisioId: Id<"users">;
    today: string;
    /** Retrasar el inicio sin cambiar ejercicios: ver `computeVersionDates`. */
    pausa?: { limite: string };
  },
): Promise<Id<"plans">> {
  const { nuevoInicio, oldFechaFin } = computeVersionDates(
    oldPlan,
    args.modo === "versionar" ? args.fechaInicio : undefined,
    args.today,
    args.pausa ? { pausa: true, limite: args.pausa.limite } : undefined,
  );

  if (args.modo === "versionar") {
    // `fechaFinPreVersion` queda como dato informativo (la fechaFin
    // planificada antes de versionar); ya no se usa para restaurar.
    await ctx.db.patch(oldPlan._id, {
      estado: "modificado" as const,
      fechaFin: oldFechaFin,
      fechaFinPreVersion: oldPlan.fechaFin ?? null,
    });
  }

  const newPlanId = await ctx.db.insert("plans", {
    titulo: args.titulo,
    descripcion: args.descripcion,
    estado: "activo",
    fechaInicio: nuevoInicio,
    fechaFin: args.fechaFin,
    pacienteId: oldPlan.pacienteId,
    fisioId: args.fisioId,
    clinicId: oldPlan.clinicId,
    version: (oldPlan.version ?? 1) + 1,
    planAnterior: oldPlan._id,
  });

  // Cierra el enlace bidireccional: el plan viejo apunta a su sucesor.
  await ctx.db.patch(oldPlan._id, { planSucesor: newPlanId });

  for (const ej of args.ejercicios) {
    await ctx.db.insert("planExercises", { ...ej, planId: newPlanId });
  }
  return newPlanId;
}

/**
 * Reactiva un plan cerrado antes de hoy como versión nueva (ver
 * `requiereReabrirComoVersion`): copia título, descripción, fechaFin y
 * ejercicios. Así los días entre el cierre y hoy nunca pasan a contar.
 */
export async function reopenAsNewVersion(
  ctx: MutationCtx,
  plan: Doc<"plans">,
  fisioId: Id<"users">,
  today: string,
): Promise<Id<"plans">> {
  const ejercicios = await ctx.db
    .query("planExercises")
    .withIndex("by_planId", (q) => q.eq("planId", plan._id))
    .collect();
  return await createNextVersion(ctx, plan, {
    modo: "reabrir",
    titulo: plan.titulo,
    descripcion: plan.descripcion,
    fechaFin: plan.fechaFin,
    ejercicios: ejercicios.map(sinCamposDeSistema),
    fisioId,
    today,
  });
}
