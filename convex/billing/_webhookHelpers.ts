/**
 * Helpers puros para el procesamiento de webhooks de Stripe. No reciben `ctx`
 * ni tocan la base de datos, de modo que pueden testearse de forma aislada
 * (ver `_webhookHelpers.test.ts`).
 */

/**
 * Extrae el id de la suscripción de un objeto `invoice` de Stripe. Compatible
 * con el formato nuevo (API >= 2025-03-31 "basil"/"dahlia", donde el id vive
 * en `invoice.parent.subscription_details.subscription`) y con el formato
 * antiguo (`invoice.subscription` en el nivel superior). En los payloads de
 * webhook el valor es siempre un string (no viene expandido).
 */
export function resolveInvoiceSubscriptionId(
  invoice: unknown,
): string | undefined {
  if (!invoice || typeof invoice !== "object") return undefined;
  const inv = invoice as {
    subscription?: unknown;
    parent?: {
      subscription_details?: { subscription?: unknown } | null;
    } | null;
  };

  const nested = inv.parent?.subscription_details?.subscription;
  if (typeof nested === "string" && nested.length > 0) return nested;

  if (typeof inv.subscription === "string" && inv.subscription.length > 0) {
    return inv.subscription;
  }

  return undefined;
}

/**
 * Decide si un evento de webhook ya registrado debe saltarse. Solo saltamos
 * cuando existe un registro con `processedAt` sellado (es decir, un intento
 * anterior terminó con éxito). Un registro sin sellar significa que el intento
 * previo quedó a medias, por lo que el retry de Stripe debe reprocesarlo en
 * lugar de descartarlo.
 */
export function shouldSkipEvent(
  existing: { processedAt?: number } | null | undefined,
): boolean {
  return existing != null && existing.processedAt !== undefined;
}

/** Duración de un reclamo de evento sin sellar (más que cualquier `onEvent`). */
export const RECLAMO_WEBHOOK_MS = 5 * 60 * 1000;

/**
 * `true` si otra entrega reclamó el evento hace menos de `RECLAMO_WEBHOOK_MS`
 * y aún no lo ha sellado: se está procesando ahora mismo. Un reclamo sin
 * `claimedAt` (registros previos a este campo, o liberado tras un fallo) no
 * bloquea.
 */
export function esReclamoVigente(
  claimedAt: number | undefined,
  now: number,
): boolean {
  return claimedAt !== undefined && now - claimedAt < RECLAMO_WEBHOOK_MS;
}

/**
 * `true` si el evento pertenece a una subscription que NO es la vigente de la
 * clínica. Protege contra que los eventos de una S1 zombi (cancelada por
 * dunning) pisen el estado de la S2 activa tras una reactivación. Si la clínica
 * aún no tiene subId local, o el evento no trae subId, no se descarta.
 */
export function isForeignSubscriptionEvent(
  localSubId: string | undefined,
  eventSubId: string | undefined,
): boolean {
  return (
    eventSubId !== undefined &&
    localSubId !== undefined &&
    localSubId !== eventSubId
  );
}

/**
 * Rango de un evento para desempatar eventos con el mismo `event.created`
 * (resolución de 1 s): ante un empate gana el de rango mayor, sea cual sea el
 * orden de entrega. Una cancelación definitiva no la deshace un `updated` del
 * mismo segundo, y un `created` nunca pisa a un `updated` del mismo segundo.
 */
export function rangoEvento(eventType: string): number {
  switch (eventType) {
    case "customer.subscription.created":
      return 0;
    case "customer.subscription.deleted":
      return 2;
    default:
      return 1;
  }
}

/**
 * `true` si el evento es más antiguo que el último ya aplicado a la clínica
 * (Stripe no garantiza orden de entrega). Con el mismo `event.created` decide
 * el rango (`rangoEvento`): se descarta si el último aplicado tenía rango
 * mayor. Mismo segundo y mismo rango → se aplica (orden de llegada); la
 * reentrega exacta ya la filtra el dedup por `event.id`.
 */
