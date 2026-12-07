/**
 * Cadenas de versiones de planes.
 *
 * `plans.mutations.version` enlaza un plan viejo (`estado="modificado"`,
 * `planSucesor=nuevo`) con su versión nueva (`planAnterior=viejo`).
 *
 * Regla (2026-12): eliminar una versión elimina el PLAN ENTERO; un predecesor
 * nunca se resucita. Antes, borrar o cancelar la v2 devolvía la v1 a `activo`
 * con su fechaFin original, y el plan "eliminado" seguía contando ejercicios
 * esperados y apareciendo al paciente (caso Javier, Fase 1, 24-nov-2026).
 *
 *   - Sucesor `cancelado`: cadena SANA. El predecesor sigue `modificado` con
 *     su ventana real (ya recortada por `version()`) y el historial se ve a
 *     través del sucesor cancelado.
 *   - Sucesor borrado físicamente (o predecesor sin `planSucesor`): el
 *     predecesor se CIERRA como `cancelado` con `fechaCierre`, salvo que haya
 *     un heredero al que re-enlazar.
 *
 * Lo usan `plans.mutations.remove` y el paso nocturno
 * `plans.internal.repairBrokenPlanChains`. `classifyChain` y
 * `computeClosedPredecessorPatch` son puras (`planChainRepair.test.ts`).
 */

import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { addDaysToYMD } from "./datetime";
import { _syncPatientActiveStateInClinic } from "../snapshots/internal";
import {
  recomputeAggregatesAndCheckAutoCloseImpl,
  repairSessionCounts,
} from "../sessions/internal";

type AnyCtx = QueryCtx | MutationCtx;

export type MotivoCadenaRota = "sin_sucesor" | "sucesor_inexistente";

/**
 * Clasifica el estado de la cadena de un plan `modificado`. Devuelve `null`
 * cuando la cadena está sana (o el plan no es una versión histórica). Un
 * sucesor `cancelado` es un final válido: el plan entero se eliminó.
 */
export function classifyChain(
  pred: Pick<Doc<"plans">, "estado" | "planSucesor">,
  sucesor: Pick<Doc<"plans">, "estado"> | null,
): MotivoCadenaRota | null {
  if (pred.estado !== "modificado") return null;
  if (!pred.planSucesor) return "sin_sucesor";
  if (!sucesor) return "sucesor_inexistente";
  return null;
}

export interface ClosedPredecessorPatch {
  estado: "cancelado";
  fechaCierre: string;
  planSucesor: undefined;
  fechaFinPreVersion: undefined;
}

/**
 * Patch que cierra un predecesor `modificado` cuya versión sucesora ya no
 * existe. `today` en la TZ del paciente. Conserva su `fechaFin` (la ventana
 * real que le dejó `version()`) y fija `fechaCierre = min(fechaFin+1, hoy)`:
 * sus días pasados siguen contando tal como los vivió el paciente y no vuelve
 * a contar nunca más. No se restaura `fechaFinPreVersion`: eso resucitaba
 * planes que el fisio había eliminado.
 */
export function computeClosedPredecessorPatch(
  pred: Pick<Doc<"plans">, "fechaFin">,
  today: string,
): ClosedPredecessorPatch {
  const trasFin = pred.fechaFin ? addDaysToYMD(pred.fechaFin, 1) : today;
  return {
    estado: "cancelado",
    fechaCierre: trasFin < today ? trasFin : today,
    planSucesor: undefined,
    fechaFinPreVersion: undefined,
  };
}

/**
 * Busca un "heredero" del sucesor desaparecido: un plan del mismo paciente
 * cuyo `planAnterior` apunta a él (cadena p1→p2→p3 donde p2 se borró fuera
 * de la app). Si existe, la cadena se repara re-enlazando p1→p3 en vez de
 * restaurar p1. No hay índice por `planAnterior`; el volumen de planes por
 * paciente es de decenas, así que `by_pacienteId` basta.
 */
export async function findHeir(
  ctx: AnyCtx,
  pacienteId: Id<"users">,
  missingSucesorId: Id<"plans">,
): Promise<Doc<"plans"> | null> {
  const planes = await ctx.db
    .query("plans")
    .withIndex("by_pacienteId", (q) => q.eq("pacienteId", pacienteId))
    .collect();
  return (
    planes.find(
      (p) => p.planAnterior === missingSucesorId && p.estado !== "cancelado",
    ) ?? null
  );
}

export interface RepairOutcome {
  planId: Id<"plans">;
  pacienteId: Id<"users">;
  clinicId: Id<"clinics">;
  motivo: MotivoCadenaRota;
  accion: "cerrado" | "relinkeado";
  antes: Record<string, unknown>;
  despues: Record<string, unknown>;
}

function snapshotPlan(p: Doc<"plans">): Record<string, unknown> {
  return {
    estado: p.estado,
    fechaInicio: p.fechaInicio ?? null,
    fechaFin: p.fechaFin ?? null,
    planSucesor: p.planSucesor ?? null,
    fechaFinPreVersion: p.fechaFinPreVersion,
    fechaCierre: p.fechaCierre ?? null,
  };
}

