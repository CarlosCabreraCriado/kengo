/**
 * Tests unitarios para `_webhookHelpers.ts`.
 *
 * Cómo correr (manual, mientras no haya jest project para `convex/`):
 *   npx tsx convex/billing/_webhookHelpers.test.ts
 *
 * El archivo está excluido del tsconfig de convex (no se despliega).
 */

import { strict as assert } from "node:assert";
import {
  resolveInvoiceSubscriptionId,
  shouldSkipEvent,
  isForeignSubscriptionEvent,
  isOutOfOrderEvent,
  shouldGrantGraceOnPastDue,
  resolveVarianteFromPriceId,
  esPriceAMedida,
} from "./_webhookHelpers";

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("_webhookHelpers.test.ts");

// --- resolveInvoiceSubscriptionId ---

test("resolveInvoiceSubscriptionId: formato dahlia (parent.subscription_details)", () => {
  const invoice = {
    parent: { subscription_details: { subscription: "sub_dahlia" } },
  };
  assert.equal(resolveInvoiceSubscriptionId(invoice), "sub_dahlia");
});

test("resolveInvoiceSubscriptionId: formato legacy (subscription top-level)", () => {
  assert.equal(
    resolveInvoiceSubscriptionId({ subscription: "sub_legacy" }),
    "sub_legacy",
  );
});

test("resolveInvoiceSubscriptionId: prioriza el formato nuevo sobre el legacy", () => {
  const invoice = {
    subscription: "sub_old",
    parent: { subscription_details: { subscription: "sub_new" } },
  };
  assert.equal(resolveInvoiceSubscriptionId(invoice), "sub_new");
});

test("resolveInvoiceSubscriptionId: sin subscription devuelve undefined", () => {
  assert.equal(
    resolveInvoiceSubscriptionId({ parent: { subscription_details: null } }),
    undefined,
  );
  assert.equal(resolveInvoiceSubscriptionId({ parent: null }), undefined);
  assert.equal(resolveInvoiceSubscriptionId({}), undefined);
  assert.equal(resolveInvoiceSubscriptionId(null), undefined);
  assert.equal(resolveInvoiceSubscriptionId(undefined), undefined);
});

test("resolveInvoiceSubscriptionId: strings vacíos se tratan como ausencia", () => {
  assert.equal(resolveInvoiceSubscriptionId({ subscription: "" }), undefined);
  assert.equal(
    resolveInvoiceSubscriptionId({
      parent: { subscription_details: { subscription: "" } },
    }),
    undefined,
  );
});

// --- shouldSkipEvent ---

test("shouldSkipEvent: sin registro previo → no salta", () => {
  assert.equal(shouldSkipEvent(null), false);
  assert.equal(shouldSkipEvent(undefined), false);
});

test("shouldSkipEvent: registro sin procesar (a medias) → no salta (reintento)", () => {
  assert.equal(shouldSkipEvent({}), false);
  assert.equal(shouldSkipEvent({ processedAt: undefined }), false);
});

test("shouldSkipEvent: registro ya procesado con éxito → salta", () => {
  assert.equal(shouldSkipEvent({ processedAt: 1_700_000_000_000 }), true);
  assert.equal(shouldSkipEvent({ processedAt: 0 }), true);
});

// --- isForeignSubscriptionEvent (H-1) ---

test("isForeignSubscriptionEvent: sub del evento distinta de la local → true", () => {
  assert.equal(isForeignSubscriptionEvent("sub_S2", "sub_S1"), true);
});

test("isForeignSubscriptionEvent: misma sub → false", () => {
  assert.equal(isForeignSubscriptionEvent("sub_S2", "sub_S2"), false);
});

test("isForeignSubscriptionEvent: sin subId local o sin subId de evento → false", () => {
  assert.equal(isForeignSubscriptionEvent(undefined, "sub_S1"), false);
  assert.equal(isForeignSubscriptionEvent("sub_S2", undefined), false);
  assert.equal(isForeignSubscriptionEvent(undefined, undefined), false);
});

// --- isOutOfOrderEvent (H-5) ---

test("isOutOfOrderEvent: evento más antiguo que el último aplicado → true", () => {
  assert.equal(isOutOfOrderEvent(2000, 1000), true);
});

test("isOutOfOrderEvent: evento más nuevo o igual → false (estricto)", () => {
  assert.equal(isOutOfOrderEvent(1000, 2000), false);
  assert.equal(isOutOfOrderEvent(1000, 1000), false);
});

test("isOutOfOrderEvent: mismo segundo → decide el rango", () => {
  // deleted (2) ya aplicado; llega un updated (1) del mismo segundo → descartar.
  assert.equal(isOutOfOrderEvent(1000, 1000, 2, 1), true);
  // updated (1) ya aplicado; llega un deleted (2) del mismo segundo → aplicar.
  assert.equal(isOutOfOrderEvent(1000, 1000, 1, 2), false);
  // Mismo rango → orden de llegada.
  assert.equal(isOutOfOrderEvent(1000, 1000, 1, 1), false);
  // Sin rango guardado (filas previas) → comportamiento anterior.
  assert.equal(isOutOfOrderEvent(1000, 1000, undefined, 0), false);
});

