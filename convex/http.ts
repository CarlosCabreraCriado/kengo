import { httpRouter } from "convex/server";
import { httpAction, type ActionCtx } from "./_generated/server";
import { internal, components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { registerRoutes as registerStripeRoutes } from "@convex-dev/stripe";
import {
  resolveInvoiceSubscriptionId,
  resolveVarianteFromPriceId,
  esPriceAMedida,
  rangoEvento,
} from "./billing/_webhookHelpers";
import {
  idDeRef,
  resumenTarjeta,
  vuelveATrialDesdeImpago,
} from "./billing/_helpers";
import { esBot, validarLead } from "./contact/_leadHelpers";
import {
  authComponent,
  createAuth,
  getPendingResetToken,
  clearPendingResetToken,
  getPendingMagicLink,
  clearPendingMagicLink,
} from "./auth";

const http = httpRouter();

/**
 * Margen antes de avisar al owner de que su tarjeta activa se retiró: si fue
 * un "cambiar tarjeta" desde el Portal, en ese tiempo llegan el
 * `payment_method.attached` y el `customer.updated` que limpian el pendiente
 * y el aviso se descarta solo.
 */
const AVISO_RETIRADA_DELAY_MS = 2 * 60 * 1000;

// Better-Auth standard routes (login, signup, signout, etc.)
authComponent.registerRoutes(http, createAuth, { cors: true });

// Stripe webhook handler (eventos auto-persistidos por el componente).
// `onEvent` corre tras el procesamiento por defecto del componente y nosotros
// sincronizamos `clinicBilling` + disparamos emails al admin.
registerStripeRoutes(http, components.stripe, {
  webhookPath: "/stripe/webhook",
  onEvent: async (ctx, event) => {
    // Resolución de `clinicId` para el evento (cuando aplica). Se usa tanto
    // para los tipos `customer.subscription.*` (lectura directa de
    // `metadata.orgId`) como para los `invoice.*` (resolución vía componente
    // a partir de `subscription`).
    const resolveClinicId = async (): Promise<Id<"clinics"> | undefined> => {
      switch (event.type) {
        case "customer.subscription.created":
        case "customer.subscription.updated":
        case "customer.subscription.deleted":
        case "customer.subscription.trial_will_end":
        case "checkout.session.completed": {
          const orgId = (
            event.data.object as { metadata?: Record<string, string> }
          ).metadata?.["orgId"];
          if (!orgId) return undefined;
          // Un `orgId` que no es id de una clínica existente (metadata puesta
          // a mano en el Dashboard, clínica borrada) haría lanzar a las
          // mutaciones con `v.id("clinics")` y Stripe reintentaría el evento
          // durante días. Se registra y el evento se sella sin efectos.
          const clinicId = await ctx.runQuery(
            internal.billing.internal.normalizeClinicId,
            { orgId },
          );
          if (!clinicId) {
            console.warn(
              `[stripe webhook] metadata.orgId inválido "${orgId}" en ${event.id} (${event.type}) — sin efectos`,
            );
            return undefined;
          }
          return clinicId;
        }
        case "payment_method.attached":
        case "payment_method.detached":
        case "payment_method.automatically_updated":
        case "payment_method.updated":
        case "customer.updated": {
          // Eventos sin `metadata.orgId`: se resuelve la clínica por el
          // customer (índice `clinicBilling.by_stripeCustomerId`). El PM trae
          // `customer`; el customer es él mismo.
          const obj = event.data.object as { id: string; customer?: unknown };
          const customerId =
            event.type === "customer.updated"
              ? obj.id
              : typeof obj.customer === "string"
                ? obj.customer
                : (obj.customer as { id?: string } | null | undefined)?.id;
          if (!customerId) return undefined;
          const clinicId = await ctx.runQuery(
            internal.billing.paymentMethods.getClinicIdByCustomer,
            { stripeCustomerId: customerId },
          );
          return clinicId ?? undefined;
        }
        case "invoice.paid":
        case "invoice.payment_failed": {
          // A partir de la API 2025-03-31 ("basil"/"dahlia") el id de la
          // suscripción ya no vive en `invoice.subscription` sino en
          // `invoice.parent.subscription_details.subscription`. El helper
          // cubre ambos formatos (ver `_webhookHelpers.ts`).
          const subscriptionId = resolveInvoiceSubscriptionId(
            event.data.object,
          );
          if (!subscriptionId) return undefined;
          const sub = await ctx.runQuery(
            components.stripe.public.getSubscription,
            { stripeSubscriptionId: subscriptionId },
          );
          if (!sub?.orgId) return undefined;
          const clinicId = await ctx.runQuery(
            internal.billing.internal.normalizeClinicId,
            { orgId: sub.orgId },
          );
          return clinicId ?? undefined;
        }
        default:
          return undefined;
      }
    };

    const eventCreatedMs = event.created * 1000;
    const eventRank = rangoEvento(event.type);
    const clinicId = await resolveClinicId();

    // Id de la subscription del evento, para descartar eventos de una S1 zombi
    // que ya no es la vigente de la clínica (H-1). Barato: no requiere query.
    const eventSubscriptionId: string | undefined = (() => {
      switch (event.type) {
        case "customer.subscription.created":
        case "customer.subscription.updated":
        case "customer.subscription.deleted":
          return (event.data.object as { id?: string }).id;
        case "invoice.paid":
        case "invoice.payment_failed":
          return resolveInvoiceSubscriptionId(event.data.object);
        default:
          return undefined;
      }
    })();

    // Dedup global por `event.id`, patrón de dos fases: `claimWebhookEvent`
    // solo devuelve `skip` si un intento ANTERIOR llegó a sellarse con éxito
    // (`markWebhookEventProcessed`, al final del try). Si el intento previo
    // quedó a medias, se reprocesa. Esto evita perder eventos ante fallos
    // transitorios (el componente Stripe ya hace upserts idempotentes en sus
    // tablas internas, pero nuestro `onEvent` no estaría protegido sin esto).
    const { skip, enCurso } = await ctx.runMutation(
      internal.billing.internal.claimWebhookEvent,
      {
        eventId: event.id,
        eventType: event.type,
        createdMs: eventCreatedMs,
        clinicId,
      },
    );
    if (skip) {
      console.log(
        `[stripe webhook] evento duplicado ${event.id} (${event.type}) — ignorado`,
      );
      return;
    }
    if (enCurso) {
      // Otra entrega concurrente del mismo evento lo está procesando. Se
      // responde error para que Stripe reintente más tarde: si la otra
      // termina, el reintento se salta; si falla, lo reprocesa.
      throw new Error(
        `[stripe webhook] evento ${event.id} (${event.type}) en curso en otra entrega`,
      );
    }

    try {
      switch (event.type) {
        case "customer.subscription.created":
        case "customer.subscription.updated": {
          if (!clinicId) break;
          const sub = event.data.object;
          const item = sub.items.data[0];
          // Variante derivada del price del item. `undefined` (price antiguo o
          // env vars sin configurar) significa "no tocar el valor persistido".
          const variante = resolveVarianteFromPriceId(
            item?.price?.id,
            process.env["STRIPE_PRICE_ID_BASE"],
            process.env["STRIPE_PRICE_ID_ILIMITADO"],
          );
          // Contrato a medida: la `quantity` que ventas fija en el Dashboard
          // son las PLAZAS CONTRATADAS y pasan a ser el techo de fisios de la
          // clínica. `null` limpia el techo cuando la suscripción vuelve a un
          // price de autoservicio (distinto de `undefined` = "no tocar").
          const esAMedida = esPriceAMedida(item?.price?.id, [
            process.env["STRIPE_PRICE_ID_BASE"],
            process.env["STRIPE_PRICE_ID_ILIMITADO"],
            process.env["STRIPE_PRICE_ID"],
          ]);
          await ctx.runMutation(
            internal.billing.internal.applySubscriptionEvent,
            {
              clinicId,
              status: sub.status,
              trialEnd: sub.trial_end ? sub.trial_end * 1000 : undefined,
              currentPeriodEnd: item?.current_period_end
                ? item.current_period_end * 1000
                : undefined,
              cancelAtPeriodEnd: sub.cancel_at_period_end ?? false,
              quantity: item?.quantity,
              variante,
              limiteFisios: esAMedida ? (item?.quantity ?? null) : null,
              eventCreatedMs,
              eventRank,
              stripeSubscriptionId: eventSubscriptionId,
            },
          );
          // Titularidad: el default de la subscription manda sobre el del
          // customer. Se espeja aparte porque no está sujeto al ordering guard
          // de `applySubscriptionEvent` (un default es idempotente).
          await ctx.runMutation(
            internal.billing.paymentMethods.setDefaultPaymentMethods,
            {
              clinicId,
              subscriptionDefault: idDeRef(sub.default_payment_method) ?? null,
            },
          );
          // Red de seguridad del doble cobro (incidente Muné, 2026-12): si la
          // sub vuelve a `trialing` desde un estado con factura en dunning, o
          // se mueve el `trial_end` de una sub en trial (ampliación desde
          // `extendTrialForClinic` o a mano en el Dashboard de Stripe), se
          // anulan las facturas abiertas que hayan quedado detrás. Si ya se
          // anularon antes (extendTrialForClinic), no encuentra ninguna.
          if (
            event.type === "customer.subscription.updated" &&
            eventSubscriptionId
          ) {
            const prev = event.data.previous_attributes as
              | { status?: string; trial_end?: unknown }
              | undefined;
            const cambioDeTrial =
              sub.status === "trialing" && !!prev && "trial_end" in prev;
            if (
              vuelveATrialDesdeImpago(prev?.status, sub.status) ||
              cambioDeTrial
            ) {
              await ctx.scheduler.runAfter(
                0,
                internal.billing.actions.limpiarFacturasTrasVolverATrial,
                { clinicId, stripeSubscriptionId: eventSubscriptionId },
              );
            }
          }
          // Etiqueta de factura: con price a medida, "Plan a medida". El cron
          // de reconciliación solo la toca cuando cambia el techo, así que un
          // cambio de price hecho en el Dashboard la dejaría con el tramo
          // anterior hasta el siguiente Checkout.
          if (esAMedida) {
            await ctx.scheduler.runAfter(
              0,
              internal.billing.actions.syncTierLabelAMedida,
              { clinicId },
            );
          }
          break;
        }
        case "customer.updated": {
          if (!clinicId) break;
          const customer = event.data.object;
          await ctx.runMutation(
            internal.billing.paymentMethods.setDefaultPaymentMethods,
            {
              clinicId,
              customerDefault:
                idDeRef(customer.invoice_settings?.default_payment_method) ??
                null,
            },
          );
          // Régimen fiscal: si cambió la dirección de facturación (Portal,
          // Dashboard o el `customer_update` de Checkout) o alguien tocó
          // `tax_exempt`, recalcular IGIC/inversión. El filtro por
          // `previous_attributes` evita lanzar una action por cada update
          // nuestro (etiqueta de tramo, footer, default PM).
          const prev = event.data.previous_attributes as
            | Record<string, unknown>
            | undefined;
          if (!prev || "address" in prev || "tax_exempt" in prev) {
            await ctx.scheduler.runAfter(
              0,
              internal.billing.actions.syncRegimenFiscal,
              { clinicId },
            );
          }
          break;
        }
        case "payment_method.attached": {
          if (!clinicId) break;
          const pm = event.data.object;
          const customerId = idDeRef(pm.customer);
          if (!customerId) break;
          await ctx.runMutation(
            internal.billing.paymentMethods.upsertFromStripe,
            {
              clinicId,
              stripeCustomerId: customerId,
              stripePaymentMethodId: pm.id,
              ...resumenTarjeta(pm),
              attachedAtMs: pm.created * 1000,
              origen: "webhook",
            },
          );
          // Deja constancia en Stripe de quién aportó la tarjeta, para que
          // soporte lo vea en el Dashboard sin abrir Convex.
          await ctx.scheduler.runAfter(
            0,
            internal.billing.actions.stampPaymentMethodMetadata,
            { stripePaymentMethodId: pm.id },
          );
          break;
        }
        case "payment_method.automatically_updated":
        case "payment_method.updated": {
          if (!clinicId) break;
          const pm = event.data.object;
          const customerId = idDeRef(pm.customer);
          if (!customerId) break;
          // Solo refresca marca/últimos4/caducidad (card updater). Si la fila
          // no existía (webhook de alta perdido) la crea con el owner actual.
          await ctx.runMutation(
            internal.billing.paymentMethods.upsertFromStripe,
            {
              clinicId,
              stripeCustomerId: customerId,
              stripePaymentMethodId: pm.id,
              ...resumenTarjeta(pm),
              attachedAtMs: pm.created * 1000,
              origen: "webhook",
            },
          );
          break;
        }
        case "payment_method.detached": {
          // Portal, Dashboard o nuestra propia acción (que ya marcó la fila:
          // aquí sale `yaEstaba`). Si era la que cobraba, avisar al owner con
          // un margen para que los eventos hermanos de un "cambiar tarjeta"
          // (attached + customer.updated) lleguen antes y anulen el aviso.
          const pm = event.data.object;
          const { eraActiva } = await ctx.runMutation(
            internal.billing.paymentMethods.markDetached,
            { stripePaymentMethodId: pm.id, via: "stripe" },
          );
          if (eraActiva) {
            await ctx.scheduler.runAfter(
              AVISO_RETIRADA_DELAY_MS,
              internal.billing.actions.notifyMetodoPagoRetirado,
              { stripePaymentMethodId: pm.id },
            );
          }
          break;
        }
        case "customer.subscription.deleted": {
          if (!clinicId) break;
          const { applied } = await ctx.runMutation(
            internal.billing.internal.markCanceled,
            {
              clinicId,
              eventCreatedMs,
              eventRank,
              stripeSubscriptionId: eventSubscriptionId,
            },
          );
          // Email de cancelación al propietario SOLO si la cancelación se
          // aplicó de verdad (no cuando el evento era de una S1 zombi o llegó
          // fuera de orden). El destinatario es determinista vía
          // `clinics.ownerUserId`.
          if (applied) {
            await ctx.scheduler.runAfter(
              0,
              internal.billing.actions.notifySubscriptionCanceled,
              { clinicId },
            );
          }
          break;
        }
        case "customer.subscription.trial_will_end": {
          if (!clinicId) break;
          await ctx.runMutation(
            internal.billing.internal.enqueueTrialEndingNotification,
            { clinicId },
          );
          break;
        }
        case "invoice.paid": {
          if (!clinicId) break;
          const invoice = event.data.object;
          await ctx.runMutation(
            internal.billing.internal.markActiveAfterPayment,
            {
              clinicId,
              eventCreatedMs,
              eventRank,
              stripeSubscriptionId: eventSubscriptionId,
              invoiceId: invoice.id,
              amountPaid: invoice.amount_paid,
              currency: invoice.currency,
            },
          );
          break;
        }
        case "invoice.payment_failed": {
          if (!clinicId) break;
          const days = Number(process.env["STRIPE_GRACE_PERIOD_DAYS"] ?? 7);
          await ctx.runMutation(
            internal.billing.internal.markPastDueWithGrace,
            {
              clinicId,
              gracePeriodDays: days,
              eventCreatedMs,
              eventRank,
              stripeSubscriptionId: eventSubscriptionId,
            },
          );
          break;
        }
        case "checkout.session.completed": {
          if (!clinicId) break;
          const session = event.data.object;
          // Todo Checkout es `mode: 'setup'` (tarjeta + dirección fiscal +
          // NIF, sin cobro). `finalizeCheckout` decide con la dirección el
          // régimen fiscal y, según `metadata.action`, termina el trial de la
          // S1 o crea la S2 en servidor con el impuesto correcto. Además
          // encolamos el welcome email (idempotente).
          if (session.mode === "setup") {
            await ctx.scheduler.runAfter(
              0,
              internal.billing.actions.finalizeCheckout,
              { clinicId, sessionId: session.id },
            );
          } else {
            // Sesión `subscription` creada antes de unificar el Checkout en
            // modo setup. Stripe ya creó y cobró la S2 sin régimen fiscal:
            // reparar a mano con `recoverClinicSubscriptionId` +
            // `syncRegimenFiscal`.
            console.warn(
              `[stripe webhook] checkout.session.completed con mode=${session.mode} (session=${session.id}, clinic=${clinicId}); requiere reparación manual.`,
            );
          }
          await ctx.scheduler.runAfter(
            0,
            internal.billing.actions.notifyCheckoutCompleted,
            { clinicId },
          );
          break;
        }
        default:
          // Otros eventos (customer.created/updated, payment_intent.*,
          // checkout.session.completed, invoice.created/finalized) ya los
          // persiste el componente Stripe en sus tablas; no requieren acción.
          break;
      }
      // Sellamos el evento como procesado SOLO tras completar los efectos
      // colaterales con éxito. Si el switch lanzó, no llegamos aquí: el
      // registro queda sin sellar y el retry de Stripe lo reprocesará.
      await ctx.runMutation(
        internal.billing.internal.markWebhookEventProcessed,
        { eventId: event.id },
      );
    } catch (err) {
      console.error(
        "[stripe webhook] Error procesando evento",
        event.type,
        err,
      );
      // Se libera el reclamo para que el reintento no espere a que caduque.
      await ctx.runMutation(internal.billing.internal.releaseWebhookEvent, {
        eventId: event.id,
      });
      // Re-lanzamos para que Stripe reintente el webhook automáticamente.
      throw err;
    }
  },
});

// ─── Rate limit de formularios públicos ───

/**
 * IP del cliente para el rate limit. El backend no está tras Cloudflare, así
 * que `cf-connecting-ip` la puede fijar cualquiera, y Railway no documenta
 * cómo trata un `x-forwarded-for` que ya traiga el cliente. Railway sí
 * documenta `X-Real-IP` como la IP remota que ve su edge
 * (docs.railway.com/networking/public-networking/specs-and-limits). Sin ella
 * no hay bucket de IP (uno común «unknown» bloquearía a todos los visitantes)
 * y queda solo el del email.
 */
function ipCliente(request: Request): string | null {
  return request.headers.get("x-real-ip")?.trim() || null;
}

/**
 * Consume un intento en cada bucket (IP y recurso, p. ej. el email) y solo
 * permite el envío si ninguno ha agotado su cupo: cambiar de IP no sirve para
 * insistir con el mismo email, ni cambiar de email desde la misma IP.
 */
async function permitirEnvio(
  ctx: ActionCtx,
  buckets: (string | null)[],
): Promise<boolean> {
  let allowed = true;
  for (const bucket of buckets) {
    if (bucket === null) continue;
    const res = await ctx.runMutation(
      internal.contact.internal.hitContactRateLimit,
      { bucket },
    );
    allowed = allowed && res.allowed;
  }
  return allowed;
}

// ─── CORS helpers ───

const ALLOWED_ORIGINS = [
  "https://kengoapp.com",
  "https://www.kengoapp.com",
  "http://localhost:4200",
  "http://localhost:4210",
  // App nativa (Capacitor): origin estable definido en `apps/app/capacitor.config.ts`
  // (`server.hostname`) — usado tanto en iOS como en Android.
  "https://app.kengoapp.local",
  // iOS WKWebView puede enviar el Origin con el esquema interno aunque la SPA
  // se cargue por https. Lo permitimos explícitamente.
  "capacitor://app.kengoapp.local",
  // Esquemas por defecto del WebView Capacitor cuando no se sobreescriben.
  "capacitor://localhost",
  "https://localhost",
];

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  const allowed = ALLOWED_ORIGINS.includes(origin)
    ? origin
    : ALLOWED_ORIGINS[0]!;
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Content-Type": "application/json",
  };
}