/**
 * Repara una cadena rota: re-enlaza con el heredero si existe o, si no,
 * CIERRA el predecesor (nunca lo reactiva). Con `apply=false` solo calcula
 * (dry-run). Con `apply=true` escribe el patch y una fila en `dataRepairAudit` (upsert
 * idempotente por `(migracion, planId)`, conservando el `antes` de la primera
 * pasada). NO sincroniza aggregates ni recomputa rollups: el caller debe
 * invocar `afterPlanChainChange` después.
 */
export async function repairBrokenChain(
  ctx: MutationCtx,
  pred: Doc<"plans">,
  opts: {
    today: string;
    motivo: MotivoCadenaRota;
    apply: boolean;
    migracion: string;
  },
): Promise<RepairOutcome> {
  const antes = snapshotPlan(pred);
  const heir =
    opts.motivo === "sucesor_inexistente" && pred.planSucesor
      ? await findHeir(ctx, pred.pacienteId, pred.planSucesor)
      : null;

  let accion: RepairOutcome["accion"];
  let despues: Record<string, unknown>;

  if (heir) {
    accion = "relinkeado";
    despues = { ...antes, planSucesor: heir._id };
    if (opts.apply) {
      await ctx.db.patch(pred._id, { planSucesor: heir._id });
      await ctx.db.patch(heir._id, { planAnterior: pred._id });
    }
  } else {
    accion = "cerrado";
    const patch = computeClosedPredecessorPatch(pred, opts.today);
    despues = {
      ...antes,
      estado: patch.estado,
      fechaCierre: patch.fechaCierre,
      planSucesor: null,
      fechaFinPreVersion: undefined,
    };
    if (opts.apply) {
      await ctx.db.patch(pred._id, patch);
    }
  }

  if (opts.apply) {
    const existing = await ctx.db
      .query("dataRepairAudit")
      .withIndex("by_migracion_planId", (q) =>
        q.eq("migracion", opts.migracion).eq("planId", pred._id),
      )
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        despues: JSON.stringify(despues),
      });
    } else {
      await ctx.db.insert("dataRepairAudit", {
        migracion: opts.migracion,
        planId: pred._id,
        pacienteId: pred.pacienteId,
        clinicId: pred.clinicId,
        fecha: opts.today,
        antes: JSON.stringify(antes),
        despues: JSON.stringify(despues),
        createdAt: Date.now(),
      });
    }
  }

  return {
    planId: pred._id,
    pacienteId: pred.pacienteId,
    clinicId: pred.clinicId,
    motivo: opts.motivo,
    accion,
    antes,
    despues,
  };
}

/** Días hacia atrás que merece la pena recomputar (alineado con la ventana
 * máxima de reconstrucción virtual de rollups). */
const MAX_RECOMPUTE_DAYS = 62;

/**
 * Efectos derivados tras cambiar `estado`/fechas de un plan o su cadena de
 * versiones:
 *   1. Sincroniza `patientsWithActivePlanByClinic`.
 *   2. Refresca HOY: las sesiones del día (una por clínica) y el rollup. Una
 *      sesión abierta puede auto-cerrarse como completada si lo ya hecho
 *      satisface los planes que siguen contando; una ya cerrada recalcula
 *      conteos y `estado` (p.ej. completada_parcial → completada al cerrar
 *      el plan que faltaba).
 *   3. Si `recomputeDesde` llega, encola el recompute de los días pasados
 *      `[max(recomputeDesde, hoy-62), ayer]` en lotes (`recomputePlanRange`).
 *      Cerrar un plan NO lo necesita (solo cambia hoy en adelante); sí borrar
 *      físicamente un plan que ya figuraba en rollups pasados.
 */
export async function afterPlanChainChange(
  ctx: MutationCtx,
  args: {
    pacienteId: Id<"users">;
    clinicId: Id<"clinics">;
    today: string;
    recomputeDesde?: string;
  },
): Promise<void> {
  await _syncPatientActiveStateInClinic(ctx, args.pacienteId, args.clinicId);

  const sesionesHoy = await ctx.db
    .query("sessions")
    .withIndex("by_pacienteId_fecha", (q) =>
      q.eq("pacienteId", args.pacienteId).eq("fecha", args.today),
    )
    .collect();
  for (const sesion of sesionesHoy) {
    if (sesion.estado === "en_curso") {
      // Recomputa también el rollup del día (o lo hace el auto-cierre).
      await recomputeAggregatesAndCheckAutoCloseImpl(ctx, sesion._id);
    } else {
      await repairSessionCounts(ctx, sesion);
    }
  }
  await ctx.runMutation(internal.rollups.internal.recomputeDayAndPropagate, {
    pacienteId: args.pacienteId,
    fecha: args.today,
  });

  if (args.recomputeDesde) {
    const suelo = addDaysToYMD(args.today, -MAX_RECOMPUTE_DAYS);
    const desde =
      args.recomputeDesde > suelo ? args.recomputeDesde : suelo;
    const hasta = addDaysToYMD(args.today, -1);
    if (desde <= hasta) {
      await ctx.scheduler.runAfter(
        0,
        internal.plans.internal.recomputePlanRange,
        { pacienteId: args.pacienteId, desde, hasta },
      );
    }
  }
}
