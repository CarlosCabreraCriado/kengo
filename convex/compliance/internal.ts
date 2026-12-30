/**
 * Mantenimiento diario. Punto de entrada del cron diario
 * (`crons.ts:daily-maintenance` a las 03:00 UTC).
 *
 * Tras Fase 5 (drop legacy), este archivo solo contiene las mutations del
 * cron; las funciones legacy de cumplimiento (`processCompliance`,
 * `recalculateClinicMetrics`, `calculateDailyCompliance`) se eliminaron.
 *
 * Pasos (en este orden):
 *  - Reparar cadenas de versiones de planes rotas (predecesor `modificado`
 *    cuyo sucesor ya no existe o está cancelado). Va primero para que un
 *    plan restaurado a `activo` entre en el sync del aggregate y en los
 *    snapshots de la misma noche.
 *  - Expirar planes vencidos.
 *  - Sincronizar `patientsWithActivePlanByClinic` con `isPlanEnCurso`.
 *  - Procesar rollups stale (semanales y mensuales).
 *  - Recompute snapshots (paciente + clínica).
 *  - Recompute exerciseUsageRollup del mes en curso.
 *  - Reglas diarias de alertas (Fase 4).
 *
 * Arquitectura: cada paso corre en su PROPIA transacción, encadenada con
 * `ctx.scheduler.runAfter(0, runMaintenanceStep, { step: n+1 })`. Antes
 * todos los pasos se ejecutaban dentro de una única mutation vía
 * `ctx.runMutation`, y cualquier fallo de un paso (límite de lecturas /
 * escrituras por transacción, tiempo de ejecución, conflicto OCC) hacía
 * rollback de TODO el mantenimiento — incluido el sweep del aggregate — de
 * forma silenciosa. Consecuencia observada en producción: pacientes con plan
 * "empieza mañana" nunca entraban en el aggregate, el cron de materialización
 * no les creaba días `fallido` y su adherencia quedaba clavada en 100 %.
 *
 * Reglas del encadenado:
 *  - Un paso puede devolver `cursor` para pedir que se le vuelva a invocar
 *    (batching por cursor). Los pasos pesados paginan internamente.
 *  - Si un paso lanza, se reintenta el MISMO lote (mismo cursor) hasta
 *    `MAX_INTENTOS_POR_LOTE` veces con una espera creciente; solo tras el
 *    último fallo se registra con `console.error` y se continúa con el
 *    siguiente paso. Así un conflicto OCC o un fallo transitorio no descarta
 *    el lote ni los que quedaban por detrás.
 *  - `ctx.runMutation` ejecuta el paso como sub-transacción: si lanza, sus
 *    escrituras se descartan y el orquestador (que casi no lee) sobrevive
 *    para programar el siguiente paso.
 */

import { v } from "convex/values";
import { internalMutation } from "../_helpers/mutationWithTriggers";
import { internal } from "../_generated/api";
import { MutationCtx } from "../_generated/server";

const STEPS = [
  "repairPlanChains",
  "expirePlans",
  "syncActivePatients",
  "weeklyRollups",
  "monthlyRollups",
  "patientSnapshots",
  "clinicSnapshots",
  "exerciseUsage",
  "alerts",
] as const;

type Step = (typeof STEPS)[number];

/** Resultado común de cada paso: `cursor` presente ⇒ quedan lotes. */
export interface MaintenanceStepResult {
  procesados: number;
  cursor?: string;
}

/**
 * Salvaguarda contra bucles: nº máximo de lotes por paso en una misma
 * ejecución del mantenimiento. Muy por encima de lo que necesita cualquier
 * paso real (≈ 100 pares por lote).
 */
const MAX_BATCHES_PER_STEP = 500;

/** Intentos por lote antes de dar el paso por fallido y seguir con el siguiente. */
export const MAX_INTENTOS_POR_LOTE = 3;

/** Espera base entre reintentos de un lote fallido (se multiplica por el intento). */
const ESPERA_REINTENTO_MS = 5_000;

export interface LlamadaMantenimiento {
  step: number;
  cursor?: string;
  batch?: number;
  intento?: number;
}

/**
 * Decide la siguiente invocación de `runMaintenanceStep` a partir del
 * resultado del lote actual. Pura para poder testearla.
 *
 * - `ok` con cursor → mismo paso, siguiente lote (salvo tope de lotes).
 * - `ok` sin cursor → paso siguiente.
 * - `error` → mismo paso, mismo cursor y lote, `intento + 1`, mientras queden
 *   intentos; si no, paso siguiente.
 */