function optionsHandler() {
  return httpAction(async (_ctx, request) => {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  });
}

// ─── RESET PASSWORD ───
// Flujo completo: validar código propio + actualizar password en Better-Auth.
// Llamado directamente desde Angular (no desde un Convex action).

http.route({
  path: "/api/auth/convex-reset-password",
  method: "OPTIONS",
  handler: optionsHandler(),
});

http.route({
  path: "/api/auth/convex-reset-password",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const headers = corsHeaders(request);

    let body: { email?: string; codigo?: string; nuevaPassword?: string };
    try {
      body = await request.json();
    } catch {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Invalid JSON",
          code: "DATOS_INVALIDOS",
        }),
        { status: 400, headers },
      );
    }

    const email = body.email?.toLowerCase().trim();
    const codigo = body.codigo;
    const nuevaPassword = body.nuevaPassword;

    // Validaciones
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Email no válido",
          code: "CODIGO_INVALIDO",
        }),
        { status: 400, headers },
      );
    }
    if (!codigo || codigo.length !== 6) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Código no válido",
          code: "CODIGO_INVALIDO",
        }),
        { status: 400, headers },
      );
    }
    if (!nuevaPassword || nuevaPassword.length < 6) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "La contraseña debe tener al menos 6 caracteres",
          code: "PASSWORD_MUY_CORTA",
        }),
        { status: 400, headers },
      );
    }

    // Paso 1: Validar y consumir código de recuperación
    const codeResult = await ctx.runMutation(
      internal.auth.mutations.validateAndConsumeRecoveryCode,
      { email, codigo },
    );

    if (!codeResult.valid) {
      const messages: Record<string, string> = {
        CODIGO_INVALIDO: "Código no válido",
        CODIGO_EXPIRADO: "El código ha expirado",
        INTENTOS_AGOTADOS: "Has agotado los intentos para este código",
      };
      return new Response(
        JSON.stringify({
          success: false,
          message: messages[codeResult.error!] ?? "Código no válido",
          code: codeResult.error,
        }),
        { status: 400, headers },
      );
    }

    // Paso 2: Actualizar password en Better-Auth
    const auth = createAuth(ctx);

    try {
      clearPendingResetToken(email);
      await auth.api.requestPasswordReset({
        body: { email, redirectTo: "https://kengoapp.com/reset" },
      });

      const resetToken = getPendingResetToken(email);
      if (resetToken) {
        await auth.api.resetPassword({
          body: { newPassword: nuevaPassword, token: resetToken },
        });
      } else {
        // No hay BA user para este email. Solo es un caso legítimo si la fila
        // en `users` aún está en pre-registro (`externalId: pending-…`):
        // paciente creado por el fisio que pidió reset antes de consumir el
        // magic link. En ese caso creamos el BA user con la nueva password.
        // En cualquier otro caso devolvemos 500 — antes había un "fallback
        // silencioso" que delegaba la sincronización al siguiente login vía
        // signUpAndSignIn, lo que generaba la vulnerabilidad de takeover.
        const convexUser = await ctx.runQuery(
          internal.auth.queries.findUserByEmail,
          { email },
        );
        const isPending =
          convexUser?.externalId?.startsWith("pending-") ?? false;

        if (!convexUser || !isPending) {
          console.error(
            "[HTTP reset-password] BA user no existe y no es pending",
            {
              email,
              hasConvexUser: !!convexUser,
              externalId: convexUser?.externalId,
            },
          );
          return new Response(
            JSON.stringify({
              success: false,
              message:
                "No se pudo actualizar la contraseña. Vuelve a solicitar un código.",
              code: "RESET_FAILED",
            }),
            { status: 500, headers },
          );
        }

        const name =
          `${convexUser.firstName} ${convexUser.lastName}`.trim() || email;
        // D12: permiso para que `auth.ts:onCreate` revincule la fila pendiente.
        await ctx.runMutation(internal.auth.mutations.grantRelink, { email });
        await auth.api.signUpEmail({
          body: { email, password: nuevaPassword, name },
        });
      }
    } catch (err) {
      console.error(
        "[HTTP reset-password] Better-Auth password update failed:",
        err,
      );
      return new Response(
        JSON.stringify({
          success: false,
          message:
            "No se pudo actualizar la contraseña. Vuelve a solicitar un código.",
          code: "RESET_FAILED",
        }),
        { status: 500, headers },
      );
    }

    // Paso 3: el código demuestra el buzón. La contraseña ya está cambiada, así
    // que un fallo aquí no se le devuelve al usuario.
    try {
      await ctx.runMutation(
        internal.auth.mutations.markEmailVerifiedByRecovery,
        { email },
      );
    } catch (err) {
      console.error("[HTTP reset-password] No se marcó el email:", err);
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: "Tu contraseña ha sido actualizada correctamente",
      }),
      { status: 200, headers },
    );
  }),
});