export function isOutOfOrderEvent(
  lastAppliedMs: number | undefined,
  eventCreatedMs: number | undefined,
  lastAppliedRank?: number,
  eventRank?: number,
): boolean {
  if (lastAppliedMs === undefined || eventCreatedMs === undefined) return false;
  if (lastAppliedMs !== eventCreatedMs) return lastAppliedMs > eventCreatedMs;
  return (
    lastAppliedRank !== undefined &&
    eventRank !== undefined &&
    lastAppliedRank > eventRank
  );
}

/**
 * Campos que deja en `clinicBilling` un evento aplicado, para la guarda de
 * orden de los siguientes. Vacío si el evento no trae timestamp.
 */
export function marcaEventoAplicado(
  eventCreatedMs: number | undefined,
  eventRank: number | undefined,
): { lastStripeEventMs?: number; lastStripeEventRank?: number } {
  if (eventCreatedMs === undefined) return {};
  return eventRank === undefined
    ? { lastStripeEventMs: eventCreatedMs }
    : { lastStripeEventMs: eventCreatedMs, lastStripeEventRank: eventRank };
}

/**
 * Deriva la variante de pricing a partir del price del subscription item.
 * Devuelve `undefined` si el price no es ninguno de los dos conocidos (p.ej.
 * el price antiguo durante la ventana de migración, o env vars sin configurar):
 * en ese caso el caller NO debe tocar la variante persistida.
 */
export function resolveVarianteFromPriceId(
  priceId: string | undefined,
  basePriceId: string | undefined,
  ilimitadoPriceId: string | undefined,
): "base" | "ilimitada" | undefined {
  if (!priceId) return undefined;
  if (basePriceId && priceId === basePriceId) return "base";
  if (ilimitadoPriceId && priceId === ilimitadoPriceId) return "ilimitada";
  return undefined;
}

/**
 * `true` si el price del subscription item NO es ninguno de los de
 * autoservicio, es decir, si la suscripción responde a un contrato a medida
 * negociado por ventas desde el Stripe Dashboard.
 *
 * Los `conocidos` son `STRIPE_PRICE_ID_BASE`, `STRIPE_PRICE_ID_ILIMITADO` y el
 * legacy `STRIPE_PRICE_ID` (fallback de la ventana de migración): omitir este
 * último trataría como enterprise a las clínicas aún sin migrar.
 *
 * Devolvemos `false` ante cualquier duda, porque un falso positivo sustituiría
 * el tope de autoservicio por la quantity de Stripe:
 * - sin `priceId`, no asumimos nada;
 * - si NO hay ningún price conocido configurado (env vars ausentes en un
 *   despliegue mal montado) no podemos discriminar, así que tratamos todo
 *   como autoservicio en lugar de marcar a medida a toda la base.
 */
export function esPriceAMedida(
  priceId: string | undefined,
  conocidos: Array<string | undefined>,
): boolean {
  if (!priceId) return false;
  const configurados = conocidos.filter(
    (p): p is string => p !== undefined && p !== "",
  );
  if (configurados.length === 0) return false;
  return !configurados.includes(priceId);
}

/**
 * Decide si, al pasar a `past_due`, corresponde conceder un periodo de gracia
 * nuevo (y el email de aviso). Reglas:
 *
 * - Desde `unpaid` NO: la clínica ya agotó su gracia y el cron la bloqueó;
 *   cada Smart Retry fallido posterior emite otro `invoice.payment_failed` y
 *   no debe reabrirle 7 días de operación gratis (H-4). Solo un cobro exitoso
 *   (`invoice.paid`, ver B-7) o un `subscription.updated(active)` la reactivan.
 * - Ya `past_due` con gracia corriendo NO: los reintentos no resetean el
 *   contador ni reenvían el email (H-4).
 * - En cualquier otro caso SÍ — incluido `past_due` SIN gracia, el estado roto
 *   que queda cuando el `invoice.payment_failed` se descarta por llegar fuera
 *   de orden respecto al `subscription.updated` (carrera C-1×H-5).
 */
export function shouldGrantGraceOnPastDue(
  estadoLocalPrevio: string | undefined,
  graceUntilPrevio: number | undefined,
): boolean {
  if (estadoLocalPrevio === "unpaid") return false;
  if (estadoLocalPrevio === "past_due" && graceUntilPrevio !== undefined) {
    return false;
  }
  return true;
}
