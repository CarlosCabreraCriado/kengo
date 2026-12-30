/**
 * `recomputeExerciseUsage` por lotes (plan `prelanzamiento`, S05): una
 * clínica con más ejecuciones que el lote da los mismos números que en una
 * sola pasada.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";
import { mesesUsoEjercicios } from "./internal";

const AHORA = new Date("2026-12-15T10:00:00.000Z");
const MES = "2026-12";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});
afterEach(() => {
  vi.useRealTimers();
});

type Ejec = {
  paciente: number;
  ejercicio: number;
  completado: boolean;
  dolor?: number;
  fecha?: string;
};

/** Clínica con N pacientes, 2 ejercicios y las ejecuciones indicadas. */
async function clinicaConEjecuciones(
  t: T,
  ejecuciones: Ejec[],
): Promise<{ clinic: Doc<"clinics">; ejercicios: Id<"exercises">[] }> {
  const clinic = await crearClinica(t);
  const pacientes: Id<"users">[] = [];
  for (let i = 0; i < 3; i++) {
    const p = await crearUsuario(t);
    await crearMembresia(t, p, clinic, "paciente");
    pacientes.push(p._id);
  }
  const ejercicios = await t.run(async (ctx) => {
    const ids: Id<"exercises">[] = [];
    for (let i = 0; i < 2; i++) {
      ids.push(
        await ctx.db.insert("exercises", {
          tipo: "repeticiones",
          nombreEjercicio: `E${i}`,
        }),
      );
    }
    return ids;
  });
  await t.run(async (ctx) => {
    const planes = new Map<number, Id<"plans">>();
    const pes = new Map<string, Id<"planExercises">>();
    const sesiones = new Map<number, Id<"sessions">>();
    for (const e of ejecuciones) {
      const pacienteId = pacientes[e.paciente];
      let planId = planes.get(e.paciente);
      if (!planId) {
        planId = await ctx.db.insert("plans", {
          titulo: "Plan",
          estado: "activo",
          pacienteId,
          fisioId: clinic.ownerUserId!,
          clinicId: clinic._id,
          version: 1,
        });
        planes.set(e.paciente, planId);
        sesiones.set(
          e.paciente,
          await ctx.db.insert("sessions", {
            pacienteId,
            clinicId: clinic._id,
            fecha: `${MES}-10`,
            fechaInicio: `${MES}-10T09:00:00.000Z`,
            estado: "completada",
          }),
        );
      }
      const clave = `${e.paciente}|${e.ejercicio}`;
      let peId = pes.get(clave);
      if (!peId) {
        peId = await ctx.db.insert("planExercises", {
          tipo: "repeticiones",
          planId,
          exerciseId: ejercicios[e.ejercicio],
          sort: e.ejercicio,
        });
        pes.set(clave, peId);
      }
      const fecha = e.fecha ?? `${MES}-10`;
      await ctx.db.insert("exerciseExecutions", {
        sessionId: sesiones.get(e.paciente)!,
        planExerciseId: peId,
        pacienteId,
        planId,
        clinicId: clinic._id,
        fecha,
        fechaHora: `${fecha}T09:30:00.000Z`,
        completado: e.completado,
        ...(e.dolor !== undefined ? { dolorEscala: e.dolor } : {}),
      });
    }
  });
  return { clinic, ejercicios };
}

const GRANDE: Ejec[] = [
  { paciente: 0, ejercicio: 0, completado: true, dolor: 3 },
  { paciente: 1, ejercicio: 0, completado: false, dolor: 7 },
  { paciente: 2, ejercicio: 0, completado: true },
  { paciente: 0, ejercicio: 0, completado: true, dolor: 4 },
  { paciente: 0, ejercicio: 1, completado: true, dolor: 1 },
  { paciente: 2, ejercicio: 1, completado: false, dolor: 2 },
  { paciente: 1, ejercicio: 0, completado: true, dolor: 5 },
  { paciente: 1, ejercicio: 1, completado: true, fecha: "2026-11-30" }, // otro mes
];

async function recorrer(t: T, tamLote?: number, cursorInicial?: string) {
  let cursor = cursorInicial;
  let lotes = 0;
  do {
    const res = await t.mutation(
      internal.snapshots.internal.recomputeExerciseUsage,
      {
        ...(cursor ? { cursor } : {}),
        ...(tamLote ? { tamLote } : {}),
      },
    );
    cursor = res.cursor;
    lotes += 1;
    expect(lotes).toBeLessThan(50);
  } while (cursor);
  return lotes;
}

/** Copia de `fila` sin las claves indicadas. */
function omitir<F extends object, K extends keyof F>(
  fila: F,
  ...claves: K[]
): Omit<F, K> {
  const copia = { ...fila };
  for (const clave of claves) delete copia[clave];
  return copia;
}