export function siguienteLlamadaMantenimiento(
  actual: LlamadaMantenimiento,
  resultado: { ok: true; cursor?: string } | { ok: false },
): { llamada: LlamadaMantenimiento; esperaMs: number; motivo: string } {
  const batch = actual.batch ?? 0;
  const intento = actual.intento ?? 0;
  const siguientePaso = { llamada: { step: actual.step + 1 }, esperaMs: 0 };

  if (!resultado.ok) {
    if (intento + 1 < MAX_INTENTOS_POR_LOTE) {
      return {
        llamada: {
          step: actual.step,
          cursor: actual.cursor,
          batch,
          intento: intento + 1,
        },
        esperaMs: ESPERA_REINTENTO_MS * (intento + 1),
        motivo: "reintento",
      };
    }
    return { ...siguientePaso, motivo: "agotados-intentos" };
  }

  if (resultado.cursor) {
    if (batch + 1 >= MAX_BATCHES_PER_STEP) {
      return { ...siguientePaso, motivo: "tope-lotes" };
    }
    return {
      llamada: {
        step: actual.step,
        cursor: resultado.cursor,
        batch: batch + 1,
      },
      esperaMs: 0,
      motivo: "siguiente-lote",
    };
  }
  return { ...siguientePaso, motivo: "fin-paso" };
}

export const dailyMaintenance = internalMutation({
  args: {},
  handler: async (ctx): Promise<void> => {
    console.log(`[maintenance] inicio (${STEPS.length} pasos)`);
    await ctx.scheduler.runAfter(
      0,
      internal.compliance.internal.runMaintenanceStep,
      { step: 0 },
    );
  },
});

export const runMaintenanceStep = internalMutation({
  args: {
    step: v.number(),
    cursor: v.optional(v.string()),
    batch: v.optional(v.number()),
    intento: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<void> => {
    const name = STEPS[args.step];
    if (!name) {
      console.log("[maintenance] fin");
      return;
    }
    const batch = args.batch ?? 0;
    const intento = args.intento ?? 0;

    let resultado: { ok: true; cursor?: string } | { ok: false };
    try {
      const res = await runStep(ctx, name, args.cursor);
      resultado = { ok: true, cursor: res.cursor };
      console.log(
        `[maintenance:${name}] lote=${batch} procesados=${res.procesados}` +
          (res.cursor ? " (continúa)" : ""),
      );
    } catch (err) {
      resultado = { ok: false };
      const ultimo = intento + 1 >= MAX_INTENTOS_POR_LOTE;
      const msg =
        `[maintenance:${name}] lote=${batch} intento=${intento + 1}/${MAX_INTENTOS_POR_LOTE} ERROR` +
        (ultimo
          ? " — se continúa con el siguiente paso"
          : " — se reintenta el mismo lote");
      if (ultimo) console.error(msg, err);
      else console.warn(msg, err);
    }

    const { llamada, esperaMs, motivo } = siguienteLlamadaMantenimiento(
      { step: args.step, cursor: args.cursor, batch, intento },
      resultado,
    );
    if (motivo === "tope-lotes") {
      console.error(
        `[maintenance:${name}] alcanzado MAX_BATCHES_PER_STEP=${MAX_BATCHES_PER_STEP}; se aborta el paso`,
      );
    }
    await ctx.scheduler.runAfter(
      esperaMs,
      internal.compliance.internal.runMaintenanceStep,
      llamada,
    );
  },
});

async function runStep(
  ctx: MutationCtx,
  step: Step,
  cursor: string | undefined,
): Promise<MaintenanceStepResult> {
  switch (step) {
    case "repairPlanChains":
      return await ctx.runMutation(
        internal.plans.internal.repairBrokenPlanChains,
        { cursor },
      );
    case "expirePlans":
      return await ctx.runMutation(internal.plans.internal.expireOverduePlans, {
        cursor,
      });
    case "syncActivePatients":
      return await ctx.runMutation(
        internal.snapshots.internal.syncActivePatientsAllClinics,
        { cursor },
      );
    case "weeklyRollups":
      return await ctx.runMutation(
        internal.rollups.internal.processStaleWeeklyRollups,
        {},
      );
    case "monthlyRollups":
      return await ctx.runMutation(
        internal.rollups.internal.processStaleMonthlyRollups,
        {},
      );
    case "patientSnapshots":
      return await ctx.runMutation(
        internal.snapshots.internal.recomputeAllPatients,
        { cursor },
      );
    case "clinicSnapshots":
      return await ctx.runMutation(
        internal.snapshots.internal.recomputeAllClinics,
        {},
      );
    case "exerciseUsage":
      return await ctx.runMutation(
        internal.snapshots.internal.recomputeExerciseUsage,
        { cursor },
      );
    case "alerts": {
      const res = await ctx.runMutation(
        internal.alerts.internal.runDailyAlertRules,
        { cursor },
      );
      return { procesados: res.generadas, cursor: res.cursor };
    }
  }
}
