import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  LIMITE_FISIOS_AUTOSERVICIO,
  defaultPaymentMethodDe,
  esCobroDuranteTrial,
} from "./_helpers";
import {
  shouldSkipEvent,
  esReclamoVigente,
  isForeignSubscriptionEvent,
  isOutOfOrderEvent,
  marcaEventoAplicado,
  shouldGrantGraceOnPastDue,
} from "./_webhookHelpers";

const estadoLocal = v.union(
  v.literal("trialing"),
  v.literal("active"),
  v.literal("past_due"),
  v.literal("canceled"),
  v.literal("incomplete"),
  v.literal("unpaid"),
  v.literal("none"),
  v.literal("enterprise_pending"),
);

/**
 * Inserta o actualiza el registro `clinicBilling` de la clínica indicada.
 * Se invoca desde webhooks Stripe (sesión 3) y desde acciones internas
 * (sesión 2). `actualizadoEn` se sella siempre con `Date.now()`.
 */
export const upsertClinicBilling = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    estadoLocal: v.optional(estadoLocal),
    stripeCustomerId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    trialEnd: v.optional(v.number()),
    currentPeriodEnd: v.optional(v.number()),
    cancelAtPeriodEnd: v.optional(v.boolean()),
    graceUntil: v.optional(v.number()),
    cantidadFisios: v.optional(v.number()),
    variante: v.optional(v.union(v.literal("base"), v.literal("ilimitada"))),
    requiereContactoVentas: v.optional(v.boolean()),
    // Borra `graceUntil` (p. ej. al volver a trial desde `past_due`): con
    // `graceUntil: undefined` no basta porque el patch omite los undefined.
    limpiarGraceUntil: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { clinicId, limpiarGraceUntil, ...rest } = args;

    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();

    const patch = {
      ...rest,
      ...(limpiarGraceUntil ? { graceUntil: undefined } : {}),
      actualizadoEn: Date.now(),
    };

    if (existing) {
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }

    return await ctx.db.insert("clinicBilling", {
      clinicId,
      estadoLocal: rest.estadoLocal ?? "none",
      ...rest,
      actualizadoEn: Date.now(),
    });
  },
});

/**
 * Sincroniza la quantity de Stripe con el número real de fisios+admin de la
 * clínica. Llamada desde `clinicMemberships.add/remove` y `accessCodes.consume`
 * mediante `ctx.scheduler.runAfter(0, ...)`.
 *
 * - Si la clínica tiene un contrato a medida (`limiteFisios` presente), NO
 *   toca Stripe: ahí la `quantity` son las plazas que ventas pactó en el
 *   Dashboard y reescribirlas con el uso real borraría el contrato.
 * - Si n > LIMITE_FISIOS_AUTOSERVICIO marca `requiereContactoVentas = true` y
 *   no toca Stripe (la mutation que dispara debería haber bloqueado antes con
 *   `REQUIERE_CONTACTO_VENTAS`).
 * - Si la clínica todavía no tiene `stripeSubscriptionId` (la action de trial
 *   aún no terminó), no hace nada: la subscription se creará con la quantity
 *   correcta.
 * - Si la quantity local ya coincide con el cacheado, no encola action.
 */
export const syncQuantityFromMemberships = internalMutation({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, { clinicId }) => {
    const existente = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();

    // Contrato a medida: Stripe manda sobre la quantity. Tampoco marcamos
    // `requiereContactoVentas`: esta clínica YA pasó por ventas.
    if (existente?.limiteFisios !== undefined) return;

    const memberships = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect();
    const n = memberships.filter(
      (m) => m.puesto === "fisio" || m.puesto === "admin",
    ).length;

    if (n > LIMITE_FISIOS_AUTOSERVICIO) {
      if (existente) {
        await ctx.db.patch(existente._id, {
          requiereContactoVentas: true,
          actualizadoEn: Date.now(),
        });
      } else {
        await ctx.db.insert("clinicBilling", {
          clinicId,
          // B-9: enterprise_pending (no bloqueante) en vez de `none`.
          estadoLocal: "enterprise_pending",
          requiereContactoVentas: true,
          actualizadoEn: Date.now(),
        });
      }
      return;
    }

    // B-5: si la clínica bajó de >9 a ≤9 fisios, limpiar el flag de
    // "contactar ventas" que pudo quedar puesto antes (solo se ponía a true).
    if (existente?.requiereContactoVentas === true) {
      await ctx.db.patch(existente._id, {
        requiereContactoVentas: false,
        actualizadoEn: Date.now(),
      });
    }

    if (!existente?.stripeSubscriptionId) return;
    if (existente.cantidadFisios === n) return;

    await ctx.scheduler.runAfter(
      0,
      internal.billing.actions.updateStripeQuantity,
      { clinicId, quantity: n },
    );
  },
});

/**
 * M-1: reconciliación diaria de trials. Recupera las clínicas que se quedaron
 * SIN fila `clinicBilling` — típicamente porque `startTrialForClinic` (encolado
 * con `runAfter(0)`, at-most-once) falló al crearse la clínica (p.ej. Stripe
 * caído) y nada lo reintentaba: la clínica operaba gratis indefinidamente por la
 * permisividad de `billing === null`. Reencola el arranque del trial;
 * `startTrialForClinic` es idempotente (aborta si ya hay subId). Se saltan las
 * clínicas enterprise (>9 fisios), que se gestionan por ventas. Las clínicas
 * con contrato a medida quedan excluidas por construcción: tienen fila
 * `clinicBilling` (es donde vive `limiteFisios`), así que nunca entran aquí.
 */
