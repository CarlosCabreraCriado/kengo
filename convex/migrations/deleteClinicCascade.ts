/**
 * Migración: borrado en cascada de una clínica para tareas de mantenimiento.
 *
 * Pensada para limpiar clínicas huérfanas detectadas por
 * `backfillClinicOwner` (motivo `sin_admin`): no tienen ningún admin, así
 * que no se les puede asignar `ownerUserId` y la promoción del campo a
 * no-opcional las dejaría en estado inválido.
 *
 * ⚠️ DESTRUCTIVO. Sólo invocable desde el Convex Dashboard (internal). Se
 * pide explícitamente `confirmName` (el nombre exacto de la clínica) para
 * evitar borrados accidentales: si el nombre no coincide, la mutation
 * aborta sin tocar nada.
 *
 * Tablas que se vacían (todo lo que referencia `clinicId`):
 *   - clinicMemberships
 *   - clinicFiles
 *   - clinicBilling
 *   - clinicPaymentMethods
 *   - plans (+ planExercises)
 *   - sessions (+ exerciseExecutions vinculados por sessionId)
 *   - exerciseExecutions (por clinicId, defensa en profundidad)
 *   - dailyPatientRollup / weeklyPatientRollup / monthlyPatientRollup
 *   - patientMetricsSnapshot / clinicMetricsSnapshot / exerciseUsageRollup
 *   - agregado `patientsWithActivePlanByClinic` (namespace de la clínica)
 *   - physioAlerts
 *   - accessCodes
 *   - assignments
 *   - conversations (+ messages vinculados por conversationId)
 *   - routines con visibilidad === "clinica" y clinicId match (+ routineExercises)
 *   - stripeWebhookEvents (clinicId opcional)
 *   - clinics (el documento principal, al final)
 *
 * Se conservan a propósito `clinicOwnershipAudit` (auditoría de cambios de
 * propiedad) y `consents` (prueba de consentimiento, art. 7.1 RGPD).
 *
 * Usa `internalMutation` con triggers: borrar `plans`, `sessions` y
 * `exerciseExecutions` mantiene al día sus agregados. La purga va por lotes
 * (`purgeClinicStep`): ninguna transacción toca un conjunto sin límite.
 *
 * NO se tocan tablas que viven por usuario (`pushTokens`, `accessTokens`,
 * `recoveryCodes`, `verificationCodes`, `exerciseFavorites`) ni `users`.
 *
 * Cómo ejecutar (desde Convex Dashboard → Functions → migrations/deleteClinicCascade):
 *
 *   1. INSPECCIONAR (sin tocar nada):
 *      run inspect { "clinicId": "jx7cf1zmy37gatpr3sd4d6wd7d85fxa1" }
 *      → Devuelve recuento por tabla y el `nombre` actual.
 *
 *   2. DRY-RUN (no borra, solo simula y registra cuánto borraría):
 *      run run { "clinicId": "jx7cf1zmy37gatpr3sd4d6wd7d85fxa1",
 *                "confirmName": "Clinica de prueba",
 *                "apply": false }
 *
 *   3. APLICAR (irreversible):
 *      run run { "clinicId": "jx7cf1zmy37gatpr3sd4d6wd7d85fxa1",
 *                "confirmName": "Clinica de prueba",
 *                "apply": true }
 *      → Programa `purgeClinicBatch`, que borra por lotes de `LOTE_CLINICA`
 *        documentos (plan `prelanzamiento`, S03) hasta borrar la clínica.
 */