// ─── ESTABLECER PASSWORD ───
// Para usuarios que accedieron via magic link y necesitan crear su contraseña.

http.route({
  path: "/api/auth/convex-set-password",
  method: "OPTIONS",
  handler: optionsHandler(),
});

http.route({
  path: "/api/auth/convex-set-password",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const headers = corsHeaders(request);

    // D5 (plan `seguridad`): solo el propio usuario puede establecer su
    // contraseña. Exige `Authorization: Bearer <JWT de Convex>` y toma el
    // email de la identidad (el de Better-Auth, que es el que busca
    // `requestPasswordReset`). El `email` del cuerpo se acepta y se ignora.
    const identity = await ctx.auth.getUserIdentity();
    const email = identity?.email?.toLowerCase().trim();
    if (!identity || !email) {
      return new Response(
        JSON.stringify({ success: false, message: "No autenticado" }),
        { status: 401, headers },
      );
    }

    let body: { email?: string; password?: string };
    try {
      body = await request.json();
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: "Invalid JSON" }),
        { status: 400, headers },
      );
    }

    const password = body.password;

    if (!email || !password || password.length < 6) {
      return new Response(
        JSON.stringify({ success: false, message: "Datos inválidos" }),
        { status: 400, headers },
      );
    }

    const auth = createAuth(ctx);

    try {
      clearPendingResetToken(email);
      await auth.api.requestPasswordReset({
        body: { email, redirectTo: "https://kengoapp.com/reset" },
      });

      const resetToken = getPendingResetToken(email);
      if (!resetToken) {
        // En el flujo legítimo (magic link → /establecer-password) el BA user
        // ya existe: lo crea `/magic-link/verify`, que el cliente llama con el
        // token que devuelve `consume-access-token` (`signInMagicLink` solo
        // genera el token). Llegar aquí sin BA user indica un bug
        // aguas arriba — no enmascararlo creando uno nuevo.
        console.error(
          "[HTTP set-password] BA user no existe para email autenticado",
          { email },
        );
        return new Response(
          JSON.stringify({
            success: false,
            message: "Error al establecer la contraseña",
          }),
          { status: 500, headers },
        );
      }

      await auth.api.resetPassword({
        body: { newPassword: password, token: resetToken },
      });
    } catch (err) {
      console.error("[HTTP set-password] Error:", err);
      return new Response(
        JSON.stringify({
          success: false,
          message: "Error al establecer la contraseña",
        }),
        { status: 500, headers },
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: "Contraseña establecida correctamente",
      }),
      { status: 200, headers },
    );
  }),
});

