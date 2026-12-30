/**
 * Cierre nocturno por lotes (plan `prelanzamiento`, S04).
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
import { NIGHTLY_CLOSE_BATCH } from "./internal";

// 2026-12-15 02:00 UTC = 03:00 en Madrid y 20:00 del 14 en Ciudad de México.
const AHORA = new Date("2026-12-15T02:00:00.000Z");
const AYER = "2026-12-14";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});
afterEach(() => {
  vi.useRealTimers();
});

async function drenar(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

async function abrirSesion(
  t: T,
  pacienteId: Id<"users">,
  clinicId: Id<"clinics">,
  fecha = AYER,
): Promise<Id<"sessions">> {
  // Con triggers: la sesión entra en el agregado `sessionsByClinic` igual
  // que en producción (si no, el `patch` del cierre no la encuentra).
  return await t.run(async (ctx) =>
    triggers.wrapDB(ctx as MutationCtx).db.insert("sessions", {
      pacienteId,
      clinicId,
      fecha,
      fechaInicio: `${fecha}T09:00:00.000Z`,
      estado: "en_curso",
      planIds: [],
    }),
  );
}

async function pacienteEn(
  t: T,
  clinicId: Id<"clinics">,
  timezone = "Europe/Madrid",
): Promise<Id<"users">> {
  const p = await crearUsuario(t, { timezone });
  await crearMembresia(t, p, clinicId, "paciente");
  return p._id;
}

async function recomputeClinicProgramados(t: T): Promise<Id<"clinics">[]> {
  return await t.run(async (ctx) => {
    const todas = await ctx.db.system.query("_scheduled_functions").collect();
    return todas
      .filter((f) => f.name.includes("recomputeClinic"))
      .map((f) => (f.args[0] as { clinicId: Id<"clinics"> }).clinicId);
  });
}

describe("closeOpenSessionsAtEndOfDay", () => {
  it("cierra por lotes más sesiones que el tamaño de lote, salta las pospuestas por TZ y recalcula cada clínica una vez", async () => {
    const t = crearT();
    const clinicaA = await crearClinica(t);
    const clinicaB = await crearClinica(t);

    // Pospuestas (TZ por detrás de Madrid): más que un lote entero y las
    // primeras del índice (misma fecha → orden de creación), para comprobar
    // que no atascan al resto.
    const pospuestas: Id<"sessions">[] = [];
    for (let i = 0; i < NIGHTLY_CLOSE_BATCH + 5; i++) {
      const p = await pacienteEn(t, clinicaA._id, "America/Mexico_City");
      pospuestas.push(await abrirSesion(t, p, clinicaA._id));
    }
    const cerrables: Id<"sessions">[] = [];
    for (let i = 0; i < NIGHTLY_CLOSE_BATCH + 10; i++) {
      const clinica = i % 2 === 0 ? clinicaA : clinicaB;
      const p = await pacienteEn(t, clinica._id);
      cerrables.push(await abrirSesion(t, p, clinica._id));
    }
    // Una de hoy-Madrid nunca entra en el barrido.
    const pHoy = await pacienteEn(t, clinicaB._id);
    const deHoy = await abrirSesion(t, pHoy, clinicaB._id, "2026-12-15");

    const primero = await t.mutation(
      internal.sessions.internal.closeOpenSessionsAtEndOfDay,
      {},
    );
    // El primer lote solo ve pospuestas: no cierra nada, pero se reprograma.
    expect(primero.cerradas).toBe(0);

    // Ejecuta el encadenado de lotes y los recálculos de clínica.
    await drenar(t);

    const programados = await recomputeClinicProgramados(t);
    expect(programados).toHaveLength(2);
    expect(new Set(programados)).toEqual(new Set([clinicaA._id, clinicaB._id]));

    const sesiones = await t.run(async (ctx) =>
      ctx.db.query("sessions").collect(),
    );
    const porId = new Map(sesiones.map((s) => [s._id, s]));
    for (const id of cerrables) {
      expect(porId.get(id)!.estado).not.toBe("en_curso");
      expect(porId.get(id)!.motivoCierre).toBe("cron_nocturno");
    }
    for (const id of pospuestas) {
      expect(porId.get(id)!.estado).toBe("en_curso");
    }
    expect(porId.get(deHoy)!.estado).toBe("en_curso");

    // Snapshot de clínica creado para las dos (recomputeClinic ejecutado).
    const snapshots = await t.run(async (ctx) =>
      ctx.db.query("clinicMetricsSnapshot").collect(),
    );
    const clinicasConSnapshot = new Set(snapshots.map((s) => s.clinicId));
    expect(clinicasConSnapshot.has(clinicaA._id)).toBe(true);
    expect(clinicasConSnapshot.has(clinicaB._id)).toBe(true);
  });

  it("programa un único recomputeClinic por clínica al terminar la paginación", async () => {
    const t = crearT();
    const clinicaA = await crearClinica(t);
    const clinicaB = await crearClinica(t);
    for (let i = 0; i < 6; i++) {
      const clinica = i % 2 === 0 ? clinicaA : clinicaB;
      await abrirSesion(t, await pacienteEn(t, clinica._id), clinica._id);
    }

    // Un solo lote (6 < tamaño de lote): al acabar programa los recálculos.
    await t.mutation(
      internal.sessions.internal.closeOpenSessionsAtEndOfDay,
      {},
    );
    const programados = await recomputeClinicProgramados(t);
    expect(programados).toHaveLength(2);
    expect(new Set(programados)).toEqual(new Set([clinicaA._id, clinicaB._id]));
    await drenar(t);
  });

  it("es idempotente: reejecutarlo no vuelve a cerrar ni cambia fechaFin", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const id = await abrirSesion(
      t,
      await pacienteEn(t, clinica._id),
      clinica._id,
    );

    await t.mutation(
      internal.sessions.internal.closeOpenSessionsAtEndOfDay,
      {},
    );
    await drenar(t);
    const tras1 = await t.run(async (ctx) => ctx.db.get(id));
    expect(tras1!.estado).not.toBe("en_curso");

    const programadosAntes = (await recomputeClinicProgramados(t)).length;
    vi.setSystemTime(new Date(AHORA.getTime() + 60_000));
    const r = await t.mutation(
      internal.sessions.internal.closeOpenSessionsAtEndOfDay,
      {},
    );
    await drenar(t);
    expect(r.cerradas).toBe(0);
    const tras2 = await t.run(async (ctx) => ctx.db.get(id));
    expect(tras2!.fechaFin).toBe(tras1!.fechaFin);
    // `_scheduled_functions` conserva los ya ejecutados: no se añade ninguno.
    expect(await recomputeClinicProgramados(t)).toHaveLength(programadosAntes);
  });
});