export const reconcileMissingTrials = internalMutation({
  args: {},
  handler: async (ctx) => {
    const billings = await ctx.db.query("clinicBilling").collect();
    const conBilling = new Set(billings.map((b) => String(b.clinicId)));

    const memberships = await ctx.db.query("clinicMemberships").collect();
    const facturablesPorClinica = new Map<string, number>();
    for (const m of memberships) {
      if (m.puesto === "fisio" || m.puesto === "admin") {
        const k = String(m.clinicId);
        facturablesPorClinica.set(k, (facturablesPorClinica.get(k) ?? 0) + 1);
      }
    }

    const clinics = await ctx.db.query("clinics").collect();
    let reencolados = 0;
    for (const clinic of clinics) {
      if (conBilling.has(String(clinic._id))) continue;
      const nFisios = facturablesPorClinica.get(String(clinic._id)) ?? 0;
      if (nFisios > LIMITE_FISIOS_AUTOSERVICIO) continue; // enterprise → ventas
      await ctx.scheduler.runAfter(
        0,
        internal.billing.actions.startTrialForClinic,
        { clinicId: clinic._id },
      );
      reencolados++;
    }
    if (reencolados > 0) {
      console.log(
        `[billing] reconcileMissingTrials: reencolado trial para ${reencolados} clínica(s) sin billing`,
      );
    }
    return { reencolados };
  },
});

/**
 * Nombre con el que se identifica a un usuario en Stripe (`customer.name`).
 * Único formateo compartido entre la creación del customer y la
 * sincronización al cambiar de owner, para que ambos comparen lo mismo.
 */
export function nombreCompleto(user: {
  firstName: string;
  lastName: string;
}): string {
  return `${user.firstName} ${user.lastName}`.trim();
}

/**
 * Devuelve la información que las actions de Stripe necesitan para crear
 * customer/subscription o leer estado actual: clínica, owner (email/name)
 * y el `clinicBilling` cacheado si existe.
 *
 * **Owner determinista**: lee `clinic.ownerUserId` (Bloque J). El campo
 * es no-opcional en schema, así que siempre hay exactamente un owner; los
 * emails de billing y el customer Stripe siempre se atribuyen al mismo
 * destinatario sin depender del orden interno de Convex.
 */
export const getBillingContext = internalQuery({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, { clinicId }) => {
    const clinic = await ctx.db.get(clinicId);
    if (!clinic) throw new Error("Clínica no encontrada");

    const memberships = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect();

    const cantidadFisios = memberships.filter(
      (m) => m.puesto === "fisio" || m.puesto === "admin",
    ).length;
    const cantidadPacientes = memberships.filter(
      (m) => m.puesto === "paciente",
    ).length;

    let owner: { email: string; name: string } | null = null;
    const ownerUser = await ctx.db.get(clinic.ownerUserId);
    if (ownerUser) {
      owner = { email: ownerUser.email, name: nombreCompleto(ownerUser) };
    }

    const billing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();

    return {
      clinic: {
        _id: clinic._id,
        nombre: clinic.nombre,
        email: clinic.email,
      },
      owner,
      cantidadFisios,
      cantidadPacientes,
      billing: billing
        ? {
            stripeCustomerId: billing.stripeCustomerId,
            stripeSubscriptionId: billing.stripeSubscriptionId,
            estadoLocal: billing.estadoLocal,
            trialEnd: billing.trialEnd,
            currentPeriodEnd: billing.currentPeriodEnd,
            variante: billing.variante,
            limiteFisios: billing.limiteFisios,
            regimenFiscal: billing.regimenFiscal,
            codigoPostalFiscal: billing.codigoPostalFiscal,
          }
        : null,
    };
  },
});

/**
 * Espeja en `clinicBilling` el régimen fiscal que se acaba de aplicar en
 * Stripe (`billing.actions.syncRegimenFiscal` y el finalize del Checkout).
 * Deliberadamente estrecha, como `setLimiteFisios`: no toca estado ni
 * dispara nada. Idempotente: si nada cambia, no escribe.
 */
export const setRegimenFiscal = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    regimenFiscal: v.union(
      v.literal("igic"),
      v.literal("inversion"),
      v.literal("desconocido"),
    ),
    paisFiscal: v.optional(v.string()),
    codigoPostalFiscal: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { clinicId, regimenFiscal, paisFiscal, codigoPostalFiscal },
  ) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    if (!existing) return { cambiado: false };

    if (
      existing.regimenFiscal === regimenFiscal &&
      existing.paisFiscal === paisFiscal &&
      existing.codigoPostalFiscal === codigoPostalFiscal
    ) {
      return { cambiado: false };
    }

    const now = Date.now();
    await ctx.db.patch(existing._id, {
      regimenFiscal,
      paisFiscal,
      codigoPostalFiscal,
      regimenFiscalActualizadoEn: now,
      actualizadoEn: now,
    });
    return { cambiado: true };
  },
});

/**
 * Contexto para alinear el customer de Stripe con el propietario actual de la
 * clínica tras una transferencia (`billing.actions.syncCustomerOwner` y el
 * backfill). Devuelve el owner vigente y el nombre del owner saliente, que
 * `buildCustomerOwnerPatch` usa para decidir si `customer.name` sigue siendo
 * el de la persona o alguien lo cambió por una razón social.
 *
 * `ownerAnteriorNombre` lo pasan las mutaciones que aún tienen a mano al
 * usuario saliente (imprescindible cuando ese usuario se está borrando y no
 * queda audit). Sin arg, se deduce del `fromUserId` de la última fila de
 * `clinicOwnershipAudit`; si no hay audit o ese usuario ya no existe, queda
 * `undefined` y el name no se toca.
 */
export const getCustomerOwnerSyncContext = internalQuery({
  args: {
    clinicId: v.id("clinics"),
    ownerAnteriorNombre: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { clinicId, ownerAnteriorNombre },
  ): Promise<{
    stripeCustomerId: string | null;
    owner: { email: string; name: string } | null;
    ownerAnteriorNombre: string | undefined;
  }> => {
    const clinic = await ctx.db.get(clinicId);
    if (!clinic) {
      return { stripeCustomerId: null, owner: null, ownerAnteriorNombre };
    }

    const billing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();

    const ownerUser = await ctx.db.get(clinic.ownerUserId);
    const owner = ownerUser
      ? { email: ownerUser.email, name: nombreCompleto(ownerUser) }
      : null;

    let anterior = ownerAnteriorNombre;
    if (anterior === undefined) {
      const ultimoAudit = await ctx.db
        .query("clinicOwnershipAudit")
        .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
        .order("desc")
        .first();
      if (ultimoAudit?.fromUserId) {
        const anteriorUser = await ctx.db.get(ultimoAudit.fromUserId);
        if (anteriorUser) anterior = nombreCompleto(anteriorUser);
      }
    }

    return {
      stripeCustomerId: billing?.stripeCustomerId ?? null,
      owner,
      ownerAnteriorNombre: anterior,
    };
  },
});

