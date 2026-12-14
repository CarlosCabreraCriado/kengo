import { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { Id } from "../_generated/dataModel";
import { _deletePatientSnapshotsForClinic } from "../snapshots/internal";
import { closePlan } from "./planLifecycle";
import { getCurrentDateInTz } from "./datetime";
import { getPatientTz } from "./patientTz";
import { deleteConversationWithMessages } from "../conversations/helpers";

/**
 * Cascada cuando se elimina la condición de paciente del usuario en la
 * clínica (puesto principal `paciente`, o fisio/admin con
 * `tambienEsPaciente: true` que sale completamente):
 *   - Borra `assignments(pacienteId, clinicId)`.
 *   - Cancela los planes activos del usuario atribuidos a esa clínica
 *     donde figure como paciente (soft-delete, preserva historial).
 *   - Para los planes en borrador: por defecto los cancela (auto-salida del
 *     paciente); si `hardDeleteBorradores: true`, los borra junto con sus
 *     `planExercises` (expulsión por admin: no tiene sentido conservar
 *     borradores que el paciente nunca llegó a ejecutar).
 *   - Borra (hard-delete) las conversaciones donde el usuario figuraba como
 *     paciente, junto con sus mensajes. Si el paciente vuelve a vincularse,
 *     la conversación con el fisio responsable se crea de cero.
 *   - Purga sus `patientMetricsSnapshot` y entradas en los DirectAggregates
 *     `patientsByClinic{Adherencia,RiskScore,Dolor}`.
 *
 * Asume que la membresía ya ha sido eliminada por el caller.
 */
export async function cascadeRemovePatient(
  ctx: MutationCtx,
  userId: Id<"users">,
  clinicId: Id<"clinics">,
  options?: { hardDeleteBorradores?: boolean },
): Promise<void> {
  const assignments = await ctx.db
    .query("assignments")
    .withIndex("by_pacienteId_clinicId", (q) =>
      q.eq("pacienteId", userId).eq("clinicId", clinicId),
    )
    .collect();
  for (const a of assignments) await ctx.db.delete(a._id);

  const planesActivos = await ctx.db
    .query("plans")
    .withIndex("by_pacienteId_estado", (q) =>
      q.eq("pacienteId", userId).eq("estado", "activo"),
    )
    .collect();
  const planesBorrador = await ctx.db
    .query("plans")
    .withIndex("by_pacienteId_estado", (q) =>
      q.eq("pacienteId", userId).eq("estado", "borrador"),
    )
    .collect();
  // Cancelar = cerrar con `fechaCierre`: los planes dejan de contar desde hoy
  // y los días pasados del paciente en la clínica se conservan.
  const today = getCurrentDateInTz(await getPatientTz(ctx, userId));
  let cerrados = 0;
  for (const p of planesActivos) {
    if (p.clinicId === clinicId) {
      await closePlan(ctx, p, "cancelado", today);
      cerrados += 1;
    }
  }
  for (const p of planesBorrador) {
    if (p.clinicId !== clinicId) continue;
    // Un borrador con `fechaCierre` estuvo activo: tiene historial, no se borra.
    if (options?.hardDeleteBorradores && p.fechaCierre === undefined) {
      const exes = await ctx.db
        .query("planExercises")
        .withIndex("by_planId", (q) => q.eq("planId", p._id))
        .collect();
      for (const e of exes) await ctx.db.delete(e._id);
      await ctx.db.delete(p._id);
    } else {
      await closePlan(ctx, p, "cancelado", today);
    }
  }
  if (cerrados > 0) {
    // Los esperados de hoy cambian: refrescar el rollup del día.
    await ctx.scheduler.runAfter(
      0,
      internal.rollups.internal.recomputeDayAndPropagate,
      { pacienteId: userId, fecha: today },
    );
  }

  const conversacionesPaciente = await ctx.db
    .query("conversations")
    .withIndex("by_pacienteId_lastMessageAt", (q) =>
      q.eq("pacienteId", userId),
    )
    .collect();
  for (const c of conversacionesPaciente) {
    if (c.clinicId !== clinicId) continue;
    await deleteConversationWithMessages(ctx, c._id);
  }

  await _deletePatientSnapshotsForClinic(ctx, userId, clinicId);
}
