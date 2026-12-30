/**
 * Borrado de cuenta por lotes (plan `prelanzamiento`, S02).
 *
 * El borrado de un usuario ya no es una única transacción: avanza por fases en
 * segundo plano y cada invocación de `runPhase` toca como mucho `LOTE`
 * documentos, guarda la fase en `accountDeletions` y se reprograma.
 *
 * Por qué no hace falta cursor: cada fase **reconsulta por índice lo que le
 * queda** (borra o reasigna, y lo procesado sale del índice). Reejecutar una
 * fase tras un fallo es, por tanto, idempotente: ni duplica ni se salta nada.
 * Si una invocación falla, su transacción se descarta entera; el cron
 * `resumeStalledDeletions` la relanza (máximo 5 veces).
 *
 * Reglas heredadas de S01 (antes en `collectAndDeleteConvex`):
 *   - `internalMutation` con triggers: borrar `sessions`, `plans` y
 *     `exerciseExecutions` mantiene al día sus agregados.
 *   - D4: los planes que el usuario lleva como fisio en clínicas vivas pasan al
 *     propietario de la clínica; solo se borran los de clínicas sin propietario
 *     vivo. Las clínicas del propietario único se purgan en la primera fase.
 *   - `consents` y `clinicOwnershipAudit` NO se borran: son la prueba del
 *     consentimiento (art. 7.1 RGPD) y la auditoría de cambios de propiedad.
 *
 * Orden: clínicas a purgar → reasignar clínicas que creó/posee → datos
 * personales sueltos → chat → actividad como paciente → planes y rutinas →
 * membresías → fila `users` → acción Node final (Better-Auth y R2).
 * Las clínicas van primero porque, si fueran después, la reasignación de
 * `ownerUserId` las traspasaría a otro admin y su purga abortaría.
 */