/**
 * Datos para los emails de transferencia de propiedad. `anterior` es `null`
 * cuando no se conoce o ya no existe (transferencia forzada por soporte,
 * borrado de cuenta). `teniaTarjeta` = el saliente aportó alguna tarjeta a
 * esta clínica (viva o no); `hayTarjetaActiva` = hoy hay un default vivo.
 */
export const getOwnershipTransferEmailContext = internalQuery({
  args: {
    clinicId: v.id("clinics"),
    fromUserId: v.optional(v.id("users")),
    toUserId: v.id("users"),
  },
  handler: async (
    ctx,
    { clinicId, fromUserId, toUserId },
  ): Promise<{
    clinicaNombre: string;
    nuevo: { email: string; nombre: string } | null;
    anterior: { email: string; nombre: string } | null;
    hayTarjetaActiva: boolean;
    teniaTarjeta: boolean;
    proximoCobro?: number;
  }> => {
    const clinic = await ctx.db.get(clinicId);
    if (!clinic) throw new Error("Clínica no encontrada");
    const nuevoUser = await ctx.db.get(toUserId);
    const anteriorUser = fromUserId ? await ctx.db.get(fromUserId) : null;
    const billing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();

    const filas = await ctx.db
      .query("clinicPaymentMethods")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect();
    const activo = billing ? defaultPaymentMethodDe(billing) : null;
    const hayTarjetaActiva =
      activo !== null &&
      filas.some(
        (f) => f.stripePaymentMethodId === activo && f.detachedAt === undefined,
      );
    const teniaTarjeta =
      fromUserId !== undefined &&
      filas.some((f) => f.aportadaPorUserId === fromUserId);

    return {
      clinicaNombre: clinic.nombre,
      nuevo: nuevoUser
        ? { email: nuevoUser.email, nombre: nombreCompleto(nuevoUser) }
        : null,
      anterior: anteriorUser
        ? { email: anteriorUser.email, nombre: nombreCompleto(anteriorUser) }
        : null,
      hayTarjetaActiva,
      teniaTarjeta,
      proximoCobro: billing?.currentPeriodEnd ?? billing?.trialEnd,
    };
  },
});

/**
 * Mapea el `status` de Stripe (string) al `estadoLocal` que persistimos en
 * `clinicBilling`. Cualquier status no contemplado se cae a `"none"`.
 */
function mapStripeStatusToEstadoLocal(
  status: string,
):
  | "trialing"
  | "active"
  | "past_due"
  | "canceled"
  | "incomplete"
  | "unpaid"
  | "none" {
  switch (status) {
    case "trialing":
    case "active":
    case "past_due":
    case "canceled":
    case "incomplete":
    case "unpaid":
      return status;
    case "incomplete_expired":
      return "canceled";
    default:
      return "none";
  }
}

/**
 * Aplica los cambios de una `customer.subscription.created`/`updated` al
 * `clinicBilling`. Recibe los campos extraídos del evento ya tipados.
 *
 * **Ordering por timestamp**: si la fila `clinicBilling` existente ya fue
 * actualizada con un evento más reciente (`lastStripeEventMs >= eventCreatedMs`),
 * el evento se descarta como "stale". Esto cubre el caso de webhooks que
 * llegan fuera de orden (Stripe no garantiza ordering estricto).
 */
