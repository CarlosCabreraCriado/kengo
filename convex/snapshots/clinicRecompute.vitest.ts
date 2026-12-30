/**
 * Recálculo diferido y deduplicado de `clinicMetricsSnapshot` tras el cierre
 * de una sesión (plan `rendimiento`, S05).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { triggers } from "../aggregates/triggers";
import {
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

const AHORA = new Date("2026-12-15T10:00:00.000Z");
const HOY = "2026-12-15";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});
afterEach(() => {
  vi.useRealTimers();
});

async function sesionAbierta(
  t: T,
  clinicId: Id<"clinics">,
): Promise<Id<"sessions">> {
  const p = await crearUsuario(t, { timezone: "Europe/Madrid" });
  await crearMembresia(t, p, clinicId, "paciente");
  return await t.run(async (ctx) =>
    triggers.wrapDB(ctx as MutationCtx).db.insert("sessions", {
      pacienteId: p._id,
      clinicId,
      fecha: HOY,
      fechaInicio: `${HOY}T09:00:00.000Z`,
      estado: "en_curso",
      planIds: [],
    }),
  );
}

async function cerrar(t: T, sessionId: Id<"sessions">) {
  await t.mutation(internal.sessions.internal.close, {
    sessionId,
    motivoCierre: "auto_completitud",
  });
}

async function estado(t: T, clinicId: Id<"clinics">) {
  return await t.run(async (ctx) => {
    const programados = (
      await ctx.db.system.query("_scheduled_functions").collect()
    ).filter(
      (f) =>
        f.name.includes("recomputeClinicPendiente") &&
        f.state.kind === "pending",
    );
    const marcas = await ctx.db
      .query("clinicMetricsRecomputePending")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
      .collect();
    const snapshots = await ctx.db
      .query("clinicMetricsSnapshot")
      .withIndex("by_clinicId_ventana", (q) => q.eq("clinicId", clinicId))
      .collect();
    return {
      programados: programados.length,
      marcas: marcas.length,
      snapshots,
    };
  });
}

describe("recálculo de la clínica al cerrar sesiones", () => {
  it("varios cierres seguidos programan un único recálculo y no escriben el snapshot en su transacción", async () => {
    const t = crearT();
    const clinic = await crearClinica(t);
    const sesiones: Id<"sessions">[] = [];
    for (let i = 0; i < 3; i++)
      sesiones.push(await sesionAbierta(t, clinic._id));
    await t.run(async (ctx) => {
      await ctx.db.insert("physioAlerts", {
        clinicId: clinic._id,
        pacienteId: (await ctx.db.get(sesiones[0]))!.pacienteId,
        tipo: "inactividad",
        severidad: "warn",
        estado: "pendiente",
        generadoPor: "regla_diaria",
        pacienteNombre: "Paciente",
        fechaGeneracion: AHORA.toISOString(),
      });
    });

    for (const s of sesiones) await cerrar(t, s);

    const antes = await estado(t, clinic._id);
    expect(antes.programados).toBe(1);
    expect(antes.marcas).toBe(1);
    expect(antes.snapshots).toHaveLength(0);

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const despues = await estado(t, clinic._id);
    expect(despues.marcas).toBe(0);
    expect(despues.programados).toBe(0);
    expect(despues.snapshots.map((s) => s.ventana).sort()).toEqual([
      "15d",
      "30d",
      "7d",
    ]);
    for (const snap of despues.snapshots) {
      expect(snap.alertasPendientes).toBe(1);
      expect(snap.sesionesUltimos7d).toBe(3);
    }
  });

  it("un cierre posterior al recálculo programa otro", async () => {
    const t = crearT();
    const clinic = await crearClinica(t);
    const a = await sesionAbierta(t, clinic._id);
    const b = await sesionAbierta(t, clinic._id);

    await cerrar(t, a);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await cerrar(t, b);

    const tras = await estado(t, clinic._id);
    expect(tras.programados).toBe(1);
    expect(tras.marcas).toBe(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await estado(t, clinic._id)).marcas).toBe(0);
  });

  it("clínicas distintas tienen cada una su recálculo", async () => {
    const t = crearT();
    const c1 = await crearClinica(t);
    const c2 = await crearClinica(t);
    await cerrar(t, await sesionAbierta(t, c1._id));
    await cerrar(t, await sesionAbierta(t, c2._id));
    expect((await estado(t, c1._id)).marcas).toBe(1);
    expect((await estado(t, c2._id)).marcas).toBe(1);
    expect((await estado(t, c1._id)).programados).toBe(2);
  });
});