import { v } from "convex/values";
import { internalMutation } from "../_helpers/mutationWithTriggers";
import { internalQuery, type MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import { nombreCompleto } from "../billing/internal";
import { _deletePatientSnapshotsForClinic } from "../snapshots/internal";
import { patientsWithActivePlanByClinic } from "../aggregates/patientsWithActivePlanByClinic";
import { purgarClinicaDelPropietario } from "./deletionInternal";
import { borradoAbierto } from "../_helpers/permissions";

/** Documentos que toca como mucho cada invocación de `runPhase`. */
export const LOTE = 200;

/** Reanudaciones del cron a partir de las cuales se deja de insistir. */
export const MAX_REANUDACIONES = 5;

/** Sin avance durante este tiempo, el cron da el borrado por interrumpido. */
export const ESTANCADO_MS = 30 * 60 * 1000;

export const FASES = [
  "clinicas",
  "reasignarClinicas",
  "tokens",
  "codigos",
  "notificaciones",
  "favoritos",
  "conversaciones",
  "sesiones",
  "ejecuciones",
  "rollups",
  "snapshots",
  "alertas",
  "planes",
  "rutinas",
  "asignaciones",
  "membresias",
  "usuario",
  /** La fila `users` ya no existe: queda la acción Node final. */
  "externo",
] as const;
export type Fase = (typeof FASES)[number];

type Paso = { procesados: number; terminado: boolean };
type Borrado = Doc<"accountDeletions">;

const hecho = (procesados: number, lote: number, max: number): Paso => ({
  procesados,
  terminado: lote < max,
});

/** Borra los documentos y devuelve cuántos. */
async function borrar(
  ctx: MutationCtx,
  docs: Array<{ _id: Id<TableNames> }>,
): Promise<number> {
  for (const d of docs) await ctx.db.delete(d._id);
  return docs.length;
}

/**
 * Propietario vigente de la clínica, si sigue existiendo y no es el usuario
 * que se borra. `null` si no hay a quién traspasar el contenido.
 */
async function propietarioVivo(
  ctx: MutationCtx,
  clinicId: Id<"clinics"> | undefined,
  userId: Id<"users">,
): Promise<Id<"users"> | null> {
  if (!clinicId) return null;
  const clinic = await ctx.db.get(clinicId);
  return clinic && clinic.ownerUserId !== userId ? clinic.ownerUserId : null;
}

// ─── Fases ───────────────────────────────────────────────────────────────────

/**
 * Cada fase procesa como mucho `max` documentos de lo que le queda y dice si
 * ha terminado. Puede devolver `procesados = max` para ceder el turno.
 */
const PASOS: Record<
  Exclude<Fase, "externo">,
  (ctx: MutationCtx, d: Borrado, max: number) => Promise<Paso>
> = {
  // La clínica en curso es la primera de la lista; se purga por lotes (S03)
  // y sale de la lista cuando ya no existe. Sin cursor: la purga reconsulta
  // lo que le queda a la clínica en cada paso.
  async clinicas(ctx, d, max) {
    const [clinicId, ...resto] = d.clinicasAPurgar;
    if (!clinicId) return { procesados: 0, terminado: true };
    const paso = await purgarClinicaDelPropietario(
      ctx,
      clinicId,
      d.userId,
      max,
    );
    if (!paso.terminado)
      return { procesados: paso.procesados, terminado: false };
    await ctx.db.patch(d._id, { clinicasAPurgar: resto });
    return { procesados: paso.procesados, terminado: resto.length === 0 };
  },

  // `createdBy`/`ownerUserId` de clínicas que siguen vivas (vía de soporte o
  // CLI: desde la app, las del propietario ya se han purgado). Un usuario crea
  // o posee muy pocas clínicas; se procesan todas en un paso.
  async reasignarClinicas(ctx, d) {
    const userId = d.userId;
    const user = await ctx.db.get(userId);
    const creadas = await ctx.db
      .query("clinics")
      .withIndex("by_createdBy", (q) => q.eq("createdBy", userId))
      .take(LOTE);
    const propias = await ctx.db
      .query("clinics")
      .withIndex("by_ownerUserId", (q) => q.eq("ownerUserId", userId))
      .take(LOTE);
    const clinicas = new Map<Id<"clinics">, Doc<"clinics">>();
    for (const c of [...creadas, ...propias]) clinicas.set(c._id, c);
    for (const clinic of clinicas.values()) {
      const gestor = (puesto: "admin" | "fisio") =>
        ctx.db
          .query("clinicMemberships")
          .withIndex("by_clinicId", (q) => q.eq("clinicId", clinic._id))
          .filter((q) =>
            q.and(
              q.eq(q.field("puesto"), puesto),
              q.neq(q.field("userId"), userId),
            ),
          )
          .first();
      const reemplazo = (await gestor("admin")) ?? (await gestor("fisio"));
      if (!reemplazo) {
        console.error(
          `[deleteUser] clínica ${clinic._id} sin admin/fisio que la herede: queda huérfana. ` +
            `Revisar manualmente — la gestión de la suscripción queda sin responsable.`,
        );
        continue;
      }
      if (clinic.createdBy === userId) {
        await ctx.db.patch(clinic._id, { createdBy: reemplazo.userId });
      }
      if (clinic.ownerUserId === userId) {
        await ctx.db.patch(clinic._id, { ownerUserId: reemplazo.userId });
        // No queda audit ni usuario del que deducir el nombre saliente: se
        // pasa explícito para que el customer de Stripe se actualice.
        await ctx.scheduler.runAfter(
          0,
          internal.billing.actions.syncCustomerOwner,
          {
            clinicId: clinic._id,
            ownerAnteriorNombre: user ? nombreCompleto(user) : "",
          },
        );
      }
    }
    return { procesados: clinicas.size, terminado: true };
  },

  async tokens(ctx, d, max) {
    const userId = d.userId;
    const propios = await ctx.db
      .query("accessTokens")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(max);
    let n = await borrar(ctx, propios);
    if (n === max) return { procesados: n, terminado: false };
    const creados = await ctx.db
      .query("accessTokens")
      .withIndex("by_creadoPor", (q) => q.eq("creadoPor", userId))
      .take(max - n);
    n += await borrar(ctx, creados);
    return hecho(n, n, max);
  },

  async codigos(ctx, d, max) {
    const acceso = await ctx.db
      .query("accessCodes")
      .withIndex("by_creadoPor", (q) => q.eq("creadoPor", d.userId))
      .take(max);
    let n = await borrar(ctx, acceso);
    if (n === max) return { procesados: n, terminado: false };
    const verificacion = await ctx.db
      .query("verificationCodes")
      .withIndex("by_userId", (q) => q.eq("userId", d.userId))
      .take(max - n);
    n += await borrar(ctx, verificacion);
    if (n === max) return { procesados: n, terminado: false };
    const recuperacion = await ctx.db
      .query("recoveryCodes")
      .withIndex("by_email", (q) => q.eq("email", d.email))
      .take(max - n);
    n += await borrar(ctx, recuperacion);
    return hecho(n, n, max);
  },

  // Token del dispositivo, preferencias y log de envíos: identifican el
  // dispositivo, así que desaparecen con la cuenta.
  async notificaciones(ctx, d, max) {
    let n = 0;
    for (const tabla of [
      "pushTokens",
      "notificationPreferences",
      "pushSendLog",
    ] as const) {
      const docs = await ctx.db
        .query(tabla)
        .withIndex("by_userId", (q) => q.eq("userId", d.userId))
        .take(max - n);
      n += await borrar(ctx, docs);
      if (n === max) return { procesados: n, terminado: false };
    }
    return { procesados: n, terminado: true };
  },

  async favoritos(ctx, d, max) {
    const docs = await ctx.db
      .query("exerciseFavorites")
      .withIndex("by_userId", (q) => q.eq("userId", d.userId))
      .take(max);
    return hecho(await borrar(ctx, docs), docs.length, max);
  },

  // Conversaciones (paciente o fisio): mensajes por lotes y la conversación
  // cuando se queda vacía.
  async conversaciones(ctx, d, max) {
    const userId = d.userId;
    const conv =
      (await ctx.db
        .query("conversations")
        .withIndex("by_pacienteId_lastMessageAt", (q) =>
          q.eq("pacienteId", userId),
        )
        .first()) ??
      (await ctx.db
        .query("conversations")
        .withIndex("by_fisioId_lastMessageAt", (q) => q.eq("fisioId", userId))
        .first());
    if (!conv) return { procesados: 0, terminado: true };
    const msgs = await ctx.db
      .query("messages")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conv._id))
      .take(max);
    let n = await borrar(ctx, msgs);
    if (msgs.length < max) {
      await ctx.db.delete(conv._id);
      n++;
    }
    return { procesados: n, terminado: false };
  },

  async sesiones(ctx, d, max) {
    const docs = await ctx.db
      .query("sessions")
      .withIndex("by_pacienteId", (q) => q.eq("pacienteId", d.userId))
      .take(max);
    return hecho(await borrar(ctx, docs), docs.length, max);
  },

  async ejecuciones(ctx, d, max) {
    const docs = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_pacienteId_fecha", (q) => q.eq("pacienteId", d.userId))
      .take(max);
    return hecho(await borrar(ctx, docs), docs.length, max);
  },

  async rollups(ctx, d, max) {
    const userId = d.userId;
    let n = await borrar(
      ctx,
      await ctx.db
        .query("dailyPatientRollup")
        .withIndex("by_pacienteId_fecha", (q) => q.eq("pacienteId", userId))
        .take(max),
    );
    if (n === max) return { procesados: n, terminado: false };
    n += await borrar(
      ctx,
      await ctx.db
        .query("weeklyPatientRollup")
        .withIndex("by_pacienteId_anioSemana", (q) =>
          q.eq("pacienteId", userId),
        )
        .take(max - n),
    );
    if (n === max) return { procesados: n, terminado: false };
    n += await borrar(
      ctx,
      await ctx.db
        .query("monthlyPatientRollup")
        .withIndex("by_pacienteId_anioMes", (q) => q.eq("pacienteId", userId))
        .take(max - n),
    );
    return hecho(n, n, max);
  },

  // Snapshots y sus entradas en los agregados por clínica. Como paciente se
  // borran; como fisio pasan al propietario si la clínica sigue viva (el cron
  // los recalcula con el fisio del plan).
  async snapshots(ctx, d, max) {
    const userId = d.userId;
    const comoPaciente = await ctx.db
      .query("patientMetricsSnapshot")
      .withIndex("by_pacienteId_ventana", (q) => q.eq("pacienteId", userId))
      .take(max);
    let n = 0;
    for (const s of comoPaciente) {
      // Borra todas las ventanas de esa clínica: puede que ya no exista.
      if (!(await ctx.db.get(s._id))) continue;
      n += (await _deletePatientSnapshotsForClinic(ctx, userId, s.clinicId))
        .deletedSnapshots;
      await patientsWithActivePlanByClinic.deleteIfExists(ctx, {
        namespace: s.clinicId,
        key: null,
        id: userId,
      });
    }
    if (comoPaciente.length === max)
      return { procesados: max, terminado: false };

    const comoFisio = await ctx.db
      .query("patientMetricsSnapshot")
      .withIndex("by_fisioId_ventana_adherencia", (q) =>
        q.eq("fisioId", userId),
      )
      .take(max);
    for (const s of comoFisio) {
      if (!(await ctx.db.get(s._id))) continue;
      const owner = await propietarioVivo(ctx, s.clinicId, userId);
      if (owner) {
        await ctx.db.patch(s._id, { fisioId: owner });
        n++;
      } else {
        n += (
          await _deletePatientSnapshotsForClinic(ctx, s.pacienteId, s.clinicId)
        ).deletedSnapshots;
      }
    }
    return { procesados: n, terminado: comoFisio.length < max };
  },

  // Alertas: se borran las del paciente; si solo era revisor, se limpia.
  async alertas(ctx, d, max) {
    const userId = d.userId;
    const propias = await ctx.db
      .query("physioAlerts")
      .withIndex("by_pacienteId_estado", (q) => q.eq("pacienteId", userId))
      .take(max);
    const n = await borrar(ctx, propias);
    if (n === max) return { procesados: n, terminado: false };
    const revisadas = await ctx.db
      .query("physioAlerts")
      .withIndex("by_revisadaPor", (q) => q.eq("revisadaPor", userId))
      .take(max - n);
    for (const a of revisadas)
      await ctx.db.patch(a._id, { revisadaPor: undefined });
    return hecho(n + revisadas.length, n + revisadas.length, max);
  },

  // Planes (con sus planExercises por lotes):
  //   - como paciente: se borran (derecho de supresión);
  //   - como fisio de otro paciente (D4): pasan al propietario de la clínica
  //     si sigue viva; si no, se borran.
  async planes(ctx, d, max) {
    const userId = d.userId;
    let plan =
      (await ctx.db
        .query("plans")
        .withIndex("by_pacienteId", (q) => q.eq("pacienteId", userId))
        .first()) ?? null;
    if (!plan) {
      const comoFisio = await ctx.db
        .query("plans")
        .withIndex("by_fisioId", (q) => q.eq("fisioId", userId))
        .take(max);
      if (comoFisio.length === 0) return { procesados: 0, terminado: true };
      let n = 0;
      for (const p of comoFisio) {
        const owner = await propietarioVivo(ctx, p.clinicId, userId);
        if (!owner) {
          plan = p;
          break;
        }
        await ctx.db.patch(p._id, { fisioId: owner });
        n++;
      }
      // Lo reasignado ya cuenta en el lote; el plan a borrar, en el siguiente.
      if (!plan || n > 0) return { procesados: n, terminado: false };
    }
    const pes = await ctx.db
      .query("planExercises")
      .withIndex("by_planId", (q) => q.eq("planId", plan._id))
      .take(max);
    let n = await borrar(ctx, pes);
    if (pes.length < max) {
      await ctx.db.delete(plan._id);
      n++;
    }
    return { procesados: n, terminado: false };
  },

  // Rutinas de las que es autor (con sus routineExercises por lotes).
  async rutinas(ctx, d, max) {
    const routine = await ctx.db
      .query("routines")
      .withIndex("by_autorId", (q) => q.eq("autorId", d.userId))
      .first();
    if (!routine) return { procesados: 0, terminado: true };
    const rxs = await ctx.db
      .query("routineExercises")
      .withIndex("by_routineId", (q) => q.eq("routineId", routine._id))
      .take(max);
    let n = await borrar(ctx, rxs);
    if (rxs.length < max) {
      await ctx.db.delete(routine._id);
      n++;
    }
    return { procesados: n, terminado: false };
  },

  async asignaciones(ctx, d, max) {
    const userId = d.userId;
    const n = await borrar(
      ctx,
      await ctx.db
        .query("assignments")
        .withIndex("by_pacienteId_clinicId", (q) => q.eq("pacienteId", userId))
        .take(max),
    );
    if (n === max) return { procesados: n, terminado: false };
    const comoFisio = await ctx.db
      .query("assignments")
      .withIndex("by_fisioId_clinicId", (q) => q.eq("fisioId", userId))
      .take(max - n);
    const total = n + (await borrar(ctx, comoFisio));
    return hecho(total, total, max);
  },

  // Membresías. Sale del agregado de pacientes con plan de cada clínica y, si
  // ocupaba plaza facturable en una clínica viva, se reajusta Stripe.
  async membresias(ctx, d, max) {
    const ms = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId", (q) => q.eq("userId", d.userId))
      .take(max);
    for (const m of ms) {
      await ctx.db.delete(m._id);
      await patientsWithActivePlanByClinic.deleteIfExists(ctx, {
        namespace: m.clinicId,
        key: null,
        id: d.userId,
      });
      if (m.puesto !== "fisio" && m.puesto !== "admin") continue;
      if (!(await ctx.db.get(m.clinicId))) continue;
      await ctx.scheduler.runAfter(
        0,
        internal.billing.internal.syncQuantityFromMemberships,
        { clinicId: m.clinicId },
      );
    }
    return hecho(ms.length, ms.length, max);
  },

  // Documento `users`, al final, cuando ya no quedan referencias.
  async usuario(ctx, d) {
    if (await ctx.db.get(d.userId)) await ctx.db.delete(d.userId);
    return { procesados: 1, terminado: true };
  },
};