import { ConvexError, v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../_helpers/mutationWithTriggers";
import { internal } from "../_generated/api";
import type { Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { _deleteAllPatientSnapshotsForClinic } from "../snapshots/internal";
import { patientsWithActivePlanByClinic } from "../aggregates/patientsWithActivePlanByClinic";

/** Cuenta documentos por tabla relacionada con la clínica. */
async function recolectarCounts(ctx: QueryCtx, clinicId: Id<"clinics">) {
  const [
    memberships,
    files,
    billing,
    ownershipAudit,
    plans,
    sessions,
    executions,
    dailyRollups,
    patientSnaps,
    clinicSnaps,
    exerciseRollups,
    alerts,
    accessCodes,
    assignments,
    conversations,
    routines,
    webhookEvents,
    paymentMethods,
    weeklyRollups,
    monthlyRollups,
  ] = await Promise.all([
    ctx.db
      .query("clinicMemberships")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("clinicFiles")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("clinicOwnershipAudit")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("plans")
      .withIndex("by_clinicId_estado", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("sessions")
      .withIndex("by_clinicId_fecha", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("exerciseExecutions")
      .withIndex("by_clinicId_fecha", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("dailyPatientRollup")
      .withIndex("by_clinicId_fecha", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("patientMetricsSnapshot")
      .withIndex("by_clinicId_ventana_riskScore", (q) =>
        q.eq("clinicId", clinicId),
      )
      .collect(),
    ctx.db
      .query("clinicMetricsSnapshot")
      .withIndex("by_clinicId_ventana", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("exerciseUsageRollup")
      .withIndex("by_clinicId_anioMes", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("physioAlerts")
      .withIndex("by_clinicId_estado", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("accessCodes")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("assignments")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("conversations")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("routines")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_clinicId_createdMs", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("clinicPaymentMethods")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("weeklyPatientRollup")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
    ctx.db
      .query("monthlyPatientRollup")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect(),
  ]);

  // planExercises por cada plan.
  let planExercisesCount = 0;
  for (const plan of plans) {
    const list = await ctx.db
      .query("planExercises")
      .withIndex("by_planId", (q) => q.eq("planId", plan._id))
      .collect();
    planExercisesCount += list.length;
  }

  // routineExercises por cada routine.
  let routineExercisesCount = 0;
  for (const r of routines) {
    const list = await ctx.db
      .query("routineExercises")
      .withIndex("by_routineId", (q) => q.eq("routineId", r._id))
      .collect();
    routineExercisesCount += list.length;
  }

  // messages por cada conversation.
  let messagesCount = 0;
  for (const c of conversations) {
    const list = await ctx.db
      .query("messages")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", c._id))
      .collect();
    messagesCount += list.length;
  }

  return {
    clinicMemberships: memberships.length,
    clinicFiles: files.length,
    clinicBilling: billing.length,
    clinicOwnershipAudit: ownershipAudit.length,
    plans: plans.length,
    planExercises: planExercisesCount,
    sessions: sessions.length,
    exerciseExecutions: executions.length,
    dailyPatientRollup: dailyRollups.length,
    patientMetricsSnapshot: patientSnaps.length,
    clinicMetricsSnapshot: clinicSnaps.length,
    exerciseUsageRollup: exerciseRollups.length,
    physioAlerts: alerts.length,
    accessCodes: accessCodes.length,
    assignments: assignments.length,
    conversations: conversations.length,
    messages: messagesCount,
    routines: routines.length,
    routineExercises: routineExercisesCount,
    stripeWebhookEvents: webhookEvents.length,
    clinicPaymentMethods: paymentMethods.length,
    weeklyPatientRollup: weeklyRollups.length,
    monthlyPatientRollup: monthlyRollups.length,
  };
}

/**
 * Inspecciona el contenido de una clínica sin tocar nada. Devuelve el
 * nombre actual y el recuento de filas en cada tabla relacionada. Útil
 * para decidir si conviene borrar o no.
 */
export const inspect = internalQuery({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, { clinicId }) => {
    const clinic = await ctx.db.get(clinicId);
    if (!clinic) {
      return { exists: false as const };
    }
    const counts = await recolectarCounts(ctx, clinicId);
    return {
      exists: true as const,
      clinicId,
      nombre: clinic.nombre,
      createdBy: clinic.createdBy,
      ownerUserId: clinic.ownerUserId,
      counts,
    };
  },
});

/**
 * Borra una clínica y todas sus dependencias. Si `apply === false` solo
 * reporta lo que borraría sin tocar nada (dry-run).
 *
 * Requiere `confirmName` coincidente con `clinic.nombre` para evitar
 * borrados por confusión de id.
 *
 * Con `apply === true` no borra en esta transacción: programa
 * `purgeClinicBatch`, que avanza por lotes hasta borrar el documento
 * `clinics`. El recuento solo se hace en el dry-run (es una lectura sin
 * límite, como `inspect`).
 */
export const run = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    confirmName: v.string(),
    apply: v.optional(v.boolean()),
  },
  handler: async (ctx, { clinicId, confirmName, apply = false }) => {
    const clinic = await ctx.db.get(clinicId);
    if (!clinic) {
      throw new ConvexError({
        code: "CLINIC_NOT_FOUND",
        message: `Clínica ${clinicId} no existe.`,
      });
    }
    if (clinic.nombre.trim() !== confirmName.trim()) {
      throw new ConvexError({
        code: "NAME_MISMATCH",
        message: `El nombre confirmado ("${confirmName}") no coincide con el actual ("${clinic.nombre}"). Aborto sin tocar nada.`,
      });
    }

    if (!apply) {
      const counts = await recolectarCounts(ctx, clinicId);
      console.log(
        `[deleteClinicCascade DRY-RUN] clinic="${clinic.nombre}" (${clinicId}) counts:`,
        JSON.stringify(counts),
      );
      return {
        applied: false as const,
        clinicId,
        nombre: clinic.nombre,
        counts,
      };
    }

    await ctx.scheduler.runAfter(
      0,
      internal.migrations.deleteClinicCascade.purgeClinicBatch,
      {
        clinicId,
      },
    );
    console.log(
      `[deleteClinicCascade APPLIED] clinic="${clinic.nombre}" (${clinicId}): purga por lotes programada`,
    );
    return { applied: true as const, clinicId, nombre: clinic.nombre };
  },
});

/** Documentos que toca como mucho cada invocación de `purgeClinicBatch`. */
export const LOTE_CLINICA = 200;

/**
 * Un lote de la purga de soporte (`run`): avanza y se reprograma hasta que el
 * documento `clinics` desaparece. Si una invocación falla, se relanza `run`
 * (o esta misma) y sigue por donde iba: cada fase reconsulta lo que le queda.
 */
export const purgeClinicBatch = internalMutation({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, { clinicId }) => {
    if (!(await ctx.db.get(clinicId))) return;
    const paso = await purgeClinicStep(ctx, clinicId, LOTE_CLINICA);
    if (!paso.terminado) {
      await ctx.scheduler.runAfter(
        0,
        internal.migrations.deleteClinicCascade.purgeClinicBatch,
        { clinicId },
      );
    }
  },
});

// --- purga por lotes ---------------------------------------------------------

type FasePurga = (
  ctx: MutationCtx,
  clinicId: Id<"clinics">,
  max: number,
) => Promise<number>;

/**
 * Fases de la purga, en orden: hijos primero, padre al final. Cada una procesa
 * como mucho `max` documentos de lo que le queda y devuelve cuántos ha
 * procesado; 0 significa que la fase está vacía. Todas borran lo que tocan,
 * así que basta reconsultar el índice: no hace falta cursor.
 *
 * Usa `internalMutation` con triggers: borrar `plans`, `sessions` y
 * `exerciseExecutions` mantiene al día sus agregados.
 */
const FASES_PURGA: FasePurga[] = [
  // plans → planExercises
  async (ctx, clinicId, max) => {
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_clinicId_estado", (q) => q.eq("clinicId", clinicId))
      .first();
    if (!plan) return 0;
    const hijos = await ctx.db
      .query("planExercises")
      .withIndex("by_planId", (q) => q.eq("planId", plan._id))
      .take(max);
    return borrarPadreConHijos(ctx, plan._id, hijos, max);
  },
  // sessions → exerciseExecutions
  async (ctx, clinicId, max) => {
    const sesion = await ctx.db
      .query("sessions")
      .withIndex("by_clinicId_fecha", (q) => q.eq("clinicId", clinicId))
      .first();
    if (!sesion) return 0;
    const hijos = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sesion._id))
      .take(max);
    return borrarPadreConHijos(ctx, sesion._id, hijos, max);
  },
  // exerciseExecutions: defensa en profundidad por referencias directas.
  porIndice("exerciseExecutions", "by_clinicId_fecha"),
  porIndice("dailyPatientRollup", "by_clinicId_fecha"),
  porIndice("weeklyPatientRollup", "by_clinicId"),
  porIndice("monthlyPatientRollup", "by_clinicId"),
  // Agregado directo (sin trigger) de pacientes con plan en curso: se vacía
  // el namespace entero. `clear` es acotado (programa el borrado de nodos);
  // solo se llama si queda algo, para no recrear el árbol en cada lote.
  async (ctx, clinicId) => {
    const n = await patientsWithActivePlanByClinic.count(ctx, {
      namespace: clinicId,
    });
    if (n === 0) return 0;
    await patientsWithActivePlanByClinic.clear(ctx, { namespace: clinicId });
    return 1;
  },
  // patientMetricsSnapshot junto con sus entradas en los 3 DirectAggregates
  // particionados por (clinicId, ventana).
  async (ctx, clinicId, max) =>
    (await _deleteAllPatientSnapshotsForClinic(ctx, clinicId, max))
      .deletedSnapshots,
  porIndice("clinicMetricsSnapshot", "by_clinicId_ventana"),
  porIndice("exerciseUsageRollup", "by_clinicId_anioMes"),
  porIndice("physioAlerts", "by_clinicId_estado"),
  porIndice("accessCodes", "by_clinicId"),
  porIndice("assignments", "by_clinicId"),
  // conversations → messages
  async (ctx, clinicId, max) => {
    const conv = await ctx.db
      .query("conversations")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .first();
    if (!conv) return 0;
    const hijos = await ctx.db
      .query("messages")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conv._id))
      .take(max);
    return borrarPadreConHijos(ctx, conv._id, hijos, max);
  },
  // routines → routineExercises
  async (ctx, clinicId, max) => {
    const rutina = await ctx.db
      .query("routines")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .first();
    if (!rutina) return 0;
    const hijos = await ctx.db
      .query("routineExercises")
      .withIndex("by_routineId", (q) => q.eq("routineId", rutina._id))
      .take(max);
    return borrarPadreConHijos(ctx, rutina._id, hijos, max);
  },
  porIndice("stripeWebhookEvents", "by_clinicId_createdMs"),
  porIndice("clinicMemberships", "by_clinicId"),
  porIndice("clinicFiles", "by_clinicId"),
  porIndice("clinicBilling", "by_clinicId"),
  porIndice("clinicPaymentMethods", "by_clinicId"),
  // `clinicOwnershipAudit` NO se borra: es la auditoría de los cambios de
  // propiedad y debe sobrevivir a la clínica. `consents` tampoco.
];