export const applySubscriptionEvent = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    status: v.string(),
    trialEnd: v.optional(v.number()),
    currentPeriodEnd: v.optional(v.number()),
    cancelAtPeriodEnd: v.optional(v.boolean()),
    quantity: v.optional(v.number()),
    /**
     * Variante derivada del price del subscription item. `undefined` cuando el
     * price no es ninguno de los dos conocidos (price antiguo durante la
     * migración) — en ese caso NO se toca el valor persistido.
     */
    variante: v.optional(v.union(v.literal("base"), v.literal("ilimitada"))),
    /** Timestamp del evento Stripe (`event.created * 1000`). */
    eventCreatedMs: v.optional(v.number()),
    /** Rango del tipo de evento para desempatar el mismo segundo (`rangoEvento`). */
    eventRank: v.optional(v.number()),
    /** Id de la subscription del evento (`event.data.object.id`). */
    stripeSubscriptionId: v.optional(v.string()),
    /**
     * Techo de plazas de un contrato a medida, derivado de la `quantity` de
     * Stripe cuando el price no es de autoservicio. Convenio de tres estados:
     * `number` = fijar, `null` = limpiar (volvió a un price estándar),
     * `undefined` = no tocar el valor persistido.
     */
    limiteFisios: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", args.clinicId))
      .unique();

    // H-1: descartar eventos de una subscription que ya no es la vigente
    // (p.ej. la S1 zombi cancelada por dunning tras reactivar con una S2).
    if (
      existing &&
      isForeignSubscriptionEvent(
        existing.stripeSubscriptionId,
        args.stripeSubscriptionId,
      )
    ) {
      console.log(
        `[billing] applySubscriptionEvent de sub ajena (clinic=${args.clinicId}, evento=${args.stripeSubscriptionId}, local=${existing.stripeSubscriptionId}) — ignorado`,
      );
      return existing._id;
    }

    // Ordering: si el evento es más antiguo que el último aplicado, ignorar.
    if (
      existing &&
      isOutOfOrderEvent(
        existing.lastStripeEventMs,
        args.eventCreatedMs,
        existing.lastStripeEventRank,
        args.eventRank,
      )
    ) {
      console.log(
        `[billing] applySubscriptionEvent stale (clinic=${args.clinicId}, eventMs=${args.eventCreatedMs}, lastMs=${existing.lastStripeEventMs}) — ignorado`,
      );
      return existing._id;
    }

    const patch: Record<string, unknown> = {
      estadoLocal: mapStripeStatusToEstadoLocal(args.status),
      cancelAtPeriodEnd: args.cancelAtPeriodEnd ?? false,
      actualizadoEn: Date.now(),
    };
    if (args.trialEnd !== undefined) patch["trialEnd"] = args.trialEnd;
    if (args.currentPeriodEnd !== undefined) {
      patch["currentPeriodEnd"] = args.currentPeriodEnd;
    }
    if (args.quantity !== undefined) patch["cantidadFisios"] = args.quantity;
    if (args.variante !== undefined) patch["variante"] = args.variante;
    if (args.limiteFisios !== undefined) {
      // `null` → `undefined` en el patch borra el campo en Convex.
      patch["limiteFisios"] = args.limiteFisios ?? undefined;
    }
    // Adopción de una subscription creada FUERA de la app: cuando ventas monta
    // a mano el contrato de una clínica que nunca contrató (p.ej. las que la
    // migración dejó en `enterprise_pending`), no hay `stripeSubscriptionId`
    // local. Sin anclarlo aquí, la clínica quedaría invisible para la
    // reconciliación diaria y para el self-heal de la quantity. Solo se rellena
    // el hueco: si ya hay uno, manda `isForeignSubscriptionEvent`.
    if (
      existing?.stripeSubscriptionId === undefined &&
      args.stripeSubscriptionId !== undefined
    ) {
      patch["stripeSubscriptionId"] = args.stripeSubscriptionId;
    }
    Object.assign(
      patch,
      marcaEventoAplicado(args.eventCreatedMs, args.eventRank),
    );

    // Si la subscription vuelve a active/trialing tras un past_due, limpiar
    // el periodo de gracia que pudimos haber calculado nosotros.
    const nuevoEstado = patch["estadoLocal"];
    if (nuevoEstado === "active" || nuevoEstado === "trialing") {
      patch["graceUntil"] = undefined;
    }

    // Transición a past_due sin gracia previa: concederla también desde aquí
    // (carrera C-1×H-5). El `invoice.payment_failed` que normalmente la fija
    // puede descartarse por el ordering guard si Stripe entrega antes el
    // `subscription.updated(past_due)` con `created` mayor; sin este bloque la
    // clínica quedaría past_due sin `graceUntil` = bloqueo inmediato sin email.
    // Si `markPastDueWithGrace` ya corrió, `graceUntil` existe y no se toca.
    if (
      nuevoEstado === "past_due" &&
      shouldGrantGraceOnPastDue(existing?.estadoLocal, existing?.graceUntil)
    ) {
      const days = Number(process.env["STRIPE_GRACE_PERIOD_DAYS"] ?? 7);
      patch["graceUntil"] = Date.now() + days * 24 * 60 * 60 * 1000;
      await ctx.scheduler.runAfter(
        0,
        internal.billing.actions.notifyPaymentFailed,
        { clinicId: args.clinicId },
      );
    }

    if (existing) {
      await ctx.db.patch(existing._id, patch);
      return existing._id;
    }

    return await ctx.db.insert("clinicBilling", {
      clinicId: args.clinicId,
      estadoLocal: mapStripeStatusToEstadoLocal(args.status),
      trialEnd: args.trialEnd,
      currentPeriodEnd: args.currentPeriodEnd,
      cancelAtPeriodEnd: args.cancelAtPeriodEnd ?? false,
      cantidadFisios: args.quantity,
      variante: args.variante,
      limiteFisios: args.limiteFisios ?? undefined,
      stripeSubscriptionId: args.stripeSubscriptionId,
      ...marcaEventoAplicado(args.eventCreatedMs, args.eventRank),
      actualizadoEn: Date.now(),
    });
  },
});

/**
 * Filas `clinicBilling` con subscription viva en Stripe. Insumo de
 * `reconcileLimitesAMedida`: la reconciliación necesita saber a qué
 * suscripciones preguntar.
 */
export const listBillingConSubscription = internalQuery({
  args: {},
  handler: async (ctx) => {
    const billings = await ctx.db.query("clinicBilling").collect();
    return billings
      .filter((b) => b.stripeSubscriptionId !== undefined)
      .map((b) => ({
        clinicId: b.clinicId,
        stripeSubscriptionId: b.stripeSubscriptionId as string,
        stripeCustomerId: b.stripeCustomerId,
        limiteFisios: b.limiteFisios,
        variante: b.variante,
      }));
  },
});

/**
 * Filas `clinicBilling` con customer de Stripe, junto al nombre de su clínica.
 * Insumo de `backfillCustomerDescriptions`: es lo único que hace falta para
 * rellenar el `description` de los customers ya creados.
 */
export const listBillingConCustomer = internalQuery({
  args: {},
  handler: async (ctx) => {
    const billings = await ctx.db.query("clinicBilling").collect();
    const filas: {
      clinicId: Id<"clinics">;
      stripeCustomerId: string;
      stripeSubscriptionId: string | undefined;
      nombre: string;
    }[] = [];
    for (const b of billings) {
      if (!b.stripeCustomerId) continue;
      const clinic = await ctx.db.get(b.clinicId);
      if (!clinic) continue;
      filas.push({
        clinicId: b.clinicId,
        stripeCustomerId: b.stripeCustomerId,
        stripeSubscriptionId: b.stripeSubscriptionId,
        nombre: clinic.nombre,
      });
    }
    return filas;
  },
});

/**
 * Fija o limpia el techo de plazas de un contrato a medida. Deliberadamente
 * más estrecha que `applySubscriptionEvent`: la reconciliación solo debe
 * tocar este campo, sin recalcular estado ni disparar gracia/emails.
 *
 * `null` limpia el campo (la clínica volvió a un price de autoservicio).
 * Idempotente: si el valor ya coincide, no escribe.
 */