// ─── Orquestación ────────────────────────────────────────────────────────────

/** Programa lo que toca según la fase: otra fase o la acción Node final. */
export async function programarSiguiente(ctx: MutationCtx, d: Borrado) {
  if (d.fase === "externo") {
    await ctx.scheduler.runAfter(
      0,
      internal.migrations.deleteUserByEmail.finishAccountDeletion,
      { deletionId: d._id },
    );
  } else {
    await ctx.scheduler.runAfter(0, internal.users.deletionPhases.runPhase, {
      deletionId: d._id,
    });
  }
}

/**
 * Abre el borrado de un usuario (por id o email) y programa la primera fase.
 * Idempotente: si ya hay uno abierto, lo devuelve sin crear otro.
 */
export const startAccountDeletion = internalMutation({
  args: {
    userId: v.optional(v.id("users")),
    email: v.optional(v.string()),
    clinicasAPurgar: v.optional(v.array(v.id("clinics"))),
  },
  handler: async (ctx, args): Promise<Id<"accountDeletions">> => {
    if (!args.userId && !args.email) {
      throw new Error("MISSING_IDENTIFIER: se requiere userId o email");
    }
    const user = args.userId
      ? await ctx.db.get(args.userId)
      : await ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", args.email as string))
          .unique();
    if (!user) throw new Error(`USER_NOT_FOUND: ${args.userId ?? args.email}`);

    const abierto = await borradoAbierto(ctx, user._id);
    if (abierto) return abierto._id;

    const ahora = Date.now();
    const clinicasAPurgar = args.clinicasAPurgar ?? [];
    const id = await ctx.db.insert("accountDeletions", {
      userId: user._id,
      email: user.email,
      externalId: user.externalId,
      avatarKey: user.avatar ?? undefined,
      fase: clinicasAPurgar.length > 0 ? "clinicas" : "reasignarClinicas",
      clinicasAPurgar,
      iniciadoEn: ahora,
      ultimoAvanceEn: ahora,
      reanudaciones: 0,
    });
    await programarSiguiente(ctx, (await ctx.db.get(id))!);
    return id;
  },
});

