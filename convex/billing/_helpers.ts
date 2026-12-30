/**
 * Helpers puros para la lógica de billing/suscripciones.
 * No dependen de ctx — solo cálculo sobre el número de fisios y la variante.
 *
 * Tabla de tarifas (ver docs/PLAN_STRIPE_SUSCRIPCIONES.md):
 *   Lonely (1 fisio)    →  89 € / mes · ilimitado 109 € · hasta 150 pacientes
 *   Smart  (2-4 fisios) → 249 € / mes · ilimitado 279 € · hasta 300 pacientes
 *   Medium (5-9 fisios) → 449 € / mes · ilimitado 489 € · hasta 500 pacientes
 *   +9                  → contactar ventas (enterprise)
 *
 * El límite de pacientes solo aplica a la variante "base"; la variante
 * "ilimitada" no tiene cap.
 */

import { IGIC_PORCENTAJE } from "./_taxHelpers";
import { DEFAULT_TZ } from "../_helpers/datetime";

export type PlanVariante = "base" | "ilimitada";

export interface PlanTier {
  nombre: string;
  precioBaseEur: number;
  precioIlimitadoEur: number;
  /** Pacientes vinculados máximos en variante base. */
  limitePacientes: number;
  rangoFisiosMin: number;
  rangoFisiosMax: number;
}

export const PLANES: readonly PlanTier[] = [
  {
    nombre: "Lonely",
    precioBaseEur: 89,
    precioIlimitadoEur: 109,
    limitePacientes: 150,
    rangoFisiosMin: 1,
    rangoFisiosMax: 1,
  },
  {
    nombre: "Smart",
    precioBaseEur: 249,
    precioIlimitadoEur: 279,
    limitePacientes: 300,
    rangoFisiosMin: 2,
    rangoFisiosMax: 4,
  },
  {
    nombre: "Medium",
    precioBaseEur: 449,
    precioIlimitadoEur: 489,
    limitePacientes: 500,
    rangoFisiosMin: 5,
    rangoFisiosMax: 9,
  },
] as const;

export const LIMITE_FISIOS_AUTOSERVICIO = 9;

export function planParaFisios(n: number): PlanTier | null {
  if (n < 1) return null;
  return (
    PLANES.find((p) => n >= p.rangoFisiosMin && n <= p.rangoFisiosMax) ?? null
  );
}

export function precioParaFisios(n: number, variante: PlanVariante): number {
  const plan = planParaFisios(n);
  if (!plan) return 0;
  return variante === "ilimitada"
    ? plan.precioIlimitadoEur
    : plan.precioBaseEur;
}

/**
 * Límite de pacientes vinculados para una clínica.
 * `null` = sin cap (variante ilimitada o fuera de tramos → enterprise).
 */
export function limitePacientesParaFisios(
  n: number,
  variante: PlanVariante,
): number | null {
  if (variante === "ilimitada") return null;
  return planParaFisios(n)?.limitePacientes ?? null;
}

export function requiereContactoVentas(n: number): boolean {
  return n > LIMITE_FISIOS_AUTOSERVICIO;
}

/**
 * ¿Excede la clínica el cap de pacientes de la variante base?
 * Guard compartido por `setPlanVariante` y `createCheckoutSession` para
 * impedir contratar/volver a base con más pacientes vinculados que el cap.
 * `limite === null` (enterprise, fuera de tramo) nunca excede.
 */
export function excedeCapBase(
  nFisios: number,
  nPacientes: number,
): { excede: boolean; limite: number | null } {
  const limite = limitePacientesParaFisios(nFisios, "base");
  return { excede: limite !== null && nPacientes > limite, limite };
}

/**
 * Calcula qué campos del customer de Stripe hay que corregir cuando cambia el
 * propietario de la clínica (`transferOwnership` y variantes de soporte).
 *
 * - `email`: siempre el del nuevo owner — es donde Stripe manda facturas,
 *   recibos y avisos de impago.
 * - `name`: solo si sigue siendo el del owner saliente (o está vacío).
 *   Checkout lo sobrescribe con lo que teclea quien paga (`customer_update:
 *   { name: "auto" }`), que a menudo es la razón social de la clínica y sale
 *   en la factura; pisarlo con el nombre de una persona rompería la factura.
 *   Sin `ownerAnteriorNombre` no podemos distinguir ambos casos y no se toca.
 *
 * Devuelve `null` cuando no hay nada que cambiar.
 */