test("isOutOfOrderEvent: el rango no salva a un evento de un segundo anterior", () => {
  assert.equal(isOutOfOrderEvent(2000, 1000, 0, 2), true);
});

test("isOutOfOrderEvent: sin timestamp previo o sin timestamp de evento → false", () => {
  assert.equal(isOutOfOrderEvent(undefined, 1000), false);
  assert.equal(isOutOfOrderEvent(2000, undefined), false);
});

// --- shouldGrantGraceOnPastDue (H-4 + carrera C-1×H-5) ---

test("shouldGrantGraceOnPastDue: transición desde active/trialing → concede", () => {
  assert.equal(shouldGrantGraceOnPastDue("active", undefined), true);
  assert.equal(shouldGrantGraceOnPastDue("trialing", undefined), true);
});

test("shouldGrantGraceOnPastDue: sin fila previa → concede", () => {
  assert.equal(shouldGrantGraceOnPastDue(undefined, undefined), true);
});

test("shouldGrantGraceOnPastDue: ya past_due con gracia corriendo → NO resetea (H-4)", () => {
  assert.equal(
    shouldGrantGraceOnPastDue("past_due", 1_700_000_000_000),
    false,
  );
});

test("shouldGrantGraceOnPastDue: past_due SIN gracia (payment_failed perdido por ordering) → concede", () => {
  assert.equal(shouldGrantGraceOnPastDue("past_due", undefined), true);
});

test("shouldGrantGraceOnPastDue: desde unpaid (gracia ya agotada, bloqueada por el cron) → NO reabre", () => {
  assert.equal(shouldGrantGraceOnPastDue("unpaid", undefined), false);
  assert.equal(shouldGrantGraceOnPastDue("unpaid", 1_700_000_000_000), false);
});

// --- resolveVarianteFromPriceId (pricing v2) ---

test("resolveVarianteFromPriceId: price base → 'base'", () => {
  assert.equal(
    resolveVarianteFromPriceId("price_base", "price_base", "price_ilim"),
    "base",
  );
});

test("resolveVarianteFromPriceId: price ilimitado → 'ilimitada'", () => {
  assert.equal(
    resolveVarianteFromPriceId("price_ilim", "price_base", "price_ilim"),
    "ilimitada",
  );
});

test("resolveVarianteFromPriceId: price desconocido (antiguo en migración) → undefined", () => {
  assert.equal(
    resolveVarianteFromPriceId("price_viejo", "price_base", "price_ilim"),
    undefined,
  );
});

test("resolveVarianteFromPriceId: sin priceId → undefined", () => {
  assert.equal(
    resolveVarianteFromPriceId(undefined, "price_base", "price_ilim"),
    undefined,
  );
  assert.equal(resolveVarianteFromPriceId("", "price_base", "price_ilim"), undefined);
});

test("resolveVarianteFromPriceId: env vars sin configurar → undefined (nunca falso positivo)", () => {
  assert.equal(
    resolveVarianteFromPriceId("price_base", undefined, undefined),
    undefined,
  );
  assert.equal(resolveVarianteFromPriceId("price_x", "", ""), undefined);
});

// --- esPriceAMedida ---

const CONOCIDOS = ["price_base", "price_ilim", "price_legacy"];

test("esPriceAMedida: price base → false", () => {
  assert.equal(esPriceAMedida("price_base", CONOCIDOS), false);
});

test("esPriceAMedida: price ilimitado → false", () => {
  assert.equal(esPriceAMedida("price_ilim", CONOCIDOS), false);
});

test("esPriceAMedida: price legacy (migración) → false", () => {
  assert.equal(esPriceAMedida("price_legacy", CONOCIDOS), false);
});

test("esPriceAMedida: price negociado → true", () => {
  assert.equal(esPriceAMedida("price_enterprise_myo", CONOCIDOS), true);
});

test("esPriceAMedida: sin priceId → false (no asumir enterprise por falta de datos)", () => {
  assert.equal(esPriceAMedida(undefined, CONOCIDOS), false);
  assert.equal(esPriceAMedida("", CONOCIDOS), false);
});

test("esPriceAMedida: env vars sin configurar → false (nunca falso positivo)", () => {
  // Con los tres env vacíos no se puede discriminar. Marcar "a medida" ahí
  // sustituiría el tope de 9 por la quantity en TODA la base de clínicas.
  assert.equal(esPriceAMedida("price_base", [undefined, "", undefined]), false);
  assert.equal(esPriceAMedida("price_x", []), false);
});

test("esPriceAMedida: basta un price conocido configurado para discriminar", () => {
  assert.equal(esPriceAMedida("price_base", ["price_base", undefined]), false);
  assert.equal(esPriceAMedida("price_custom", ["price_base", undefined]), true);
});