export const setLimiteFisios = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    limiteFisios: v.union(v.number(), v.null()),
  },
  handler: async (ctx, { clinicId, limiteFisios }) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    if (!existing) return { cambiado: false };

    const nuevo = limiteFisios ?? undefined;
    if (existing.limiteFisios === nuevo) return { cambiado: false };

    await ctx.db.patch(existing._id, {
      limiteFisios: nuevo,
      actualizadoEn: Date.now(),
    });
    return { cambiado: true };
  },
});

/**
 * Registra un evento Stripe procesado en `stripeWebhookEvents` para
 * garantizar idempotencia del `onEvent` handler. Devuelve `{ skip: true }`
 * si el `eventId` ya estaba registrado: el caller debe abortar el
 * procesamiento sin re-aplicar efectos colaterales.
 *
 * El componente `@convex-dev/stripe` ya hace upserts idempotentes en sus
 * tablas internas, pero NO protege nuestro código en `onEvent` (emails,
 * mutaciones a clinicBilling, scheduled actions). Esta tabla cubre ese
 * gap.
 */
/**
 * Marca el envío del email de bienvenida tras el primer checkout exitoso.
 * Idempotencia para que reactivaciones (cancel → reactivar) no disparen
 * un segundo welcome.
 */
export const markWelcomeEmailSent = internalMutation({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, { clinicId }) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    if (!existing) return;
    if (existing.welcomeEmailSentAt) return;
    await ctx.db.patch(existing._id, {
      welcomeEmailSentAt: Date.now(),
      actualizadoEn: Date.now(),
    });
  },
});

/**
 * Reasigna el `stripeSubscriptionId` local de una clínica. Usado tras un
 * Checkout en `mode: 'subscription'` (caso reactivar tras `canceled`) para
 * apuntar a la nueva subscription creada por Stripe, y por el self-heal de
 * `cancelSubscription`/`reactivateSubscription` cuando detecta que la sub
 * local está obsoleta. Idempotente: si el valor coincide, no escribe.
 */
export const upsertStripeSubscriptionId = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    stripeSubscriptionId: v.string(),
  },
  handler: async (ctx, { clinicId, stripeSubscriptionId }) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    if (!existing) return;
    if (existing.stripeSubscriptionId === stripeSubscriptionId) return;
    await ctx.db.patch(existing._id, {
      stripeSubscriptionId,
      actualizadoEn: Date.now(),
    });
  },
});

/**
 * Borra el `stripeSubscriptionId` local de una clínica. Se usa cuando la sub
 * apuntada está muerta (`canceled`/`incomplete_expired`) y no existe ninguna
 * viva en el customer: hay que crear una sub nueva, pero `startTrialForClinic`
 * corta por idempotencia si el campo sigue presente. Limpiarlo desbloquea esa
 * recreación. Idempotente: si ya estaba vacío, no escribe.
 */
export const clearStripeSubscriptionId = internalMutation({
  args: {
    clinicId: v.id("clinics"),
  },
  handler: async (ctx, { clinicId }) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    if (!existing) return;
    if (existing.stripeSubscriptionId === undefined) return;
    await ctx.db.patch(existing._id, {
      stripeSubscriptionId: undefined,
      actualizadoEn: Date.now(),
    });
  },
});

/**
 * Reclama un evento de webhook para procesarlo. Devuelve `skip: true` SOLO si
 * ya existe un registro con `processedAt` sellado (un intento anterior terminó
 * con éxito). Si el registro existe pero quedó a medias (`processedAt`
 * indefinido, p.ej. porque el intento previo lanzó), devolvemos `skip: false`
 * para que el retry de Stripe reprocese el evento en lugar de descartarlo.
 *
 * El sellado ocurre en `markWebhookEventProcessed`, tras ejecutar los efectos
 * colaterales con éxito (ver `convex/http.ts`). Este patrón de dos fases evita
 * la pérdida permanente de eventos ante fallos transitorios.
 */
export const claimWebhookEvent = internalMutation({
  args: {
    eventId: v.string(),
    eventType: v.string(),
    createdMs: v.number(),
    clinicId: v.optional(v.id("clinics")),
  },
  handler: async (ctx, args): Promise<{ skip: boolean; enCurso?: boolean }> => {
    const existing = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", args.eventId))
      .unique();

    if (shouldSkipEvent(existing)) {
      return { skip: true };
    }

    const now = Date.now();
    // Otra entrega del mismo evento lo está procesando ahora mismo: no se
    // procesa dos veces. El caller responde error para que Stripe reintente
    // más tarde (si la primera falla, el reintento lo procesará).
    if (existing && esReclamoVigente(existing.claimedAt, now)) {
      return { skip: false, enCurso: true };
    }

    // Sin registro → se crea sin sellar. Con registro a medias (intento previo
    // que lanzó, o reclamo caducado) → se vuelve a reclamar y se reprocesa.
    if (!existing) {
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: args.eventId,
        eventType: args.eventType,
        createdMs: args.createdMs,
        clinicId: args.clinicId,
        claimedAt: now,
      });
    } else {
      await ctx.db.patch(existing._id, { claimedAt: now });
    }

    return { skip: false };
  },
});

/**
 * Libera el reclamo de un evento cuyo procesamiento lanzó, para que el
 * reintento de Stripe no tenga que esperar a que caduque.
 */
export const releaseWebhookEvent = internalMutation({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const existing = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
      .unique();
    if (existing && existing.processedAt === undefined) {
      await ctx.db.patch(existing._id, { claimedAt: undefined });
    }
  },
});

/**
 * Valida el `metadata.orgId` que llega en un evento de Stripe. Devuelve el id
 * normalizado si apunta a una clínica existente y `null` en cualquier otro
 * caso (texto arbitrario, id de otra tabla, clínica borrada), para que el
 * webhook lo registre y responda 200 en vez de lanzar en bucle.
 */
