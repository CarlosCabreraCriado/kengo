/**
 * Reparación: ejercicios esperados inflados por planes resucitados o
 * completados antes de tiempo ("12 de 20 ejercicios").
 *
 * Contexto (2026-12): el timeline del fisio mostraba días con más ejercicios
 * esperados de los que tenía el plan del paciente. Dos causas, ya corregidas
 * en código (`planCuentaEnFecha` + `fechaCierre`, `plans.remove` sin
 * restauración):
 *
 *   (a) `plans.remove` sobre una versión v2+ cancelaba la v2 y devolvía la v1
 *       a `activo` con su fechaFin original. El plan "eliminado" seguía
 *       contando (caso Javier: Fase 1 v1, 8 ejercicios/día del 24-nov al
 *       5-dic). Aquí se deshace: la v1 vuelve a `modificado` con su ventana
 *       real y la v2 cancelada recibe `fechaCierre` = día del borrado. Si la
 *       v2 ya no existe, la v1 se cierra como cancelada tras su ventana real.
 *       Se omiten las cadenas que se volvieron a versionar después.
 *   (b) Planes `completado` a mano con `fechaFin` futura: seguían sumando
 *       esperados hasta su fechaFin. Se les fija `fechaCierre` = override o
 *       día siguiente a su última ejecución; sin datos se omiten (pasar un
 *       override acordado con el fisio).
 *
 * Después se recalculan, por paciente, rollups diarios (con días stale
 * semanales/mensuales) y sesiones desde el primer día afectado hasta hoy.
 *
 * Ejecución (desde la raíz; en self-hosted todo va contra PRODUCCIÓN, y SOLO
 * después de desplegar el código nuevo: el cron antiguo volvería a restaurar):
 *   0. Backup: npx convex export --path ./backups/kengo-prod-pre-plan-closures-<fecha>.zip
 *   1. Informe (solo lectura):
 *        npx convex run migrations/repairPlanClosures:report
 *   2. Dry-run (modo por defecto, sin escrituras):
 *        npx convex run migrations/repairPlanClosures:run '{"overrides":{"kx7…":"2026-11-20"}}'
 *   3. Aplicar a planes concretos:
 *        npx convex run migrations/repairPlanClosures:run '{"apply":true,"planIds":["kx7…"]}'
 *   4. Tras drenar los recálculos encolados, snapshots y rollups stale:
 *        npx convex run migrations/repairPlanClosures:refrescarSnapshots '{"pacienteIds":["mn7…"]}'
 *        npx convex run rollups/internal:processStaleWeeklyRollups '{"batchSize":100}'
 *        npx convex run rollups/internal:processStaleMonthlyRollups '{"batchSize":100}'
 *   5. Verificar:
 *        npx convex run migrations/repairPlanClosures:inspect '{"pacienteId":"mn7…","desde":"2026-11-18","hasta":"2026-12-07"}'
 *      `report` debe quedar sin propuestas.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../_helpers/mutationWithTriggers";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { getCurrentDateInTz } from "../_helpers/datetime";
import { TzCache } from "../_helpers/patientTz";
import {
  computeReversionRestauracion,
  FuenteFechaCierre,
  inferirFechaCierreCompletado,
  PatchPredecesor,
  primerDiaAfectadoRestauracion,
  SnapshotAuditoria,
} from "../_helpers/planClosureRepair";
import { _syncPatientActiveStateInClinic } from "../snapshots/internal";

export const MIGRACION = "repairPlanClosures/2026-12";
const MIGRACION_REMOVE = "plans.remove";
const YMD = /^\d{4}-\d{2}-\d{2}$/;

type Ctx = QueryCtx | MutationCtx;

interface Filtros {
  planIds?: string[];
  excluir?: string[];
  overrides?: Record<string, string>;
}

interface PropuestaBase {
  planId: Id<"plans">;
  titulo: string;
  pacienteId: Id<"users">;
  clinicId: Id<"clinics">;
  today: string;
  /** Primer día cuyos rollups/sesiones cambian. Se recalcula hasta hoy. */
  recomputeDesde: string;
  actual: Record<string, unknown>;
}

interface PropuestaRestauracion extends PropuestaBase {
  caso: "a_restauracion";
  auditId: Id<"dataRepairAudit">;
  patch: PatchPredecesor;
  sucesor: {
    planId: Id<"plans">;
    estado: string | null;
    fechaCierrePropuesta: string | null;
  };
  /** Lo verá desaparecer el paciente hoy (el predecesor sigue `activo`). */
  visibleHoyParaPaciente: boolean;
  /** Ejecuciones completadas del predecesor fuera de su ventana real:
   *  pasan a extras o se emparejan por ejercicio con otro plan. */
  ejecucionesFueraDeVentana: number;
}