// ─── CONSUMIR ACCESS TOKEN (magic link del QR) ───
// Valida el token QR, genera un magic link Better-Auth y devuelve la URL
// que el cliente visita para establecer sesión Convex.

http.route({
  path: "/api/auth/consume-access-token",
  method: "OPTIONS",
  handler: optionsHandler(),
});

http.route({
  path: "/api/auth/consume-access-token",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const headers = corsHeaders(request);

    let body: { token?: string };
    try {
      body = await request.json();
    } catch {
      return new Response(
        JSON.stringify({ success: false, error: "DATOS_INVALIDOS" }),
        { status: 400, headers },
      );
    }

    const token = body.token?.trim();
    if (!token) {
      return new Response(
        JSON.stringify({ success: false, error: "TOKEN_NO_PROPORCIONADO" }),
        { status: 400, headers },
      );
    }

    // Paso 1: validar y consumir el access token propio
    const result = await ctx.runMutation(
      internal.accessTokens.mutations.validateAndConsume,
      { token },
    );
    if (!result.valid) {
      return new Response(
        JSON.stringify({ success: false, error: result.error }),
        { status: 400, headers },
      );
    }

    const email = result.email as string;

    // D12: si el paciente aún no ha activado su cuenta, `/magic-link/verify`
    // creará su usuario de Better-Auth; el permiso deja que `auth.ts:onCreate`
    // revincule la fila pendiente (sin él, rechaza el alta).
    await ctx.runMutation(internal.auth.mutations.grantRelink, { email });

    // Paso 2: generar magic link Better-Auth para el email del paciente
    const auth = createAuth(ctx);
    clearPendingMagicLink(email);

    try {
      await auth.api.signInMagicLink({
        body: { email, callbackURL: "/" },
        headers: request.headers,
      });
    } catch (err) {
      console.error("[HTTP] signInMagicLink falló:", err);
      return new Response(
        JSON.stringify({ success: false, error: "ERROR_GENERANDO_MAGIC_LINK" }),
        { status: 500, headers },
      );
    }

    const magicLinkToken = getPendingMagicLink(email);
    if (!magicLinkToken) {
      return new Response(
        JSON.stringify({ success: false, error: "MAGIC_LINK_NO_GENERADO" }),
        { status: 500, headers },
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        magicLinkToken,
        email,
      }),
      { status: 200, headers },
    );
  }),
});

