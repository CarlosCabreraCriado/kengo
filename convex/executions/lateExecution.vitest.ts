/**
 * Registros enviados tarde (plan `prelanzamiento`, S06 · D6).
 *
 * El cliente envía `realizadoEn` (instante real del ejercicio) desde su cola
 * persistente; el servidor fecha con él en la TZ del paciente si tiene menos
 * de 48 h y vuelve a cerrar la sesión de un día ya terminado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { triggers } from "../aggregates/triggers";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

// 2026-12-15 10:00 UTC: martes 15 en Madrid y en Canarias.
const AHORA = new Date("2026-12-15T10:00:00.000Z");
const HORA = 60 * 60 * 1000;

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

/** Paciente con un plan activo de un ejercicio, todos los días. */
async function escenario(
  t: T,
  timezone = "Europe/Madrid",
): Promise<{
  paciente: Doc<"users">;
  clinicId: Id<"clinics">;
  planExerciseId: Id<"planExercises">;
}> {
  const clinica = await crearClinica(t);
  const paciente = await crearUsuario(t, { timezone });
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
  return { paciente, clinicId: clinica._id, planExerciseId };
}

function entrada(planExerciseId: Id<"planExercises">, realizadoEn?: number) {
  const iso = new Date(realizadoEn ?? AHORA.getTime()).toISOString();
  return {
    planExerciseId,
    fechaHora: iso,
    completado: true,
    repeticionesRealizadas: 10,
    ...(realizadoEn !== undefined ? { realizadoEn } : {}),
  };
}

async function ejecuciones(t: T, pacienteId: Id<"users">) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("exerciseExecutions")
      .filter((q) => q.eq(q.field("pacienteId"), pacienteId))
      .collect(),
  );
}

async function sesiones(t: T, pacienteId: Id<"users">) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("sessions")
      .withIndex("by_pacienteId_fecha", (q) => q.eq("pacienteId", pacienteId))
      .collect(),
  );
}

async function codigoDeError(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    if (e instanceof ConvexError) {
      return (e.data as { code?: string }).code ?? "sin-codigo";
    }
    // convex-test puede envolver el error: buscar el código en el texto.
    const msg = String((e as Error)?.message ?? e);
    return msg.includes("REGISTRO_CADUCADO") ? "REGISTRO_CADUCADO" : msg;
  }
}