interface PropuestaCompletado extends PropuestaBase {
  caso: "b_completado";
  fechaCierre: string;
  fuente: FuenteFechaCierre;
}

type Propuesta = PropuestaRestauracion | PropuestaCompletado;

interface Omitido {
  planId: string;
  caso: Propuesta["caso"];
  motivo: string;
}

function snapshot(p: Doc<"plans">): Record<string, unknown> {
  return {
    estado: p.estado,
    fechaInicio: p.fechaInicio ?? null,
    fechaFin: p.fechaFin ?? null,
    planSucesor: p.planSucesor ?? null,
    fechaFinPreVersion: p.fechaFinPreVersion,
    fechaCierre: p.fechaCierre ?? null,
  };
}

function incluido(planId: string, f: Filtros): boolean {
  if (f.excluir?.includes(planId)) return false;
  if (f.planIds && f.planIds.length > 0) return f.planIds.includes(planId);
  return true;
}

async function analizar(
  ctx: Ctx,
  f: Filtros,
): Promise<{ propuestas: Propuesta[]; omitidos: Omitido[] }> {
  for (const [planId, fecha] of Object.entries(f.overrides ?? {})) {
    if (!YMD.test(fecha)) {
      throw new Error(`override inválido para ${planId}: "${fecha}" (YYYY-MM-DD)`);
    }
  }
  const tzCache = new TzCache(ctx);
  const propuestas: Propuesta[] = [];
  const omitidos: Omitido[] = [];
  const tocadosEnA = new Set<string>();

  // ── (a) Restauraciones de plans.remove ──
  const auditorias = await ctx.db
    .query("dataRepairAudit")
    .withIndex("by_migracion_planId", (q) => q.eq("migracion", MIGRACION_REMOVE))
    .collect();
  for (const audit of auditorias) {
    if (!audit.planId) continue;
    // Solo las RESTAURACIONES del código antiguo (el predecesor volvió a
    // activo/completado). Desde 2026-12 `plans.remove` también audita con
    // esta clave, pero para CERRAR el predecesor: eso no se toca.
    const despues = JSON.parse(audit.despues) as { estado?: string };
    if (despues.estado !== "activo" && despues.estado !== "completado") continue;
    const predId = audit.planId;
    tocadosEnA.add(predId);
    if (!incluido(predId, f)) continue;
    const omitir = (motivo: string) =>
      omitidos.push({ planId: predId, caso: "a_restauracion", motivo });

    const pred = await ctx.db.get(predId);
    if (!pred) {
      omitir("el predecesor ya no existe");
      continue;
    }
    const antes = JSON.parse(audit.antes) as SnapshotAuditoria;
    if (pred.estado === "modificado" || pred.planSucesor) {
      omitir("la cadena se volvió a versionar o ya está reparada");
      continue;
    }
    const sucesorId = antes.planSucesor as Id<"plans"> | null | undefined;
    const sucesor = sucesorId ? await ctx.db.get(sucesorId) : null;
    const patch = computeReversionRestauracion(antes, !!sucesor);
    const desde = primerDiaAfectadoRestauracion(antes);
    if (!patch || !desde) {
      omitir("el `antes` auditado no describe una restauración reparable");
      continue;
    }
    if (
      patch.tipo === "cerrar" &&
      pred.estado === "cancelado" &&
      pred.fechaCierre === patch.fechaCierre &&
      pred.fechaFin === patch.fechaFin
    ) {
      omitir("ya está reparada");
      continue;
    }
    const today = getCurrentDateInTz(await tzCache.get(pred.pacienteId));

    const ejecuciones = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_planId", (q) => q.eq("planId", pred._id))
      .collect();
    const fueraDeVentana = ejecuciones.filter(
      (e) => e.completado && e.fecha !== undefined && e.fecha >= desde,
    ).length;

    propuestas.push({
      caso: "a_restauracion",
      auditId: audit._id,
      planId: pred._id,
      titulo: pred.titulo,
      pacienteId: pred.pacienteId,
      clinicId: pred.clinicId,
      today,
      recomputeDesde: desde,
      actual: snapshot(pred),
      patch,
      sucesor: {
        planId: sucesorId!,
        estado: sucesor?.estado ?? null,
        fechaCierrePropuesta:
          sucesor && sucesor.estado === "cancelado" && !sucesor.fechaCierre
            ? audit.fecha
            : null,
      },
      visibleHoyParaPaciente: pred.estado === "activo",
      ejecucionesFueraDeVentana: fueraDeVentana,
    });
  }

  // ── (b) Completados antes de tiempo ──
  const completados = await ctx.db
    .query("plans")
    .withIndex("by_estado", (q) => q.eq("estado", "completado"))
    .collect();
  for (const plan of completados) {
    if (plan.fechaCierre !== undefined || !plan.fechaFin) continue;
    if (tocadosEnA.has(plan._id) || !incluido(plan._id, f)) continue;
    const today = getCurrentDateInTz(await tzCache.get(plan.pacienteId));
    if (plan.fechaFin < today) continue; // terminó de forma natural

    const ejecuciones = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_planId", (q) => q.eq("planId", plan._id))
      .collect();
    let ultimaActividad: string | undefined;
    for (const e of ejecuciones) {
      if (!e.completado || !e.fecha) continue;
      if (!ultimaActividad || e.fecha > ultimaActividad) ultimaActividad = e.fecha;
    }
    const cierre = inferirFechaCierreCompletado({
      fechaInicio: plan.fechaInicio,
      today,
      override: f.overrides?.[plan._id],
      ultimaActividad,
    });
    if (!cierre) {
      omitidos.push({
        planId: plan._id,
        caso: "b_completado",
        motivo: "sin ejecuciones: pasar un override con la fecha de cierre",
      });
      continue;
    }
    propuestas.push({
      caso: "b_completado",
      planId: plan._id,
      titulo: plan.titulo,
      pacienteId: plan.pacienteId,
      clinicId: plan.clinicId,
      today,
      recomputeDesde: cierre.fechaCierre,
      actual: snapshot(plan),
      fechaCierre: cierre.fechaCierre,
      fuente: cierre.fuente,
    });
  }

  return { propuestas, omitidos };
}