export function buildCustomerOwnerPatch(
  customer: { email?: string | null; name?: string | null },
  nuevoOwner: { email: string; name: string },
  ownerAnteriorNombre: string | undefined,
): { email?: string; name?: string } | null {
  const patch: { email?: string; name?: string } = {};

  const emailActual = (customer.email ?? "").trim().toLowerCase();
  const emailNuevo = nuevoOwner.email.trim();
  if (emailNuevo !== "" && emailActual !== emailNuevo.toLowerCase()) {
    patch.email = emailNuevo;
  }

  const nombreActual = (customer.name ?? "").trim();
  const nombreNuevo = nuevoOwner.name.trim();
  const eraDelOwnerAnterior =
    ownerAnteriorNombre !== undefined &&
    nombreActual === ownerAnteriorNombre.trim();
  if (
    nombreNuevo !== "" &&
    nombreActual !== nombreNuevo &&
    (nombreActual === "" || eraDelOwnerAnterior)
  ) {
    patch.name = nombreNuevo;
  }

  return Object.keys(patch).length === 0 ? null : patch;
}

/**
 * Owner de la clínica en una fecha pasada, reconstruido desde
 * `clinicOwnershipAudit`. Sirve para atribuir tarjetas ya existentes en Stripe
 * (backfill): quien era owner cuando se adjuntó (`pm.created`) es quien la
 * aportó. Sin audit posterior a la fecha, el owner no ha cambiado desde
 * entonces y vale el actual. Si el audit que cierra el tramo no trae
 * `fromUserId` (filas antiguas), se cae al `toUserId` del audit anterior y,
 * en último término, al owner actual.
 */
export function ownerEnFecha<T extends string>(
  audits: ReadonlyArray<{ fromUserId?: T; toUserId: T; createdAt: number }>,
  ownerActual: T,
  fechaMs: number,
): T {
  const ordenados = [...audits].sort((a, b) => a.createdAt - b.createdAt);
  for (let i = 0; i < ordenados.length; i++) {
    const audit = ordenados[i];
    if (audit.createdAt > fechaMs) {
      if (audit.fromUserId !== undefined) return audit.fromUserId;
      const anterior = ordenados[i - 1];
      return anterior ? anterior.toUserId : ownerActual;
    }
  }
  return ownerActual;
}

/**
 * Método de pago que cobra: el de la subscription manda sobre el del customer.
 * `null` cuando no hay ninguno (la próxima factura fallará).
 */
export function defaultPaymentMethodDe(billing: {
  stripeSubscriptionDefaultPaymentMethodId?: string;
  stripeCustomerDefaultPaymentMethodId?: string;
}): string | null {
  return (
    billing.stripeSubscriptionDefaultPaymentMethodId ??
    billing.stripeCustomerDefaultPaymentMethodId ??
    null
  );
}

/** Id de un campo de Stripe que puede venir expandido o como string. */
export function idDeRef(
  ref: string | { id: string } | null | undefined,
): string | undefined {
  if (!ref) return undefined;
  return typeof ref === "string" ? ref : ref.id;
}

// ---------------------------------------------------------------------------
// Facturas residuales al volver a trial (incidente Muné, 2026-12)
// ---------------------------------------------------------------------------

/**
 * Estados de una sub con una factura en dunning: el trial venció sin tarjeta
 * (`missing_payment_method: "create_invoice"`) y Stripe sigue reintentando
 * el cobro de esa factura.
 */
const ESTADOS_CON_FACTURA_EN_DUNNING = new Set([
  "past_due",
  "unpaid",
  "incomplete",
]);

export function tieneFacturaEnDunning(
  status: string | null | undefined,
): boolean {
  return ESTADOS_CON_FACTURA_EN_DUNNING.has(status ?? "");
}

/**
 * Facturas que hay que anular en una sub que está (o va a volver a estar) en
 * trial. Mientras dura la prueba no se debe nada: cualquier factura `open` es
 * residual de un periodo anterior. Si se deja viva, los reintentos de Stripe
 * (Smart Retries) la cobran en cuanto el customer tiene tarjeta por defecto, y
 * al terminar el trial nuevo se cobra además el periodo siguiente → doble
 * cobro. Las `draft` no se tocan: aún no se han intentado cobrar y Stripe las
 * finaliza o descarta por su cuenta.
 */
export function facturasObsoletasEnTrial<
  T extends { id: string; status: string | null },
>(invoices: readonly T[]): T[] {
  return invoices.filter((inv) => inv.status === "open");
}

/**
 * ¿Una sub ha vuelto a trial desde un estado con factura en dunning? Pasa al
 * ampliar la prueba de una sub vencida (`extendTrialForClinic` o el Dashboard
 * de Stripe). Es la señal para anular las facturas residuales.
 */
export function vuelveATrialDesdeImpago(
  estadoAnterior: string | null | undefined,
  estadoNuevo: string | null | undefined,
): boolean {
  return estadoNuevo === "trialing" && tieneFacturaEnDunning(estadoAnterior);
}