export const normalizeClinicId = internalQuery({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }): Promise<Id<"clinics"> | null> => {
    const clinicId = ctx.db.normalizeId("clinics", orgId);
    if (!clinicId) return null;
    const clinic = await ctx.db.get(clinicId);
    return clinic ? clinicId : null;
  },
});

/** Antigüedad a partir de la cual se purgan los registros de eventos. */
const RETENCION_WEBHOOK_EVENTS_MS = 90 * 24 * 60 * 60 * 1000;
const LOTE_PURGA_WEBHOOK_EVENTS = 200;

/**
 * Purga por lotes los `stripeWebhookEvents` de más de 90 días (cron semanal).
 * Stripe solo reintenta durante 3 días: pasado ese plazo el registro ya no
 * deduplica nada. Recorre por `_creationTime` ascendente y se reprograma
 * mientras llene el lote.
 */
export const purgeOldWebhookEvents = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ borrados: number }> => {
    const limite = Date.now() - RETENCION_WEBHOOK_EVENTS_MS;
    const lote = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", limite))
      .take(LOTE_PURGA_WEBHOOK_EVENTS);
    for (const fila of lote) {
      await ctx.db.delete(fila._id);
    }
    if (lote.length === LOTE_PURGA_WEBHOOK_EVENTS) {
      await ctx.scheduler.runAfter(
        0,
        internal.billing.internal.purgeOldWebhookEvents,
        {},
      );
    }
    return { borrados: lote.length };
  },
});

/**
 * Sella un evento de webhook como procesado con éxito. Idempotente: solo
 * escribe si el registro existe y aún no estaba sellado.
 */
export const markWebhookEventProcessed = internalMutation({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const existing = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
      .unique();
    if (existing && existing.processedAt === undefined) {
      await ctx.db.patch(existing._id, { processedAt: Date.now() });
    }
  },
});

/**
 * Marca la suscripción como cancelada definitivamente (evento
 * `customer.subscription.deleted`). Descarta el evento si proviene de una
 * subscription que ya no es la vigente (H-1) o si llega fuera de orden (H-5),
 * para que la cancelación de una S1 zombi no bloquee una S2 activa.
 */
export const markCanceled = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    eventCreatedMs: v.optional(v.number()),
    eventRank: v.optional(v.number()),
    stripeSubscriptionId: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { clinicId, eventCreatedMs, eventRank, stripeSubscriptionId },
  ) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    if (!existing) return { applied: false };
    if (
      isForeignSubscriptionEvent(
        existing.stripeSubscriptionId,
        stripeSubscriptionId,
      )
    ) {
      console.log(
        `[billing] markCanceled de sub ajena (clinic=${clinicId}, evento=${stripeSubscriptionId}, local=${existing.stripeSubscriptionId}) — ignorado`,
      );
      return { applied: false };
    }
    if (
      isOutOfOrderEvent(
        existing.lastStripeEventMs,
        eventCreatedMs,
        existing.lastStripeEventRank,
        eventRank,
      )
    ) {
      return { applied: false };
    }
    await ctx.db.patch(existing._id, {
      estadoLocal: "canceled",
      actualizadoEn: Date.now(),
      ...marcaEventoAplicado(eventCreatedMs, eventRank),
    });
    return { applied: true };
  },
});

/**
 * Marca la suscripción como `past_due` y fija `graceUntil = now + N días` SOLO
 * en la transición a `past_due`. En los reintentos de Stripe (que emiten un
 * nuevo `invoice.payment_failed` cada vez), si la clínica ya estaba en gracia
 * NO se reinicia el contador ni se reenvía el email (H-4): de lo contrario la
 * gracia se extendería indefinidamente. Descarta eventos de sub ajena (H-1) o
 * fuera de orden (H-5).
 */
export const markPastDueWithGrace = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    gracePeriodDays: v.number(),
    eventCreatedMs: v.optional(v.number()),
    eventRank: v.optional(v.number()),
    stripeSubscriptionId: v.optional(v.string()),
  },
  handler: async (
    ctx,
    {
      clinicId,
      gracePeriodDays,
      eventCreatedMs,
      eventRank,
      stripeSubscriptionId,
    },
  ) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();

    if (existing) {
      if (
        isForeignSubscriptionEvent(
          existing.stripeSubscriptionId,
          stripeSubscriptionId,
        )
      ) {
        return;
      }
      if (
        isOutOfOrderEvent(
          existing.lastStripeEventMs,
          eventCreatedMs,
          existing.lastStripeEventRank,
          eventRank,
        )
      ) {
        return;
      }
    }

    // H-4: solo conceder gracia en la transición a past_due. Ni los reintentos
    // con la gracia ya corriendo (resetearían el contador) ni los posteriores
    // al bloqueo del cron (`unpaid` → reabrirían 7 días gratis en cada Smart
    // Retry fallido) deben recalcularla; ver `shouldGrantGraceOnPastDue`.
    if (
      existing &&
      !shouldGrantGraceOnPastDue(existing.estadoLocal, existing.graceUntil)
    ) {
      await ctx.db.patch(existing._id, {
        actualizadoEn: Date.now(),
        ...marcaEventoAplicado(eventCreatedMs, eventRank),
      });
      return;
    }

    const graceUntil = Date.now() + gracePeriodDays * 24 * 60 * 60 * 1000;
    if (existing) {
      await ctx.db.patch(existing._id, {
        estadoLocal: "past_due",
        graceUntil,
        actualizadoEn: Date.now(),
        ...marcaEventoAplicado(eventCreatedMs, eventRank),
      });
    } else {
      await ctx.db.insert("clinicBilling", {
        clinicId,
        estadoLocal: "past_due",
        graceUntil,
        actualizadoEn: Date.now(),
        ...marcaEventoAplicado(eventCreatedMs, eventRank),
      });
    }

    // Email de aviso solo en la transición (no en cada reintento).
    await ctx.scheduler.runAfter(
      0,
      internal.billing.actions.notifyPaymentFailed,
      { clinicId },
    );
  },
});

/**
 * Marca la suscripción como activa y limpia el periodo de gracia (evento
 * `invoice.paid` cuando estaba `past_due`). Descarta eventos de sub ajena
 * (H-1) o fuera de orden (H-5).
 */
