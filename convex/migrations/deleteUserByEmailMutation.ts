/**
 * Mutation auxiliar de `migrations/deleteUserByEmail`. Hace el borrado en
 * cascada de todos los registros del usuario dentro de Convex y devuelve los
 * datos necesarios (externalId, avatarKey) para que el action orquestador
 * limpie después Better-Auth y R2.
 *
 * Se separa del action para que el borrado en Convex ocurra dentro de una
 * única transacción y para no forzar runtime Node en una mutation.
 *
 * Reglas (plan `prelanzamiento`, S01):
 *   - `internalMutation` con triggers: borrar `sessions`, `plans` y
 *     `exerciseExecutions` mantiene al día sus agregados.
 *   - D4: los planes que el usuario lleva como fisio en clínicas que siguen
 *     vivas no se borran — pasan al propietario de la clínica. Solo se borran
 *     los de clínicas que ya no existen (las que el propietario cierra se
 *     purgan antes, en `purgeClinicForAccountDeletion`).
 *   - Toda lectura va por índice: nada de escanear tablas enteras.
 *   - `consents` y `clinicOwnershipAudit` NO se borran: son la prueba del
 *     consentimiento (art. 7.1 RGPD) y la auditoría de cambios de propiedad.
 */

import { v } from "convex/values";
import { internalMutation } from "../_helpers/mutationWithTriggers";
import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { nombreCompleto } from "../billing/internal";
import { _deletePatientSnapshotsForClinic } from "../snapshots/internal";
import { patientsWithActivePlanByClinic } from "../aggregates/patientsWithActivePlanByClinic";

/**
 * Propietario vigente de la clínica, si sigue existiendo y no es el usuario
 * que se borra. `null` si no hay a quién traspasar el contenido.
 */
async function propietarioVivo(
  ctx: MutationCtx,
  cache: Map<Id<"clinics">, Id<"users"> | null>,
  clinicId: Id<"clinics"> | undefined,
  userId: Id<"users">,
): Promise<Id<"users"> | null> {
  if (!clinicId) return null;
  if (cache.has(clinicId)) return cache.get(clinicId) ?? null;
  const clinic = await ctx.db.get(clinicId);
  const owner =
    clinic && clinic.ownerUserId !== userId ? clinic.ownerUserId : null;
  cache.set(clinicId, owner);
  return owner;
}

type DeleteStats = {
  clinicsReassigned: number;
  clinicsOrphaned: number;
  clinicsOwnerReassigned: number;
  clinicsOwnerOrphaned: number;
  conversations: number;
  messages: number;
  plans: number;
  plansReassigned: number;
  planExercises: number;
  routines: number;
  routineExercises: number;
  sessions: number;
  exerciseExecutions: number;
  dailyRollups: number;
  weeklyRollups: number;
  monthlyRollups: number;
  patientSnapshots: number;
  physioAlertsDeleted: number;
  physioAlertsCleared: number;
  assignments: number;
  exerciseFavorites: number;
  accessTokens: number;
  accessCodes: number;
  verificationCodes: number;
  recoveryCodes: number;
  clinicMemberships: number;
  pushTokens: number;
  notificationPreferences: number;
  pushSendLog: number;
};

/**
 * Acepta `userId` o `email`. El autoborrado desde la app (`users/deletion.ts`)
 * pasa **siempre** el `userId` resuelto desde la sesión: aceptar un email
 * arbitrario en un flujo autenticado permitiría borrar la cuenta de otra
 * persona. El `email` se mantiene para el uso por CLI/dashboard.
 */