/** Avanza el borrado como mucho `LOTE` documentos y se reprograma. */
export const runPhase = internalMutation({
  args: { deletionId: v.id("accountDeletions") },
  handler: async (ctx, { deletionId }) => {
    const d = await ctx.db.get(deletionId);
    if (!d || d.terminadoEn !== undefined || d.error !== undefined) return;
    let fase = d.fase as Fase;
    let restante = LOTE;
    while (fase !== "externo" && restante > 0) {
      const actual = (await ctx.db.get(deletionId))!;
      const paso = await PASOS[fase](ctx, actual, restante);
      restante -= Math.max(paso.procesados, 1);
      if (paso.terminado) fase = FASES[FASES.indexOf(fase) + 1];
    }
    await ctx.db.patch(deletionId, { fase, ultimoAvanceEn: Date.now() });
    await programarSiguiente(ctx, (await ctx.db.get(deletionId))!);
  },
});

/** Lectura para la acción Node final, que no tiene `ctx.db`. */
export const getDeletion = internalQuery({
  args: { deletionId: v.id("accountDeletions") },
  handler: async (ctx, { deletionId }) => ctx.db.get(deletionId),
});

/** La acción Node final ha limpiado Better-Auth y R2. */
export const markFinished = internalMutation({
  args: { deletionId: v.id("accountDeletions") },
  handler: async (ctx, { deletionId }) => {
    await ctx.db.patch(deletionId, { terminadoEn: Date.now() });
  },
});