export const markActiveAfterPayment = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    eventCreatedMs: v.optional(v.number()),
    eventRank: v.optional(v.number()),
    stripeSubscriptionId: v.optional(v.string()),
    // Datos de la factura cobrada, para detectar cobros anómalos.
    invoiceId: v.optional(v.string()),
    amountPaid: v.optional(v.number()),
    currency: v.optional(v.string()),
  },
  handler: async (
    ctx,
    {
      clinicId,
      eventCreatedMs,
      eventRank,
      stripeSubscriptionId,
      invoiceId,
      amountPaid,
      currency,
    },
  ) => {
    const existing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    if (!existing) return;
    if (
      isForeignSubscriptionEvent(
        existing.stripeSubscriptionId,
        stripeSubscriptionId,
      )
    ) {
      return;
    }
    // Durante el trial solo se emiten facturas de 0 €. Un cobro con importe
    // con la clínica en `trialing` es casi seguro una factura residual cobrada
    // por los reintentos de Stripe → posible doble cobro (incidente Muné). Se
    // avisa antes del filtro de orden: aunque el evento llegue tarde, el
    // dinero ya se ha cobrado y alguien tiene que revisarlo.
    if (esCobroDuranteTrial(existing.estadoLocal, amountPaid ?? 0)) {
      const clinic = await ctx.db.get(clinicId);
      const importe = `${((amountPaid ?? 0) / 100).toFixed(2)} ${(currency ?? "eur").toUpperCase()}`;
      console.error(
        `[billing] Cobro durante trial: clinic=${clinicId} invoice=${invoiceId ?? "?"} importe=${importe} customer=${existing.stripeCustomerId ?? "?"}. Posible doble cobro: revisar.`,
      );
      await ctx.scheduler.runAfter(
        0,
        internal.email.actions.sendBillingAnomalyAlert,
        {
          asunto: `Cobro durante el periodo de prueba · ${clinic?.nombre ?? clinicId}`,
          detalle: [
            "Stripe ha cobrado una factura con importe mientras la clínica estaba en periodo de prueba.",
            "Suele ser una factura residual de un trial anterior cobrada por reintento: posible doble cobro.",
            "",
            `Clínica: ${clinic?.nombre ?? "?"} (${clinicId})`,
            `Customer: ${existing.stripeCustomerId ?? "?"}`,
            `Suscripción: ${existing.stripeSubscriptionId ?? "?"}`,
            `Factura: ${invoiceId ?? "?"}`,
            `Importe: ${importe}`,
            "",
            "Revisar en Stripe (stripe invoices list --customer <customer> -p kengo --live) y, si procede, devolver con nota de crédito.",
          ].join("\n"),
        },
      );
    }
    if (
      isOutOfOrderEvent(
        existing.lastStripeEventMs,
        eventCreatedMs,
        existing.lastStripeEventRank,
        eventRank,
      )
    ) {
      return;
    }
    // B-7: recuperar también desde `unpaid` (el cron marcó unpaid al agotarse
    // la gracia; un Smart Retry posterior que cobra debe reactivar la clínica).
    if (
      existing.estadoLocal === "past_due" ||
      existing.estadoLocal === "unpaid"
    ) {
      await ctx.db.patch(existing._id, {
        estadoLocal: "active",
        graceUntil: undefined,
        actualizadoEn: Date.now(),
        ...marcaEventoAplicado(eventCreatedMs, eventRank),
      });
    }
  },
});

/**
 * Encola el aviso de "tu trial está a punto de terminar" (evento
 * `customer.subscription.trial_will_end`).
 */
export const enqueueTrialEndingNotification = internalMutation({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, { clinicId }) => {
    await ctx.scheduler.runAfter(
      0,
      internal.billing.actions.notifyTrialEnding,
      { clinicId },
    );
  },
});

/**
 * Cron diario: marca como `unpaid` las clínicas en `past_due` cuyo periodo de
 * gracia ya expiró. A partir de ahí el helper `requireActiveSubscription`
 * bloquea a los fisios/admin.
 */
export const checkGracePeriodsExpired = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const clinics = await ctx.db.query("clinicBilling").collect();
    let count = 0;
    for (const billing of clinics) {
      if (
        billing.estadoLocal === "past_due" &&
        billing.graceUntil !== undefined &&
        billing.graceUntil < now
      ) {
        await ctx.db.patch(billing._id, {
          estadoLocal: "unpaid",
          actualizadoEn: now,
        });
        count++;
      }
    }
    if (count > 0) {
      console.log(
        `[billing] ${count} clínicas pasaron a unpaid por gracia agotada`,
      );
    }
  },
});

/**
 * Helper de testing/QA: fuerza `graceUntil` de una clínica a un momento
 * arbitrario (admite valores negativos para simular "gracia agotada"). NO usar
 * en producción; existe para validar el flujo del cron `checkGracePeriodsExpired`
 * sin esperar 7 días reales. Solo invocable desde el Convex Dashboard porque es
 * una `internalMutation`.
 */
export const setGraceUntilForTesting = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    daysFromNow: v.number(),
  },
  handler: async (ctx, { clinicId, daysFromNow }) => {
    const billing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    if (!billing) {
      throw new Error("clinicBilling no existe para esta clínica");
    }
    const graceUntil = Date.now() + daysFromNow * 24 * 60 * 60 * 1000;
    await ctx.db.patch(billing._id, {
      graceUntil,
      actualizadoEn: Date.now(),
    });
    console.log(
      `[TESTING] graceUntil de ${clinicId} → ${new Date(graceUntil).toISOString()}`,
    );
    return { graceUntil };
  },
});

/**
 * Verifica que el usuario identificado por `externalId` (subject de la auth
 * identity) es admin de la clínica. Lanza error si no lo es. Útil desde
 * actions: `ctx.runQuery(internal.billing.internal.assertAdminOnClinicByExternalId, ...)`.
 *
 * **Nota**: las actions de billing (Checkout, Portal, cancelación...) deben
 * usar `assertOwnerOnClinicByExternalId` en su lugar (Bloque J). Este helper
 * permanece por si alguna mutación de gestión interna lo necesita.
 */