const filtrosArgs = {
  planIds: v.optional(v.array(v.string())),
  excluir: v.optional(v.array(v.string())),
  overrides: v.optional(v.record(v.string(), v.string())),
};

/** Informe de solo lectura. */
export const report = internalQuery({
  args: filtrosArgs,
  handler: async (ctx, args) => {
    const { propuestas, omitidos } = await analizar(ctx, args);
    return {
      migracion: MIGRACION,
      propuestas: propuestas.length,
      porCaso: {
        a_restauracion: propuestas.filter((p) => p.caso === "a_restauracion").length,
        b_completado: propuestas.filter((p) => p.caso === "b_completado").length,
      },
      pacientes: Array.from(new Set(propuestas.map((p) => p.pacienteId))),
      detalles: propuestas,
      omitidos,
    };
  },
});

/** `undefined` en un patch de Convex elimina el campo. */
function camposDePatch(patch: PatchPredecesor): Partial<Doc<"plans">> {
  if (patch.tipo === "volver_a_modificado") {
    return {
      estado: patch.estado,
      fechaFin: patch.fechaFin,
      planSucesor: patch.planSucesor as Id<"plans">,
      fechaFinPreVersion: patch.fechaFinPreVersion,
      fechaCierre: undefined,
    };
  }
  return {
    estado: patch.estado,
    fechaFin: patch.fechaFin,
    fechaCierre: patch.fechaCierre,
    planSucesor: undefined,
    fechaFinPreVersion: undefined,
  };
}

async function auditar(
  ctx: MutationCtx,
  plan: Doc<"plans">,
  fecha: string,
  despues: Record<string, unknown>,
): Promise<void> {
  const existing = await ctx.db
    .query("dataRepairAudit")
    .withIndex("by_migracion_planId", (q) =>
      q.eq("migracion", MIGRACION).eq("planId", plan._id),
    )
    .unique();
  if (existing) {
    await ctx.db.patch(existing._id, { despues: JSON.stringify(despues) });
    return;
  }
  await ctx.db.insert("dataRepairAudit", {
    migracion: MIGRACION,
    planId: plan._id,
    pacienteId: plan.pacienteId,
    clinicId: plan.clinicId,
    fecha,
    antes: JSON.stringify(snapshot(plan)),
    despues: JSON.stringify(despues),
    createdAt: Date.now(),
  });
}

/**
 * Repara. `apply` por defecto `false` (dry-run). `planIds` acota, `excluir`
 * descarta y `overrides` fija `fechaCierre` para planes del caso (b).
 */
