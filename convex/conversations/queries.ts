import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { query } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";
import { getAuthenticatedUser } from "../_helpers/permissions";
import { batchGetMap } from "../_helpers/batchGet";
import {
  assertConversationParticipant,
  computeUnreadBadgeForUser,
  getMemberClinicIdSet,
} from "./helpers";

export const listMyConversations = query({
  args: {},
  handler: async (ctx) => {
    const me = await getAuthenticatedUser(ctx);

    const [asPaciente, asFisio, memberClinics] = await Promise.all([
      ctx.db
        .query("conversations")
        .withIndex("by_pacienteId_lastMessageAt", (q) =>
          q.eq("pacienteId", me._id),
        )
        .collect(),
      ctx.db
        .query("conversations")
        .withIndex("by_fisioId_lastMessageAt", (q) =>
          q.eq("fisioId", me._id),
        )
        .collect(),
      getMemberClinicIdSet(ctx, me._id),
    ]);

    const dedup = new Map<Id<"conversations">, (typeof asPaciente)[number]>();
    for (const c of [...asPaciente, ...asFisio]) {
      dedup.set(c._id, c);
    }
    // Sin membresía vigente no hay acceso (`listMessages`/`markAsRead` lo
    // exigen): una huérfana en la bandeja sería una fila imposible de abrir.
    const all = Array.from(dedup.values()).filter((c) =>
      memberClinics.has(c.clinicId),
    );

    all.sort((a, b) => {
      const aTime = a.lastMessageAt ?? 0;
      const bTime = b.lastMessageAt ?? 0;
      return bTime - aTime;
    });

    const otherIds = all.map((c) =>
      c.pacienteId === me._id ? c.fisioId : c.pacienteId,
    );
    const clinicIds = all.map((c) => c.clinicId);

    // `conversations.fisioId` se fija al crear el hilo y ningún flujo lo
    // reencamina: reasignar el responsable (`assignments.assign`/`bulkAssign`)
    // deja el hilo antiguo intacto y arriba de la bandeja (ordena por
    // `lastMessageAt`). Sin esta bandera el paciente no puede distinguir el
    // hilo vigente del anterior — y cuando el fisio migra a otra cuenta suya
    // ambos muestran el mismo nombre. Una lectura indexada por clínica
    // distinta en la que figuro como paciente; son pocas.
    const clinicasComoPaciente = Array.from(
      new Set(
        all.filter((c) => c.pacienteId === me._id).map((c) => c.clinicId),
      ),
    );

    const [usersMap, clinicsMap, responsablePorClinica] = await Promise.all([
      batchGetMap<"users">(ctx, otherIds),
      batchGetMap<"clinics">(ctx, clinicIds),
      (async () => {
        const map = new Map<Id<"clinics">, Id<"users"> | null>();
        await Promise.all(
          clinicasComoPaciente.map(async (clinicId) => {
            const assignment = await ctx.db
              .query("assignments")
              .withIndex("by_pacienteId_clinicId", (q) =>
                q.eq("pacienteId", me._id).eq("clinicId", clinicId),
              )
              .unique();
            map.set(clinicId, assignment?.fisioId ?? null);
          }),
        );
        return map;
      })(),
    ]);

    return all.map((c) => {
      const iAmPaciente = c.pacienteId === me._id;
      const otherId = iAmPaciente ? c.fisioId : c.pacienteId;
      const other = usersMap.get(otherId);
      const clinic = clinicsMap.get(c.clinicId);
      const myUnreadCount = iAmPaciente
        ? c.pacienteUnreadCount
        : c.fisioUnreadCount;

      return {
        _id: c._id,
        _creationTime: c._creationTime,
        clinicId: c.clinicId,
        clinicName: clinic?.nombreComercial ?? clinic?.nombre ?? null,
        otherUserId: otherId,
        otherFirstName: other?.firstName ?? "",
        otherLastName: other?.lastName ?? "",
        otherAvatar: other?.avatar ?? null,
        lastMessageText: c.lastMessageText ?? null,
        lastMessageAt: c.lastMessageAt ?? null,
        lastMessageSenderId: c.lastMessageSenderId ?? null,
        myUnreadCount,
        iAmFisio: !iAmPaciente,
        // Solo significativo cuando soy el paciente (`iAmFisio === false`);
        // `null` = no aplica. `false` incluye el caso de no tener responsable.
        otherIsMyResponsable: iAmPaciente
          ? responsablePorClinica.get(c.clinicId) === c.fisioId
          : null,
        patientStats: null as null | {
          adherence: number;
          lastPainScale: number;
          activePlan: string;
          age: number;
        },
      };
    });
  },
});

function toClientMessage(m: Doc<"messages">) {
  return {
    _id: m._id,
    _creationTime: m._creationTime,
    conversationId: m.conversationId,
    senderId: m.senderId,
    text: m.text,
    readAt: m.readAt ?? null,
  };
}

/** Tope de `listMessages`: el hilo completo solo lo piden las apps publicadas. */
const LEGACY_MESSAGES_LIMIT = 200;

/**
 * Hilo de mensajes en orden cronológico. Se conserva para las apps nativas ya
 * publicadas (misma firma y respuesta), pero acotada a los últimos
 * `LEGACY_MESSAGES_LIMIT` mensajes. El cliente actual usa
 * `listMessagesPaginated`.
 */
export const listMessages = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const me = await getAuthenticatedUser(ctx);
    await assertConversationParticipant(ctx, me._id, args.conversationId);

    const recientes = await ctx.db
      .query("messages")
      .withIndex("by_conversationId", (q) =>
        q.eq("conversationId", args.conversationId),
      )
      .order("desc")
      .take(LEGACY_MESSAGES_LIMIT);

    return recientes.reverse().map(toClientMessage);
  },
});

/**
 * Hilo de mensajes paginado, del más reciente al más antiguo. El cliente
 * invierte cada página para pintarla en orden cronológico y pide la siguiente
 * («cargar anteriores») al llegar arriba.
 */
export const listMessagesPaginated = query({
  args: {
    conversationId: v.id("conversations"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const me = await getAuthenticatedUser(ctx);
    await assertConversationParticipant(ctx, me._id, args.conversationId);

    const result = await ctx.db
      .query("messages")
      .withIndex("by_conversationId", (q) =>
        q.eq("conversationId", args.conversationId),
      )
      .order("desc")
      .paginate(args.paginationOpts);

    return { ...result, page: result.page.map(toClientMessage) };
  },
});

/**
 * Total de mensajes no leídos del usuario autenticado (suma cross-clínica,
 * como paciente y como fisio). Query ligera y reactiva: el cliente la espeja
 * al badge del icono de la app (`BadgeSyncService`). Coincide con el valor que
 * la push de chat manda como `badge` iOS.
 */
export const getMyUnreadTotal = query({
  args: {},
  handler: async (ctx) => {
    const me = await getAuthenticatedUser(ctx);
    return await computeUnreadBadgeForUser(ctx, me._id);
  },
});