export const collectAndDeleteConvex = internalMutation({
  args: {
    email: v.optional(v.string()),
    userId: v.optional(v.id("users")),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    userId: Id<"users">;
    /** Email real del documento, necesario para limpiar Better-Auth. */
    email: string;
    externalId: string;
    avatarKey: string | null;
    stats: DeleteStats;
  }> => {
    if (!args.userId && !args.email) {
      throw new Error("MISSING_IDENTIFIER: se requiere userId o email");
    }

    const user = args.userId
      ? await ctx.db.get(args.userId)
      : await ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", args.email as string))
          .unique();

    if (!user) {
      throw new Error(`USER_NOT_FOUND: ${args.userId ?? args.email}`);
    }

    const userId = user._id;
    const externalId = user.externalId;
    const avatarKey = user.avatar ?? null;

    const stats: DeleteStats = {
      clinicsReassigned: 0,
      clinicsOrphaned: 0,
      clinicsOwnerReassigned: 0,
      clinicsOwnerOrphaned: 0,
      conversations: 0,
      messages: 0,
      plans: 0,
      plansReassigned: 0,
      planExercises: 0,
      routines: 0,
      routineExercises: 0,
      sessions: 0,
      exerciseExecutions: 0,
      dailyRollups: 0,
      weeklyRollups: 0,
      monthlyRollups: 0,
      patientSnapshots: 0,
      physioAlertsDeleted: 0,
      physioAlertsCleared: 0,
      assignments: 0,
      exerciseFavorites: 0,
      accessTokens: 0,
      accessCodes: 0,
      verificationCodes: 0,
      recoveryCodes: 0,
      clinicMemberships: 0,
      pushTokens: 0,
      notificationPreferences: 0,
      pushSendLog: 0,
    };

    // 1. Reasignar `clinics.createdBy` y `clinics.ownerUserId` cuando el
    //    usuario los ocupaba. Si no hay otro admin/fisio en la clínica,
    //    dejamos el campo huérfano (no la borramos: puede contener datos
    //    reales de otros pacientes).
    //
    //    `ownerUserId` es especialmente sensible: el schema lo declara
    //    obligatorio (`v.id("users")`) con la invariante de que toda clínica
    //    tiene exactamente un owner, y de él cuelga la gestión de la
    //    suscripción. Dejarlo apuntando a un documento borrado rompe esa
    //    invariante, así que quien invoque este borrado debería haber exigido
    //    antes la transferencia de propiedad (ver `users/deletion.ts`). Aquí
    //    se resuelve igualmente por si el borrado llega por la vía de
    //    mantenimiento (CLI).
    const clinicasCreadas = await ctx.db
      .query("clinics")
      .withIndex("by_createdBy", (q) => q.eq("createdBy", userId))
      .collect();
    const clinicasPropias = await ctx.db
      .query("clinics")
      .withIndex("by_ownerUserId", (q) => q.eq("ownerUserId", userId))
      .collect();
    const clinicasAfectadas = new Map<Id<"clinics">, Doc<"clinics">>();
    for (const c of [...clinicasCreadas, ...clinicasPropias]) {
      clinicasAfectadas.set(c._id, c);
    }
    for (const clinic of clinicasAfectadas.values()) {
      const esCreator = clinic.createdBy === userId;
      const esOwner = clinic.ownerUserId === userId;
      if (!esCreator && !esOwner) continue;

      const memberships = await ctx.db
        .query("clinicMemberships")
        .withIndex("by_clinicId", (q) => q.eq("clinicId", clinic._id))
        .collect();
      const otroAdmin = memberships.find(
        (m) => m.userId !== userId && m.puesto === "admin",
      );
      const otroFisio = memberships.find(
        (m) => m.userId !== userId && m.puesto === "fisio",
      );
      const reemplazo = otroAdmin ?? otroFisio;

      if (esCreator) {
        if (reemplazo) {
          await ctx.db.patch(clinic._id, { createdBy: reemplazo.userId });
          stats.clinicsReassigned++;
        } else {
          stats.clinicsOrphaned++;
          console.warn(
            `[deleteUser] clínica ${clinic._id} sin reemplazo para createdBy. Queda huérfana.`,
          );
        }
      }

      if (esOwner) {
        if (reemplazo) {
          await ctx.db.patch(clinic._id, { ownerUserId: reemplazo.userId });
          stats.clinicsOwnerReassigned++;
          // No queda audit ni usuario del que deducir el nombre saliente:
          // se pasa explícito para que el customer de Stripe se actualice.
          await ctx.scheduler.runAfter(
            0,
            internal.billing.actions.syncCustomerOwner,
            { clinicId: clinic._id, ownerAnteriorNombre: nombreCompleto(user) },
          );
        } else {
          stats.clinicsOwnerOrphaned++;
          console.error(
            `[deleteUser] clínica ${clinic._id} se queda sin owner: no hay otro admin/fisio. ` +
              `Revisar manualmente — la gestión de la suscripción queda sin responsable.`,
          );
        }
      }
    }

    // 2. Conversaciones (paciente o fisio) + sus mensajes en cascada.
    const convsAsPaciente = await ctx.db
      .query("conversations")
      .withIndex("by_pacienteId_lastMessageAt", (q) =>
        q.eq("pacienteId", userId),
      )
      .collect();
    const convsAsFisio = await ctx.db
      .query("conversations")
      .withIndex("by_fisioId_lastMessageAt", (q) => q.eq("fisioId", userId))
      .collect();
    const allConvs = new Map<Id<"conversations">, Doc<"conversations">>();
    for (const c of [...convsAsPaciente, ...convsAsFisio]) {
      allConvs.set(c._id, c);
    }
    for (const conv of allConvs.values()) {
      const msgs = await ctx.db
        .query("messages")
        .withIndex("by_conversationId", (q) =>
          q.eq("conversationId", conv._id),
        )
        .collect();
      for (const m of msgs) {
        await ctx.db.delete(m._id);
        stats.messages++;
      }
      await ctx.db.delete(conv._id);
      stats.conversations++;
    }

    // 3. Planes + sus planExercises en cascada.
    //    - Como paciente: se borran (derecho de supresión).
    //    - Como fisio de otro paciente (D4): si la clínica del plan sigue viva,
    //      el plan pasa a su propietario; es historial clínico del paciente,
    //      que sigue en la clínica. Solo se borra si no hay clínica viva.
    const ownerCache = new Map<Id<"clinics">, Id<"users"> | null>();
    const plansAsPaciente = await ctx.db
      .query("plans")
      .withIndex("by_pacienteId", (q) => q.eq("pacienteId", userId))
      .collect();
    const plansAsFisio = await ctx.db
      .query("plans")
      .withIndex("by_fisioId", (q) => q.eq("fisioId", userId))
      .collect();
    const allPlans = new Map<Id<"plans">, Doc<"plans">>();
    for (const p of plansAsPaciente) allPlans.set(p._id, p);
    for (const p of plansAsFisio) {
      if (allPlans.has(p._id)) continue;
      const owner = await propietarioVivo(ctx, ownerCache, p.clinicId, userId);
      if (owner) {
        await ctx.db.patch(p._id, { fisioId: owner });
        stats.plansReassigned++;
        continue;
      }
      allPlans.set(p._id, p);
    }
    for (const plan of allPlans.values()) {
      const pes = await ctx.db
        .query("planExercises")
        .withIndex("by_planId", (q) => q.eq("planId", plan._id))
        .collect();
      for (const pe of pes) {
        await ctx.db.delete(pe._id);
        stats.planExercises++;
      }
      await ctx.db.delete(plan._id);
      stats.plans++;
    }

    // 4. Rutinas (autor) + routineExercises en cascada.
    const routines = await ctx.db
      .query("routines")
      .withIndex("by_autorId", (q) => q.eq("autorId", userId))
      .collect();
    for (const routine of routines) {
      const rxs = await ctx.db
        .query("routineExercises")
        .withIndex("by_routineId", (q) => q.eq("routineId", routine._id))
        .collect();
      for (const rx of rxs) {
        await ctx.db.delete(rx._id);
        stats.routineExercises++;
      }
      await ctx.db.delete(routine._id);
      stats.routines++;
    }

    // 5. Sesiones (paciente).
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_pacienteId", (q) => q.eq("pacienteId", userId))
      .collect();
    for (const s of sessions) {
      await ctx.db.delete(s._id);
      stats.sessions++;
    }

    // 6. Ejecuciones de ejercicio (paciente).
    const execs = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_pacienteId_fecha", (q) => q.eq("pacienteId", userId))
      .collect();
    for (const e of execs) {
      await ctx.db.delete(e._id);
      stats.exerciseExecutions++;
    }

    // 7. Rollups diarios / semanales / mensuales (paciente).
    const dailies = await ctx.db
      .query("dailyPatientRollup")
      .withIndex("by_pacienteId_fecha", (q) => q.eq("pacienteId", userId))
      .collect();
    for (const d of dailies) {
      await ctx.db.delete(d._id);
      stats.dailyRollups++;
    }

    const weeklies = await ctx.db
      .query("weeklyPatientRollup")
      .withIndex("by_pacienteId_anioSemana", (q) => q.eq("pacienteId", userId))
      .collect();
    for (const w of weeklies) {
      await ctx.db.delete(w._id);
      stats.weeklyRollups++;
    }

    const monthlies = await ctx.db
      .query("monthlyPatientRollup")
      .withIndex("by_pacienteId_anioMes", (q) => q.eq("pacienteId", userId))
      .collect();
    for (const m of monthlies) {
      await ctx.db.delete(m._id);
      stats.monthlyRollups++;
    }

    // 8. Snapshots y agregados por paciente.
    //    Como paciente: por cada clínica donde tenga snapshot o membresía, se
    //    purgan los snapshots junto con sus entradas en los DirectAggregates
    //    (`patientsByClinic*`) y su entrada en `patientsWithActivePlanByClinic`.
    const snapsAsPaciente = await ctx.db
      .query("patientMetricsSnapshot")
      .withIndex("by_pacienteId_ventana", (q) => q.eq("pacienteId", userId))
      .collect();
    const membershipsDelUsuario = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    const clinicasComoPaciente = new Set<Id<"clinics">>([
      ...snapsAsPaciente.map((s) => s.clinicId),
      ...membershipsDelUsuario.map((m) => m.clinicId),
    ]);
    for (const clinicId of clinicasComoPaciente) {
      const { deletedSnapshots } = await _deletePatientSnapshotsForClinic(
        ctx,
        userId,
        clinicId,
      );
      stats.patientSnapshots += deletedSnapshots;
      await patientsWithActivePlanByClinic.deleteIfExists(ctx, {
        namespace: clinicId,
        key: null,
        id: userId,
      });
    }
    //    Como fisio: el snapshot es del paciente; pasa al propietario si la
    //    clínica sigue viva (lo recalcula el cron con el fisio del plan).
    const snapsAsFisio = await ctx.db
      .query("patientMetricsSnapshot")
      .withIndex("by_fisioId_ventana_adherencia", (q) =>
        q.eq("fisioId", userId),
      )
      .collect();
    for (const s of snapsAsFisio) {
      if (s.pacienteId === userId) continue;
      const owner = await propietarioVivo(ctx, ownerCache, s.clinicId, userId);
      if (owner) {
        await ctx.db.patch(s._id, { fisioId: owner });
      } else {
        await _deletePatientSnapshotsForClinic(ctx, s.pacienteId, s.clinicId);
        stats.patientSnapshots++;
      }
    }

    // 9. Alertas: borrar si paciente; limpiar revisadaPor si solo es revisor.
    const alertsAsPaciente = await ctx.db
      .query("physioAlerts")
      .withIndex("by_pacienteId_estado", (q) => q.eq("pacienteId", userId))
      .collect();
    const deletedAlertIds = new Set<Id<"physioAlerts">>();
    for (const a of alertsAsPaciente) {
      await ctx.db.delete(a._id);
      deletedAlertIds.add(a._id);
      stats.physioAlertsDeleted++;
    }
    const alertsRevisadas = await ctx.db
      .query("physioAlerts")
      .withIndex("by_revisadaPor", (q) => q.eq("revisadaPor", userId))
      .collect();
    for (const a of alertsRevisadas) {
      if (deletedAlertIds.has(a._id)) continue;
      await ctx.db.patch(a._id, { revisadaPor: undefined });
      stats.physioAlertsCleared++;
    }

    // 10. Asignaciones (paciente o fisio).
    const assignsAsPaciente = await ctx.db
      .query("assignments")
      .withIndex("by_pacienteId_clinicId", (q) => q.eq("pacienteId", userId))
      .collect();
    const assignsAsFisio = await ctx.db
      .query("assignments")
      .withIndex("by_fisioId_clinicId", (q) => q.eq("fisioId", userId))
      .collect();
    const allAssigns = new Map<Id<"assignments">, Doc<"assignments">>();
    for (const a of [...assignsAsPaciente, ...assignsAsFisio]) {
      allAssigns.set(a._id, a);
    }
    for (const a of allAssigns.values()) {
      await ctx.db.delete(a._id);
      stats.assignments++;
    }

    // 11. Favoritos.
    const favorites = await ctx.db
      .query("exerciseFavorites")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    for (const f of favorites) {
      await ctx.db.delete(f._id);
      stats.exerciseFavorites++;
    }

    // 12. Access tokens (userId y creadoPor).
    const tokensAsUser = await ctx.db
      .query("accessTokens")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    const tokensCreados = await ctx.db
      .query("accessTokens")
      .withIndex("by_creadoPor", (q) => q.eq("creadoPor", userId))
      .collect();
    const tokenIds = new Set<Id<"accessTokens">>();
    for (const t of [...tokensAsUser, ...tokensCreados]) tokenIds.add(t._id);
    for (const tid of tokenIds) {
      await ctx.db.delete(tid);
      stats.accessTokens++;
    }

    // 13. Códigos de acceso (creadoPor).
    const codigosCreados = await ctx.db
      .query("accessCodes")
      .withIndex("by_creadoPor", (q) => q.eq("creadoPor", userId))
      .collect();
    for (const c of codigosCreados) {
      await ctx.db.delete(c._id);
      stats.accessCodes++;
    }

    // 14. Códigos de verificación.
    const verCodes = await ctx.db
      .query("verificationCodes")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    for (const v of verCodes) {
      await ctx.db.delete(v._id);
      stats.verificationCodes++;
    }

    // 15. Códigos de recuperación (por email).
    const recCodes = await ctx.db
      .query("recoveryCodes")
      .withIndex("by_email", (q) => q.eq("email", user.email))
      .collect();
    for (const r of recCodes) {
      await ctx.db.delete(r._id);
      stats.recoveryCodes++;
    }

    // 16. Membresías de clínica. Si el puesto ocupaba plaza facturable
    //     (fisio/admin) en una clínica que sigue viva, se reajusta la
    //     cantidad de la suscripción de Stripe.
    for (const m of membershipsDelUsuario) {
      await ctx.db.delete(m._id);
      stats.clinicMemberships++;
      if (m.puesto !== "fisio" && m.puesto !== "admin") continue;
      if (!(await ctx.db.get(m.clinicId))) continue;
      await ctx.scheduler.runAfter(
        0,
        internal.billing.internal.syncQuantityFromMemberships,
        { clinicId: m.clinicId },
      );
    }

    // 17. Datos de notificaciones: token del dispositivo, preferencias y log
    //     de envíos. Son datos personales (identifican el dispositivo), así
    //     que deben desaparecer con la cuenta — de lo contrario quedaría
    //     información del usuario tras ejercer el derecho de supresión.
    const pushTokens = await ctx.db
      .query("pushTokens")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    for (const t of pushTokens) {
      await ctx.db.delete(t._id);
      stats.pushTokens++;
    }

    const notifPrefs = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    for (const p of notifPrefs) {
      await ctx.db.delete(p._id);
      stats.notificationPreferences++;
    }

    const sendLogs = await ctx.db
      .query("pushSendLog")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    for (const l of sendLogs) {
      await ctx.db.delete(l._id);
      stats.pushSendLog++;
    }

    // `consents` y `clinicOwnershipAudit` se conservan a propósito (ver
    // cabecera): son prueba de consentimiento y auditoría.

    // 18. Documento `users` (al final, cuando ya no quedan referencias).
    await ctx.db.delete(userId);

    return { userId, email: user.email, externalId, avatarKey, stats };
  },
});