/**
 * Un paso de la purga de una clínica: procesa como mucho `max` documentos y
 * dice si ha terminado.
 *
 * La usan dos caminos con validaciones muy distintas:
 *   - `run` / `purgeClinicBatch` (mantenimiento): confirma el nombre exacto.
 *   - el borrado de cuenta (`users/deletionPhases.ts`, fase `clinicas`): el
 *     propietario cierra sus clínicas al eliminar su cuenta (guideline
 *     5.1.1(v) de Apple); revalida la propiedad en cada paso.
 *
 * Sin estado entre pasos: cada invocación recorre las fases desde el
 * principio saltando las vacías. El documento `clinics` solo se borra en la
 * transacción que ha visto todas las fases vacías, así que lo que se cree en
 * la clínica entre dos pasos (un paciente que sigue entrando) también se
 * purga, sin bloquear a nadie.
 *
 * No valida nada por sí misma ni cancela la suscripción de Stripe: eso es
 * responsabilidad del caller.
 */
export async function purgeClinicStep(
  ctx: MutationCtx,
  clinicId: Id<"clinics">,
  max: number,
): Promise<{ procesados: number; terminado: boolean }> {
  let restante = max;
  for (const fase of FASES_PURGA) {
    while (restante > 0) {
      const n = await fase(ctx, clinicId, restante);
      if (n === 0) break;
      restante -= n;
    }
    if (restante <= 0) return { procesados: max, terminado: false };
  }
  if (await ctx.db.get(clinicId)) await ctx.db.delete(clinicId);
  return { procesados: max - restante + 1, terminado: true };
}