/**
 * Un `invoice.paid` con importe mientras la clínica está en trial es anómalo:
 * durante la prueba solo se emiten facturas de 0 € (alta y cambios de trial).
 * Si aparece, casi seguro es una factura residual cobrada por reintento.
 */
export function esCobroDuranteTrial(
  estadoLocal: string | null | undefined,
  amountPaid: number,
): boolean {
  return estadoLocal === "trialing" && amountPaid > 0;
}

export interface FacturaCobrada {
  id: string;
  subscriptionId: string;
  /** Céntimos cobrados. */
  amountPaid: number;
  /** Periodo de servicio facturado (segundos Unix). */
  periodoInicio: number;
  periodoFin: number;
  /** Importe ya devuelto con notas de crédito (céntimos). */
  creditadoTrasPago: number;
}

export interface CobroSolapado {
  subscriptionId: string;
  anterior: FacturaCobrada;
  posterior: FacturaCobrada;
  diasSolapados: number;
}

const UN_DIA_S = 24 * 60 * 60;

/**
 * Busca cobros de una misma sub cuyos periodos de servicio se solapan: es la
 * huella de un doble cobro (Muné: 26 nov→26 dic y 5 dic→5 ene). Solo cuentan
 * facturas con importe que no estén ya devueltas del todo con nota de crédito.
 * Se tolera un día de solape por redondeos de Stripe en los cortes de periodo.
 * Pensado para facturas de ciclo (`subscription_cycle`/`subscription_create`):
 * las de prorrateo se solapan legítimamente y no deben pasarse aquí.
 */
export function detectarCobrosSolapados(
  facturas: readonly FacturaCobrada[],
): CobroSolapado[] {
  const porSub = new Map<string, FacturaCobrada[]>();
  for (const f of facturas) {
    if (f.amountPaid <= 0) continue;
    if (f.creditadoTrasPago >= f.amountPaid) continue;
    const lista = porSub.get(f.subscriptionId) ?? [];
    lista.push(f);
    porSub.set(f.subscriptionId, lista);
  }

  const solapados: CobroSolapado[] = [];
  for (const [subscriptionId, lista] of porSub) {
    const ordenadas = [...lista].sort(
      (a, b) => a.periodoInicio - b.periodoInicio,
    );
    for (let i = 1; i < ordenadas.length; i++) {
      const anterior = ordenadas[i - 1];
      const posterior = ordenadas[i];
      const solape = anterior.periodoFin - posterior.periodoInicio;
      if (solape > UN_DIA_S) {
        solapados.push({
          subscriptionId,
          anterior,
          posterior,
          diasSolapados: Math.round(solape / UN_DIA_S),
        });
      }
    }
  }
  return solapados;
}

export interface ResumenTarjeta {
  tipo: string;
  marca?: string;
  ultimos4?: string;
  caducaMes?: number;
  caducaAnio?: number;
}

/**
 * Campos mostrables de un PaymentMethod de Stripe. Cubre `card` y
 * `sepa_debit`; para el resto solo queda el tipo.
 */
export function resumenTarjeta(pm: {
  type: string;
  card?: {
    brand?: string;
    last4?: string;
    exp_month?: number;
    exp_year?: number;
  } | null;
  sepa_debit?: { last4?: string | null } | null;
}): ResumenTarjeta {
  if (pm.card) {
    return {
      tipo: pm.type,
      marca: pm.card.brand,
      ultimos4: pm.card.last4,
      caducaMes: pm.card.exp_month,
      caducaAnio: pm.card.exp_year,
    };
  }
  if (pm.sepa_debit?.last4) {
    return { tipo: pm.type, marca: "SEPA", ultimos4: pm.sepa_debit.last4 };
  }
  return { tipo: pm.type };
}

/** Estados en los que no hay cobros que perder si desaparece la tarjeta. */
const ESTADOS_SIN_COBRO = new Set([
  "canceled",
  "none",
  "incomplete",
  "enterprise_pending",
]);

/**
 * Al retirarse un PM: ¿hay que sellar `metodoPagoPendienteDesde`? Solo si era
 * el que cobraba y la suscripción sigue viva (trialing/active/past_due/unpaid).
 */
export function debeMarcarPendiente(args: {
  pmRetirado: string;
  defaultActual: string | null;
  estadoLocal: string | undefined;
}): boolean {
  if (args.defaultActual !== args.pmRetirado) return false;
  return !ESTADOS_SIN_COBRO.has(args.estadoLocal ?? "none");
}

// ---------------------------------------------------------------------------
// Texto informativo del Checkout
// ---------------------------------------------------------------------------

/**
 * Etiqueta de plan que se muestra en factura (custom field del customer) y
 * en el texto del Checkout. "Tu plan Kengo" es el fallback fuera de tramos,
 * que en la práctica no llega a Checkout (el CTA está oculto con >9 fisios).
 */
