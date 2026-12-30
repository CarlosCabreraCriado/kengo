/**
 * S06 (plan `rendimiento`): el feedback de las ejecuciones se valida en
 * servidor — escalas 0–10 enteras, nota recortada a 2.000 caracteres y
 * lotes de 200 como máximo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";
import { LOTE_MAX, NOTA_PACIENTE_MAX } from "./mutations";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T10:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function drenar(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

async function escenario(t: T): Promise<{
  paciente: Doc<"users">;
  planExerciseId: Id<"planExercises">;
}> {
  const clinica = await crearClinica(t);
  const paciente = await crearUsuario(t);
  await crearMembresia(t, paciente, clinica, "paciente");
  const planExerciseId = await t.run(async (ctx) => {
    const exerciseId = await ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: "Sentadilla",
    });
    const planId = await ctx.db.insert("plans", {
      titulo: "Plan",
      estado: "activo",
      pacienteId: paciente._id,
      fisioId: clinica.ownerUserId!,
      clinicId: clinica._id,
      fechaInicio: "2026-12-01",
      version: 1,
    });
    return await ctx.db.insert("planExercises", {
      tipo: "repeticiones",
      planId,
      exerciseId,
      sort: 0,
      series: 1,
      repeticiones: 10,
    });
  });
  return { paciente, planExerciseId };
}

function entrada(
  planExerciseId: Id<"planExercises">,
  extra: {
    dolorEscala?: number;
    esfuerzoEscala?: number;
    notaPaciente?: string;
  } = {},
) {
  return {
    planExerciseId,
    fechaHora: new Date().toISOString(),
    completado: true,
    repeticionesRealizadas: 10,
    ...extra,
  };
}

const FUERA_DE_RANGO = [
  { dolorEscala: 11 },
  { dolorEscala: -1 },
  { dolorEscala: 3.5 },
  { esfuerzoEscala: 11 },
];

describe("executions.create", () => {
  it.each(FUERA_DE_RANGO)("rechaza %o", async (extra) => {
    const t = crearT();
    const { paciente, planExerciseId } = await escenario(t);
    await expect(
      comoUsuario(t, paciente).mutation(
        api.executions.mutations.create,
        entrada(planExerciseId, extra),
      ),
    ).rejects.toThrow(/VALOR_FUERA_DE_RANGO|entero entre 0 y 10/);
  });

  it("acepta 0 y 10 y recorta la nota a 2.000 caracteres", async () => {
    const t = crearT();
    const { paciente, planExerciseId } = await escenario(t);
    const id = await comoUsuario(t, paciente).mutation(
      api.executions.mutations.create,
      entrada(planExerciseId, {
        dolorEscala: 0,
        esfuerzoEscala: 10,
        notaPaciente: "x".repeat(2500),
      }),
    );
    await drenar(t);
    const ejec = await t.run(async (ctx) => ctx.db.get(id));
    expect(ejec?.dolorEscala).toBe(0);
    expect(ejec?.esfuerzoEscala).toBe(10);
    expect(ejec?.notaPaciente).toHaveLength(NOTA_PACIENTE_MAX);
  });
});

describe("executions.createBatch", () => {
  it.each(FUERA_DE_RANGO)("rechaza %o", async (extra) => {
    const t = crearT();
    const { paciente, planExerciseId } = await escenario(t);
    await expect(
      comoUsuario(t, paciente).mutation(api.executions.mutations.createBatch, {
        entradas: [entrada(planExerciseId, extra)],
      }),
    ).rejects.toThrow(/VALOR_FUERA_DE_RANGO|entero entre 0 y 10/);
  });

  it(`rechaza más de ${LOTE_MAX} entradas`, async () => {
    const t = crearT();
    const { paciente, planExerciseId } = await escenario(t);
    const entradas = Array.from({ length: LOTE_MAX + 1 }, () =>
      entrada(planExerciseId),
    );
    await expect(
      comoUsuario(t, paciente).mutation(api.executions.mutations.createBatch, {
        entradas,
      }),
    ).rejects.toThrow(/LOTE_DEMASIADO_GRANDE|como máximo/i);
  });
});

describe("executions.applyFeedbackBatch", () => {
  async function conEjecucion(t: T) {
    const { paciente, planExerciseId } = await escenario(t);
    const executionId = await comoUsuario(t, paciente).mutation(
      api.executions.mutations.create,
      entrada(planExerciseId),
    );
    await drenar(t);
    return { paciente, executionId };
  }

  it.each(FUERA_DE_RANGO)("rechaza %o", async (extra) => {
    const t = crearT();
    const { paciente, executionId } = await conEjecucion(t);
    await expect(
      comoUsuario(t, paciente).mutation(
        api.executions.mutations.applyFeedbackBatch,
        { entradas: [{ executionId, ...extra }] },
      ),
    ).rejects.toThrow(/VALOR_FUERA_DE_RANGO|entero entre 0 y 10/);
  });

  it("recorta la nota y aplica el dolor válido", async () => {
    const t = crearT();
    const { paciente, executionId } = await conEjecucion(t);
    await comoUsuario(t, paciente).mutation(
      api.executions.mutations.applyFeedbackBatch,
      {
        entradas: [
          { executionId, dolorEscala: 7, notaPaciente: "y".repeat(3000) },
        ],
      },
    );
    await drenar(t);
    const ejec = await t.run(async (ctx) => ctx.db.get(executionId));
    expect(ejec?.dolorEscala).toBe(7);
    expect(ejec?.notaPaciente).toHaveLength(NOTA_PACIENTE_MAX);
  });

  it(`rechaza más de ${LOTE_MAX} entradas`, async () => {
    const t = crearT();
    const { paciente, executionId } = await conEjecucion(t);
    await expect(
      comoUsuario(t, paciente).mutation(
        api.executions.mutations.applyFeedbackBatch,
        {
          entradas: Array.from({ length: LOTE_MAX + 1 }, () => ({
            executionId,
          })),
        },
      ),
    ).rejects.toThrow(/LOTE_DEMASIADO_GRANDE|como máximo/i);
  });
});