// --- helpers ---------------------------------------------------------------

type TablaPorClinica =
  | "exerciseExecutions"
  | "dailyPatientRollup"
  | "weeklyPatientRollup"
  | "monthlyPatientRollup"
  | "clinicPaymentMethods"
  | "clinicMetricsSnapshot"
  | "exerciseUsageRollup"
  | "physioAlerts"
  | "accessCodes"
  | "assignments"
  | "clinicMemberships"
  | "clinicFiles"
  | "clinicBilling"
  | "stripeWebhookEvents";

/** Fase que borra hasta `max` filas de `table` de la clínica por su índice. */
function porIndice(table: TablaPorClinica, indexName: string): FasePurga {
  return async (ctx, clinicId, max) => {
    // `q.eq` con el primer campo del índice basta para iterar todas las filas
    // de esa clínica.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const docs = await (ctx.db.query(table) as any)
      .withIndex(indexName, (q: { eq: (f: string, v: unknown) => unknown }) =>
        q.eq("clinicId", clinicId),
      )
      .take(max);
    for (const d of docs as Array<{ _id: Id<TableNames> }>) {
      await ctx.db.delete(d._id);
    }
    return docs.length;
  };
}

/** Borra un lote de hijos y, si con él se vacía, el padre. */
async function borrarPadreConHijos(
  ctx: MutationCtx,
  padreId: Id<TableNames>,
  hijos: Array<{ _id: Id<TableNames> }>,
  max: number,
): Promise<number> {
  for (const h of hijos) await ctx.db.delete(h._id);
  if (hijos.length < max) {
    await ctx.db.delete(padreId);
    return hijos.length + 1;
  }
  return hijos.length;
}