async function rollups(t: T) {
  const filas = await t.run(async (ctx) =>
    ctx.db.query("exerciseUsageRollup").collect(),
  );
  return filas
    .map((fila) => omitir(fila, "_id", "_creationTime", "actualizadoEn"))
    .sort((a, b) =>
      `${a.clinicId}${a.exerciseId}`.localeCompare(
        `${b.clinicId}${b.exerciseId}`,
      ),
    );
}

describe("recomputeExerciseUsage", () => {
  it("calcula el uso del mes de cada clínica", async () => {
    const t = crearT();
    const { clinic, ejercicios } = await clinicaConEjecuciones(t, GRANDE);
    await clinicaConEjecuciones(t, [
      { paciente: 0, ejercicio: 1, completado: true, dolor: 6 },
    ]);

    await recorrer(t);

    const filas = await rollups(t);
    expect(filas).toHaveLength(3);
    const e0 = filas.find(
      (f) => f.clinicId === clinic._id && f.exerciseId === ejercicios[0],
    );
    expect(e0).toMatchObject({
      anioMes: MES,
      vecesCompletado: 4,
      vecesParcial: 1,
      dolorMedio: 4.75,
      dolorMax: 7,
      pacientesUnicos: 3,
      vecesPrescrito: 0,
    });
    const e1 = filas.find(
      (f) => f.clinicId === clinic._id && f.exerciseId === ejercicios[1],
    );
    expect(e1).toMatchObject({
      vecesCompletado: 1,
      vecesParcial: 1,
      dolorMedio: 1.5,
      dolorMax: 2,
      pacientesUnicos: 2,
    });
  });

  it("con lotes más pequeños que una clínica da los mismos números y es idempotente", async () => {
    const tUnaPasada = crearT();
    await clinicaConEjecuciones(tUnaPasada, GRANDE);
    await clinicaConEjecuciones(tUnaPasada, [
      { paciente: 0, ejercicio: 1, completado: true, dolor: 6 },
    ]);
    await recorrer(tUnaPasada);
    const esperado = (await rollups(tUnaPasada)).map((fila) =>
      omitir(fila, "clinicId", "exerciseId"),
    );

    const t = crearT();
    await clinicaConEjecuciones(t, GRANDE);
    await clinicaConEjecuciones(t, [
      { paciente: 0, ejercicio: 1, completado: true, dolor: 6 },
    ]);
    const lotes = await recorrer(t, 2);
    expect(lotes).toBeGreaterThan(2);
    const obtenido = (await rollups(t)).map((fila) =>
      omitir(fila, "clinicId", "exerciseId"),
    );
    expect(obtenido).toEqual(esperado);

    await recorrer(t, 2);
    expect(await rollups(t)).toHaveLength(esperado.length);
  });

  it("un cursor de la versión anterior recomienza desde la primera clínica", async () => {
    const t = crearT();
    await clinicaConEjecuciones(t, GRANDE);
    await recorrer(t, undefined, "cursor-antiguo-de-paginate");
    expect(await rollups(t)).toHaveLength(2);
  });

  it("el día 1 repasa el mes anterior: una ejecución del día 31 cuenta en su mes", async () => {
    // 2027-01-01 03:00 UTC (04:00 Madrid): el cron diario ya está en enero.
    vi.setSystemTime(new Date("2027-01-01T03:00:00.000Z"));
    const t = crearT();
    const { ejercicios } = await clinicaConEjecuciones(t, [
      { paciente: 0, ejercicio: 0, completado: true, fecha: "2026-12-31" },
      { paciente: 1, ejercicio: 0, completado: false, fecha: "2026-12-31" },
      { paciente: 0, ejercicio: 1, completado: true, fecha: "2027-01-01" },
    ]);

    await recorrer(t);

    const filas = await rollups(t);
    const dic = filas.filter((f) => f.anioMes === "2026-12");
    expect(dic).toHaveLength(1);
    expect(dic[0]).toMatchObject({
      exerciseId: ejercicios[0],
      vecesCompletado: 1,
      vecesParcial: 1,
      pacientesUnicos: 2,
    });
    expect(filas.filter((f) => f.anioMes === "2027-01")).toHaveLength(1);
  });

  it("el día 3 ya solo recorre el mes en curso", () => {
    expect(mesesUsoEjercicios("2027-01-01")).toEqual(["2026-12", "2027-01"]);
    expect(mesesUsoEjercicios("2027-03-02")).toEqual(["2027-02", "2027-03"]);
    expect(mesesUsoEjercicios("2027-01-03")).toEqual(["2027-01"]);
  });

  it("un cursor sin mes (anterior a rendimiento S05) sigue con el mes en curso", async () => {
    const t = crearT();
    const { clinic } = await clinicaConEjecuciones(t, GRANDE);
    const cursor = JSON.stringify({
      clinicId: clinic._id,
      execCursor: null,
      acumulado: {},
    });
    await recorrer(t, undefined, cursor);
    const filas = await rollups(t);
    expect(filas).toHaveLength(2);
    expect(filas.every((f) => f.anioMes === MES)).toBe(true);
  });
});
