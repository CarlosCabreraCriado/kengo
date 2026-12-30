/**
 * Materializado de rollups diarios por lotes con cursor (plan `rendimiento`,
 * S05): el resultado no depende del tamaño de lote, también con un par cuyos
 * planes activos caen en páginas distintas.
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

// 10:00 UTC del 15: «ayer» es el 14 en Madrid.
const AHORA = new Date("2026-12-15T10:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * 2 clínicas × 3 pacientes con un plan activo (inicio el día 11) y un paciente
 * con un segundo plan (inicio el día 9) creado al final, para que caiga en
 * otra página que el primero.
 */
async function escenario(t: T) {
  const exerciseId = await t.run(async (ctx) =>
    ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: "Sentadilla",
    }),
  );
  const pares: { pacienteId: Id<"users">; clinicId: Id<"clinics"> }[] = [];
  for (let c = 0; c < 2; c++) {
    const clinic = await crearClinica(t);
    for (let p = 0; p < 3; p++) {
      const u = await crearUsuario(t, { timezone: "Europe/Madrid" });
      await crearMembresia(t, u, clinic, "paciente");
      pares.push({ pacienteId: u._id, clinicId: clinic._id });
    }
  }
  const crearPlan = async (par: (typeof pares)[number], fechaInicio: string) =>
    t.run(async (ctx) => {
      const db = triggers.wrapDB(ctx as MutationCtx).db;
      const clinic = await ctx.db.get(par.clinicId);
      const planId = await db.insert("plans", {
        titulo: "Plan",
        estado: "activo",
        pacienteId: par.pacienteId,
        fisioId: clinic!.ownerUserId!,
        clinicId: par.clinicId,
        version: 1,
        fechaInicio,
        fechaFin: "2027-02-28",
      });
      await db.insert("planExercises", {
        tipo: "repeticiones",
        planId,
        exerciseId,
        sort: 0,
      });
    });
  for (const par of pares) await crearPlan(par, "2026-12-11");
  await crearPlan(pares[0], "2026-12-09");
  return pares;
}

async function materializar(t: T, tamLote?: number) {
  const res = await t.mutation(
    internal.rollups.internal.materializeMissingDailyRollupsForYesterday,
    tamLote ? { tamLote } : {},
  );
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return res;
}

async function rollups(t: T) {
  const filas = await t.run(async (ctx) =>
    ctx.db.query("dailyPatientRollup").collect(),
  );
  return filas
    .map((f) => `${f.clinicId}|${f.pacienteId}|${f.fecha}|${f.estadoDia}`)
    .sort();
}

describe("materializeMissingDailyRollupsForYesterday", () => {
  it("da el mismo resultado en una página que en lotes de un plan", async () => {
    const tUna = crearT();
    const paresUna = await escenario(tUna);
    const res = await materializar(tUna);
    expect(res.completado).toBe(true);
    const unaPasada = await rollups(tUna);

    // Cota por par: días 11-14 para todos y 9-10 además para el par con dos planes.
    expect(unaPasada).toHaveLength(paresUna.length * 4 + 2);
    const delPrimero = unaPasada.filter((r) =>
      r.includes(paresUna[0].pacienteId),
    );
    expect(delPrimero.map((r) => r.split("|")[2])).toEqual([
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
    ]);

    const tLotes = crearT();
    await escenario(tLotes);
    const primerLote = await tLotes.mutation(
      internal.rollups.internal.materializeMissingDailyRollupsForYesterday,
      { tamLote: 1 },
    );
    expect(primerLote).toMatchObject({ procesados: 1, completado: false });
    await tLotes.finishAllScheduledFunctions(vi.runAllTimers);

    const normalizar = (filas: string[]) =>
      filas.map((r) => r.split("|").slice(2).join("|")).sort();
    expect(normalizar(await rollups(tLotes))).toEqual(normalizar(unaPasada));
  });

  it("es idempotente y acepta un lote antiguo con skipPatients", async () => {
    const t = crearT();
    await escenario(t);
    await materializar(t);
    const antes = await rollups(t);
    await t.mutation(
      internal.rollups.internal.materializeMissingDailyRollupsForYesterday,
      { skipPatients: 50 },
    );
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await rollups(t)).toEqual(antes);
  });
});