/**
 * Cron horario: relanza los borrados sin avance desde hace más de 30 minutos.
 * Tras `MAX_REANUDACIONES` intentos, deja el error anotado y no insiste.
 */
export const resumeStalledDeletions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const abiertos = await ctx.db
      .query("accountDeletions")
      .withIndex("by_terminadoEn", (q) => q.eq("terminadoEn", undefined))
      .filter((q) => q.eq(q.field("error"), undefined))
      .take(100);
    const limite = Date.now() - ESTANCADO_MS;
    for (const d of abiertos) {
      if (d.ultimoAvanceEn > limite) continue;
      if (d.reanudaciones >= MAX_REANUDACIONES) {
        const error = `sin avance tras ${MAX_REANUDACIONES} reanudaciones en la fase "${d.fase}"`;
        console.error(
          `[deleteUser] borrado ${d._id} (user=${d.userId}): ${error}`,
        );
        await ctx.db.patch(d._id, { error });
        continue;
      }
      await ctx.db.patch(d._id, {
        reanudaciones: d.reanudaciones + 1,
        ultimoAvanceEn: Date.now(),
      });
      console.warn(
        `[deleteUser] reanudando borrado ${d._id} en la fase "${d.fase}" (${d.reanudaciones + 1}/${MAX_REANUDACIONES})`,
      );
      await programarSiguiente(ctx, d);
    }
  },
});