export function tierLabel(
  tier: PlanTier | null,
  variante: PlanVariante,
  esAMedida: boolean,
): string {
  if (esAMedida) return "Plan a medida";
  if (!tier) return "Tu plan Kengo";
  return variante === "ilimitada"
    ? `Plan ${tier.nombre} Ilimitado`
    : `Plan ${tier.nombre}`;
}

/**
 * Importe en euros con formato español: "249 €" si es entero, "266,43 €" si
 * lleva céntimos. `Intl` pone un espacio no separable (U+00A0) antes del
 * símbolo; se respeta porque el texto no debe partirse ahí.
 */
export function formatEur(n: number): string {
  const entero = Number.isInteger(n);
  return new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: entero ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/** Total mensual con IGIC redondeado a céntimos: 249 → 266.43. */
export function totalConIgic(baseEur: number): number {
  return Math.round(baseEur * (100 + IGIC_PORCENTAJE)) / 100;
}

/**
 * "9 de octubre de 2026". La zona horaria va explícita porque Convex corre en
 * UTC y un `trial_end` a las 23:30 en Madrid caería en el día siguiente.
 */
export function formatFechaLargaEs(
  ms: number,
  tz: string = DEFAULT_TZ,
): string {
  return new Date(ms).toLocaleDateString("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: tz,
  });
}

/** Límite documentado por Stripe para `custom_text.*.message`. */
export const CHECKOUT_CUSTOM_TEXT_MAX = 1200;

export interface CheckoutSubmitMessageInput {
  /**
   * `create_subscription`: sin sub viva, el primer cargo sale al confirmar.
   * `attach_pm_end_trial`: la S1 sigue en trial; el cargo sale en `trialEndMs`.
   * (El literal conserva el nombre histórico porque viaja en metadata de
   * sesiones en vuelo.)
   */
  accion: "create_subscription" | "attach_pm_end_trial";
  planLabel: string;
  /** Base mensual sin impuestos. `null` = contrato a medida sin preview. */
  importeMensualEur: number | null;
  /** Fin del trial en ms; solo aplica con `attach_pm_end_trial`. */
  trialEndMs?: number;
}

/**
 * Texto para `custom_text.submit.message` del Checkout. En `mode: 'setup'`
 * Stripe no pinta ningún importe, así que este párrafo es lo único que le
 * dice al cliente qué va a pagar, con qué impuesto y cuándo. Texto plano
 * (Stripe no interpreta Markdown) y como máximo 1200 caracteres.
 *
 * El impuesto no se puede cerrar aquí: depende del código postal que el
 * cliente teclea en esta misma página, por eso se enuncian los dos casos.
 */
export function buildCheckoutSubmitMessage(
  input: CheckoutSubmitMessageInput,
): string {
  const { accion, planLabel, importeMensualEur, trialEndMs } = input;

  const partes: string[] = [];

  if (importeMensualEur !== null) {
    partes.push(
      `${planLabel}: ${formatEur(importeMensualEur)} al mes, sin impuestos.`,
    );
    partes.push(
      `Los impuestos dependen de la dirección fiscal que indiques aquí: clínica en Canarias, +${IGIC_PORCENTAJE} % de IGIC (${formatEur(totalConIgic(importeMensualEur))} al mes); resto de España, UE y otros países, sin cuota de impuesto en la factura por inversión del sujeto pasivo.`,
    );
  } else {
    partes.push(`${planLabel}: el importe pactado aparecerá en tu factura.`);
    partes.push(
      `Los impuestos dependen de la dirección fiscal que indiques aquí: clínica en Canarias, +${IGIC_PORCENTAJE} % de IGIC; resto de España, UE y otros países, sin cuota de impuesto en la factura por inversión del sujeto pasivo.`,
    );
  }

  partes.push("En esta página no se cobra nada: solo se guarda tu tarjeta.");

  if (accion === "create_subscription") {
    partes.push(
      "El primer cargo se realiza hoy mismo, en cuanto confirmes, y después cada mes en la misma fecha. Puedes cancelar cuando quieras desde Kengo.",
    );
  } else if (trialEndMs !== undefined) {
    partes.push(
      `Tu periodo de prueba continúa hasta el ${formatFechaLargaEs(trialEndMs)}: ese día se realizará el primer cargo y después uno cada mes. Puedes cancelar antes desde Kengo sin coste.`,
    );
  } else {
    partes.push(
      "Tu periodo de prueba continúa: el primer cargo se realizará cuando termine y después uno cada mes. Puedes cancelar antes desde Kengo sin coste.",
    );
  }

  const msg = partes.join(" ");
  return msg.length > CHECKOUT_CUSTOM_TEXT_MAX
    ? `${msg.slice(0, CHECKOUT_CUSTOM_TEXT_MAX - 1)}…`
    : msg;
}