// ─── CONTACT FORM ───
// Landing envía el formulario de contacto desde kengoapp.com.

http.route({
  path: "/api/contact/send",
  method: "OPTIONS",
  handler: optionsHandler(),
});

http.route({
  path: "/api/contact/send",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const headers = corsHeaders(request);

    let body: {
      nombre?: string;
      email?: string;
      asunto?: string;
      mensaje?: string;
    };
    try {
      body = await request.json();
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: "Invalid JSON" }),
        { status: 400, headers },
      );
    }

    const nombre = body.nombre?.trim();
    const email = body.email?.trim();
    const mensaje = body.mensaje?.trim();
    const asunto = body.asunto?.trim() || "Mensaje de contacto";

    if (!nombre || !email || !mensaje) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Los campos nombre, email y mensaje son obligatorios",
        }),
        { status: 400, headers },
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "El email proporcionado no es válido",
        }),
        { status: 400, headers },
      );
    }

    // B-13: rate limit por IP y por email para frenar spam vía Resend.
    const ip = ipCliente(request);
    const allowed = await permitirEnvio(ctx, [
      ip,
      `email:${email.toLowerCase()}`,
    ]);
    if (!allowed) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Demasiados intentos. Inténtalo de nuevo en unos minutos.",
        }),
        { status: 429, headers },
      );
    }

    const sent = await ctx.runAction(internal.email.actions.sendContactForm, {
      nombre,
      email,
      asunto,
      mensaje,
    });

    if (!sent) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "No se pudo enviar el mensaje. Inténtalo más tarde.",
        }),
        { status: 500, headers },
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: "Mensaje enviado correctamente",
      }),
      { status: 200, headers },
    );
  }),
});