export const assertAdminOnClinicByExternalId = internalQuery({
  args: { externalId: v.string(), clinicId: v.id("clinics") },
  handler: async (ctx, { externalId, clinicId }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique();
    if (!user) throw new Error("Usuario no encontrado");

    const membership = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId_clinicId", (q) =>
        q.eq("userId", user._id).eq("clinicId", clinicId),
      )
      .unique();
    if (!membership || membership.puesto !== "admin") {
      throw new Error("No eres administrador de esta clínica");
    }
    return user._id;
  },
});

/**
 * Lista todas las filas `clinicBilling`. Uso interno (migración de pricing).
 * La tabla tiene una fila por clínica; `.collect()` es aceptable a la escala
 * actual (mismo patrón que `checkGracePeriodsExpired`).
 */
export const listAllClinicBilling = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("clinicBilling").collect();
    return rows.map((b) => ({
      clinicId: b.clinicId,
      estadoLocal: b.estadoLocal,
      stripeCustomerId: b.stripeCustomerId,
      stripeSubscriptionId: b.stripeSubscriptionId,
      cantidadFisios: b.cantidadFisios,
      variante: b.variante,
    }));
  },
});

function assertBillingPermiteOperar(
  billing: {
    estadoLocal: string;
    graceUntil?: number;
  } | null,
): void {
  if (!billing) return;
  if (billing.estadoLocal === "trialing" || billing.estadoLocal === "active") {
    return;
  }
  // B-9: enterprise pendiente de ventas opera con normalidad (paridad con
  // `billingPermiteOperar` en `_helpers/permissions.ts`).
  if (billing.estadoLocal === "enterprise_pending") {
    return;
  }
  if (
    billing.estadoLocal === "past_due" &&
    billing.graceUntil !== undefined &&
    billing.graceUntil > Date.now()
  ) {
    return;
  }
  throw new ConvexError({
    code: "SUBSCRIPTION_INACTIVE",
    message: "La suscripción de la clínica está inactiva.",
  });
}

/**
 * Verifica que la clínica tiene una suscripción en estado operativo (trialing,
 * active, o past_due con gracia vigente). Lanza `ConvexError({ code:
 * "SUBSCRIPTION_INACTIVE" })` si no. Usar desde actions cuando se vaya a
 * iniciar una operación de escritura:
 * `ctx.runQuery(internal.billing.internal.assertActiveSubscription, { clinicId })`.
 */
export const assertActiveSubscription = internalQuery({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, { clinicId }) => {
    const billing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .unique();
    assertBillingPermiteOperar(billing);
  },
});

/**
 * Verifica que el usuario identificado por `externalId` (fisio/admin) es
 * miembro de **al menos una** clínica con suscripción operativa. Lanza
 * `ConvexError({ code: "SUBSCRIPTION_INACTIVE" })` en caso contrario. Si el
 * usuario no es miembro de ninguna clínica facturable, deja pasar.
 */
export const assertAnyActiveSubscriptionByExternalId = internalQuery({
  args: { externalId: v.string() },
  handler: async (ctx, { externalId }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique();
    if (!user) throw new Error("Usuario no encontrado");

    const memberships = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId_clinicId", (q) => q.eq("userId", user._id))
      .collect();

    const facturables = memberships.filter(
      (m) => m.puesto === "fisio" || m.puesto === "admin",
    );
    if (facturables.length === 0) return;

    for (const m of facturables) {
      const billing = await ctx.db
        .query("clinicBilling")
        .withIndex("by_clinicId", (q) => q.eq("clinicId", m.clinicId))
        .unique();
      if (!billing) return;
      if (
        billing.estadoLocal === "trialing" ||
        billing.estadoLocal === "active"
      ) {
        return;
      }
      if (
        billing.estadoLocal === "past_due" &&
        billing.graceUntil !== undefined &&
        billing.graceUntil > Date.now()
      ) {
        return;
      }
    }

    throw new ConvexError({
      code: "SUBSCRIPTION_INACTIVE",
      message:
        "Ninguna de tus clínicas tiene una suscripción activa. Actualiza el método de pago para seguir trabajando.",
    });
  },
});

/**
 * Variante de `assertActiveSubscription` que resuelve el `clinicId` a partir
 * de un `planId`. Usar desde actions que parten de un plan (envío de PDF,
 * magic link asociado a un plan).
 */
export const assertActiveSubscriptionByPlanId = internalQuery({
  args: { planId: v.id("plans") },
  handler: async (ctx, { planId }) => {
    const plan = await ctx.db.get(planId);
    if (!plan) throw new Error("Plan no encontrado");
    const billing = await ctx.db
      .query("clinicBilling")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", plan.clinicId))
      .unique();
    assertBillingPermiteOperar(billing);
  },
});

/**
 * Verifica que el usuario identificado por `externalId` es el **propietario**
 * (`clinics.ownerUserId`) de la clínica. Lanza `ConvexError({ code:
 * "OWNER_REQUIRED" })` si no lo es. Usar desde actions de billing:
 * `ctx.runQuery(internal.billing.internal.assertOwnerOnClinicByExternalId, ...)`.
 *
 * Devuelve el `userId` para que el caller pueda continuar sin volver a buscarlo.
 */
export const assertOwnerOnClinicByExternalId = internalQuery({
  args: { externalId: v.string(), clinicId: v.id("clinics") },
  handler: async (ctx, { externalId, clinicId }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique();
    if (!user) throw new Error("Usuario no encontrado");

    const clinic = await ctx.db.get(clinicId);
    if (!clinic) throw new Error("Clínica no encontrada");

    if (clinic.ownerUserId !== user._id) {
      throw new ConvexError({
        code: "OWNER_REQUIRED",
        message:
          "Solo el propietario de la clínica puede realizar esta acción.",
      });
    }
    return user._id;
  },
});