export const run = internalMutation({
  args: { apply: v.optional(v.boolean()), ...filtrosArgs },
  handler: async (ctx, args) => {
    const apply = args.apply === true;
    const { propuestas, omitidos } = await analizar(ctx, args);

    if (apply) {
      const recompute = new Map<Id<"users">, { desde: string; hasta: string }>();
      const sync = new Map<string, { pacienteId: Id<"users">; clinicId: Id<"clinics"> }>();

      for (const p of propuestas) {
        const plan = await ctx.db.get(p.planId);
        if (!plan) continue;
        if (p.caso === "a_restauracion") {
          await ctx.db.patch(plan._id, camposDePatch(p.patch));
          await auditar(ctx, plan, p.today, snapshot((await ctx.db.get(plan._id))!));
          if (p.sucesor.fechaCierrePropuesta) {
            const sucesor = await ctx.db.get(p.sucesor.planId);
            if (sucesor) {
              await ctx.db.patch(sucesor._id, {
                fechaCierre: p.sucesor.fechaCierrePropuesta,
              });
              await auditar(ctx, sucesor, p.today, {
                ...snapshot(sucesor),
                fechaCierre: p.sucesor.fechaCierrePropuesta,
              });
            }
          }
        } else {
          await ctx.db.patch(plan._id, { fechaCierre: p.fechaCierre });
          await auditar(ctx, plan, p.today, { ...snapshot(plan), fechaCierre: p.fechaCierre });
        }

        const prev = recompute.get(p.pacienteId);
        recompute.set(p.pacienteId, {
          desde: prev && prev.desde < p.recomputeDesde ? prev.desde : p.recomputeDesde,
          hasta: p.today,
        });
        sync.set(`${p.pacienteId}|${p.clinicId}`, {
          pacienteId: p.pacienteId,
          clinicId: p.clinicId,
        });
      }

      for (const { pacienteId, clinicId } of sync.values()) {
        await _syncPatientActiveStateInClinic(ctx, pacienteId, clinicId);
      }
      for (const [pacienteId, { desde, hasta }] of recompute) {
        await ctx.scheduler.runAfter(0, internal.plans.internal.recomputePlanRange, {
          pacienteId,
          desde,
          hasta,
          refreshSessions: true,
        });
      }
    }

    const resumen = {
      migracion: MIGRACION,
      modo: apply ? "apply" : "dry-run",
      propuestas: propuestas.length,
      omitidos: omitidos.length,
      pacientes: Array.from(new Set(propuestas.map((p) => p.pacienteId))),
    };
    console.log(`[repairPlanClosures] ${JSON.stringify(resumen)}`);
    return { ...resumen, detalles: propuestas, omitidos };
  },
});

/**
 * Recalcula snapshots de los pacientes reparados y de sus clínicas. Lanzar
 * cuando hayan terminado los `recomputePlanRange` encolados por `run`.
 */
export const refrescarSnapshots = internalMutation({
  args: { pacienteIds: v.array(v.id("users")) },
  handler: async (ctx, args) => {
    const clinicas = new Set<Id<"clinics">>();
    for (const pacienteId of args.pacienteIds) {
      await ctx.scheduler.runAfter(0, internal.snapshots.internal.recomputePatient, {
        pacienteId,
      });
      const membresias = await ctx.db
        .query("clinicMemberships")
        .withIndex("by_userId", (q) => q.eq("userId", pacienteId))
        .collect();
      for (const m of membresias) clinicas.add(m.clinicId);
    }
    for (const clinicId of clinicas) {
      await ctx.scheduler.runAfter(0, internal.snapshots.internal.recomputeClinic, {
        clinicId,
      });
    }
    return { pacientes: args.pacienteIds.length, clinicas: clinicas.size };
  },
});

/** Verificación: rollups diarios y sesiones de un paciente en un rango. */
export const inspect = internalQuery({
  args: { pacienteId: v.id("users"), desde: v.string(), hasta: v.string() },
  handler: async (ctx, args) => {
    const rollups = await ctx.db
      .query("dailyPatientRollup")
      .withIndex("by_pacienteId_fecha", (q) =>
        q.eq("pacienteId", args.pacienteId).gte("fecha", args.desde).lte("fecha", args.hasta),
      )
      .collect();
    const sesiones = await ctx.db
      .query("sessions")
      .withIndex("by_pacienteId_fecha", (q) =>
        q.eq("pacienteId", args.pacienteId).gte("fecha", args.desde).lte("fecha", args.hasta),
      )
      .collect();
    return {
      dias: rollups.map((r) => ({
        fecha: r.fecha,
        texto: `${r.totalCompletados} de ${r.totalEsperados}`,
        extras: r.totalExtras ?? 0,
        estadoDia: r.estadoDia,
        planes: r.planAggregates.map(
          (a) => `${a.planId}: ${a.completados}/${a.esperados}+${a.extras ?? 0}`,
        ),
      })),
      sesiones: sesiones.map((s) => ({
        fecha: s.fecha,
        estado: s.estado,
        texto: `${s.totalCompletados} de ${s.totalEsperados}`,
      })),
    };
  },
});