// ─── LEADS («Te llamamos») ───
// Formulario comercial de la landing (sección #contacto de www.kengoapp.com).
// A diferencia del contacto genérico, el lead se GUARDA (tabla `leads`) antes
// de avisar a ventas: si Resend falla, el contacto no se pierde.

http.route({
  path: "/api/leads/send",
  method: "OPTIONS",
  handler: optionsHandler(),
});

http.route({
  path: "/api/leads/send",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const headers = corsHeaders(request);

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("not an object");
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: "Invalid JSON" }),
        { status: 400, headers },
      );
    }

    // Honeypot: al bot se le responde como si hubiera ido bien, para que no
    // aprenda a esquivarlo, pero no se guarda ni se avisa.
    if (esBot(body)) {
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers,
      });
    }

    const validacion = validarLead(body);
    if (!validacion.ok) {
      return new Response(
        JSON.stringify({ success: false, message: validacion.message }),
        { status: 400, headers },
      );
    }

    // Mismo rate limit que el contacto genérico, con bucket propio para que
    // un formulario no agote el cupo del otro.
    const ip = ipCliente(request);
    const allowed = await permitirEnvio(ctx, [
      ip && `lead:${ip}`,
      `lead-email:${validacion.lead.email.toLowerCase()}`,
    ]);
    if (!allowed) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Demasiados intentos. Inténtalo de nuevo en unos minutos.",
        }),
        { status: 429, headers },
      );
    }

    const lead = validacion.lead;
    await ctx.runMutation(internal.contact.internal.createLead, lead);

    // El aviso va en segundo plano: la respuesta no espera a Resend y un
    // fallo del email no convierte en error un lead ya guardado.
    await ctx.scheduler.runAfter(
      0,
      internal.email.actions.sendLeadNotification,
      {
        nombre: lead.nombre,
        clinica: lead.clinica,
        numFisios: lead.numFisios,
        ciudad: lead.ciudad,
        telefono: lead.telefono,
        email: lead.email,
        preferenciaContacto: lead.preferenciaContacto,
      },
    );

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers,
    });
  }),
});

export default http;