describe("executions.create con realizadoEn (D6)", () => {
  it("un registro enviado al día siguiente cuenta en el día en que se hizo, en la TZ del paciente", async () => {
    const t = crearT();
    // Canarias: el 14 a las 23:30 locales son las 23:30 UTC del 14.
    const { paciente, planExerciseId } = await escenario(t, "Atlantic/Canary");
    const realizadoEn = new Date("2026-12-14T23:30:00.000Z").getTime();

    await comoUsuario(t, paciente).mutation(
      api.executions.mutations.create,
      entrada(planExerciseId, realizadoEn),
    );
    await drenar(t);

    const [ejec] = await ejecuciones(t, paciente._id);
    expect(ejec.fecha).toBe("2026-12-14");
    const [sesion] = await sesiones(t, paciente._id);
    expect(sesion.fecha).toBe("2026-12-14");
    // Día ya terminado: la sesión no queda abierta.
    expect(sesion.estado).not.toBe("en_curso");
  });

  it("en Madrid, la misma hora UTC ya es el día 15", async () => {
    const t = crearT();
    const { paciente, planExerciseId } = await escenario(t, "Europe/Madrid");
    const realizadoEn = new Date("2026-12-14T23:30:00.000Z").getTime();

    await comoUsuario(t, paciente).mutation(
      api.executions.mutations.create,
      entrada(planExerciseId, realizadoEn),
    );
    await drenar(t);

    const [ejec] = await ejecuciones(t, paciente._id);
    expect(ejec.fecha).toBe("2026-12-15");
  });

  it("rechaza con REGISTRO_CADUCADO lo que tiene más de 48 h o viene del futuro", async () => {
    const t = crearT();
    const { paciente, planExerciseId } = await escenario(t);
    const como = comoUsuario(t, paciente);

    expect(
      await codigoDeError(
        como.mutation(
          api.executions.mutations.create,
          entrada(planExerciseId, AHORA.getTime() - 49 * HORA),
        ),
      ),
    ).toBe("REGISTRO_CADUCADO");
    expect(
      await codigoDeError(
        como.mutation(api.executions.mutations.createBatch, {
          entradas: [entrada(planExerciseId, AHORA.getTime() + 10 * 60_000)],
        }),
      ),
    ).toBe("REGISTRO_CADUCADO");
    expect(await ejecuciones(t, paciente._id)).toHaveLength(0);

    // Dentro de la ventana (47 h) se acepta.
    await como.mutation(
      api.executions.mutations.create,
      entrada(planExerciseId, AHORA.getTime() - 47 * HORA),
    );
    await drenar(t);
    expect(await ejecuciones(t, paciente._id)).toHaveLength(1);
  });

  it("sin realizadoEn (apps instaladas) se fecha con la hora de llegada y la sesión de hoy sigue abierta", async () => {
    const t = crearT();
    const { paciente, planExerciseId } = await escenario(t);
    // Dos ejercicios esperados para que uno solo no auto-cierre.
    await t.run(async (ctx) => {
      const pe = await ctx.db.get(planExerciseId);
      await ctx.db.insert("planExercises", {
        tipo: "repeticiones",
        planId: pe!.planId,
        exerciseId: pe!.exerciseId,
        sort: 1,
      });
    });

    await comoUsuario(t, paciente).mutation(
      api.executions.mutations.create,
      entrada(planExerciseId),
    );
    await drenar(t);

    const [ejec] = await ejecuciones(t, paciente._id);
    expect(ejec.fecha).toBe("2026-12-15");
    const [sesion] = await sesiones(t, paciente._id);
    expect(sesion.estado).toBe("en_curso");
  });

  it("una ejecución tardía en la sesión de ayer ya cerrada por el cron la deja cerrada y con el rollup correcto", async () => {
    const t = crearT();
    const { paciente, clinicId, planExerciseId } = await escenario(t);
    // Sesión de ayer cerrada por el cron sin nada hecho.
    // Con triggers: la sesión entra en el agregado `sessionsByClinic` como en
    // producción (si no, el `patch` del cierre no la encuentra).
    const sessionId = await t.run(async (ctx) =>
      triggers.wrapDB(ctx as MutationCtx).db.insert("sessions", {
        pacienteId: paciente._id,
        clinicId,
        fecha: "2026-12-14",
        fechaInicio: "2026-12-14T09:00:00.000Z",
        estado: "en_curso",
        planIds: [],
      }),
    );
    await t.mutation(internal.sessions.internal.close, {
      sessionId,
      motivoCierre: "cron_nocturno",
    });
    await drenar(t);
    const antes = await t.run(async (ctx) => ctx.db.get(sessionId));
    expect(antes!.estado).toBe("completada_parcial");

    const realizadoEn = new Date("2026-12-14T19:00:00.000Z").getTime();
    const como = comoUsuario(t, paciente);
    const id1 = await como.mutation(
      api.executions.mutations.create,
      entrada(planExerciseId, realizadoEn),
    );
    // Reintento de la misma creación (respuesta perdida): no duplica.
    const id2 = await como.mutation(
      api.executions.mutations.create,
      entrada(planExerciseId, realizadoEn),
    );
    await drenar(t);
    expect(id2).toBe(id1);

    const despues = await t.run(async (ctx) => ctx.db.get(sessionId));
    expect(despues!.estado).toBe("completada");
    expect(despues!.totalCompletados).toBe(1);
    expect(await ejecuciones(t, paciente._id)).toHaveLength(1);
    expect(await sesiones(t, paciente._id)).toHaveLength(1);

    const rollup = await t.run(async (ctx) =>
      ctx.db
        .query("dailyPatientRollup")
        .filter((q) =>
          q.and(
            q.eq(q.field("pacienteId"), paciente._id),
            q.eq(q.field("fecha"), "2026-12-14"),
          ),
        )
        .first(),
    );
    expect(rollup?.totalCompletados).toBe(1);
  });
});

describe("sesión cerrada cuyos conteos cambian", () => {
  it("recalcula el estado: no queda «completada» con ejercicios pendientes", async () => {
    const t = crearT();
    const { paciente, planExerciseId } = await escenario(t);

    // 1 de 1: se auto-cierra como completada.
    await comoUsuario(t, paciente).mutation(
      api.executions.mutations.create,
      entrada(planExerciseId),
    );
    await drenar(t);
    const [cerrada] = await sesiones(t, paciente._id);
    expect(cerrada.estado).toBe("completada");

    // El plan del día gana un ejercicio y se recalculan los conteos.
    await t.run(async (ctx) => {
      const pe = await ctx.db.get(planExerciseId);
      await ctx.db.insert("planExercises", {
        tipo: "repeticiones",
        planId: pe!.planId,
        exerciseId: pe!.exerciseId,
        sort: 1,
      });
    });
    await t.mutation(
      internal.sessions.internal.recomputeAggregatesAndCheckAutoClose,
      {
        sessionId: cerrada._id,
      },
    );
    await drenar(t);

    const despues = await t.run(async (ctx) => ctx.db.get(cerrada._id));
    expect(despues!.totalEsperados).toBe(2);
    expect(despues!.totalCompletados).toBe(1);
    expect(despues!.estado).toBe("completada_parcial");
  });
});
