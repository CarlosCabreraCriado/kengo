/**
 * Regresión S06 (plan `seguridad`): sin `clinicId`, un fisio recibía los
 * planes, sesiones, ejecuciones y rollups de un paciente en clínicas que no
 * comparte con él. El paciente, sin `clinicId`, sigue viendo todo lo suyo.
 */
import { describe, expect, it } from "vitest";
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

const HOY = "2026-12-14";

async function sembrarClinica(
  t: T,
  paciente: Doc<"users">,
  fisio: Doc<"users">,
  clinicId: Id<"clinics">,
  titulo: string,
) {
  return await t.run(async (ctx) => {
    const planId = await ctx.db.insert("plans", {
      titulo,
      estado: "activo",
      fechaInicio: "2026-12-01",
      pacienteId: paciente._id,
      fisioId: fisio._id,
      clinicId,
      version: 1,
    });
    const exerciseId = await ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: `Ejercicio ${titulo}`,
    } as never);
    const planExerciseId = await ctx.db.insert("planExercises", {
      tipo: "repeticiones",
      planId,
      exerciseId,
      sort: 0,
    });
    const sessionId = await ctx.db.insert("sessions", {
      pacienteId: paciente._id,
      clinicId,
      fecha: HOY,
      fechaInicio: `${HOY}T10:00:00.000Z`,
      estado: "completada",
      planIds: [planId],
      totalCompletados: 1,
    });
    await ctx.db.insert("exerciseExecutions", {
      sessionId,
      planExerciseId,
      pacienteId: paciente._id,
      planId,
      clinicId,
      fecha: HOY,
      fechaHora: `${HOY}T10:05:00.000Z`,
      completado: true,
    });
    return { planId, sessionId };
  });
}

async function escenario() {
  const t = crearT();
  const clinicaA = await crearClinica(t);
  const clinicaB = await crearClinica(t);
  const fisioA = await crearUsuario(t);
  const fisioB = await crearUsuario(t);
  const paciente = await crearUsuario(t);
  await crearMembresia(t, fisioA, clinicaA, "fisio");
  await crearMembresia(t, fisioB, clinicaB, "fisio");
  await crearMembresia(t, paciente, clinicaA, "paciente");
  await crearMembresia(t, paciente, clinicaB, "paciente");
  const a = await sembrarClinica(t, paciente, fisioA, clinicaA._id, "Plan A");
  const b = await sembrarClinica(t, paciente, fisioB, clinicaB._id, "Plan B");
  return { t, clinicaA, clinicaB, fisioA, fisioB, paciente, a, b };
}

describe("aislamiento por clínica sin clinicId", () => {
  it("fisio de A no recibe nada de B", async () => {
    const { t, fisioA, paciente, a, clinicaA } = await escenario();
    const yo = comoUsuario(t, fisioA);
    const pacienteId = paciente._id;

    const planes = await yo.query(api.plans.queries.listByPaciente, {
      pacienteId,
    });
    expect(planes.map((p) => p._id)).toEqual([a.planId]);

    const activos = await yo.query(api.plans.queries.getActiveAndFuture, {
      pacienteId,
    });
    expect(activos.map((p) => p._id)).toEqual([a.planId]);

    const sesiones = await yo.query(api.sessions.queries.listByPaciente, {
      pacienteId,
    });
    expect(sesiones.map((s) => s._id)).toEqual([a.sessionId]);

    const recientes = await yo.query(
      api.sessions.queries.listRecentByPaciente,
      { pacienteId },
    );
    expect(recientes.map((s) => s.sessionId)).toEqual([a.sessionId]);

    const delDia = await yo.query(
      api.sessions.queries.getByPacienteAndDateWithExecutions,
      { pacienteId, fecha: HOY },
    );
    expect(delDia.map((s) => s._id)).toEqual([a.sessionId]);

    const ejecuciones = await yo.query(
      api.executions.queries.listByPacienteAndDate,
      { pacienteId, fecha: HOY },
    );
    expect(ejecuciones.map((e) => e.clinicId)).toEqual([clinicaA._id]);

    const rango = (await yo.query(
      api.executions.queries.listByPacienteInRange,
      { pacienteId, desde: "2026-12-01", hasta: HOY },
    )) as Doc<"exerciseExecutions">[];
    expect(rango.map((e) => e.clinicId)).toEqual([clinicaA._id]);
  });

  it("listByPacienteInRange con clinicId ajena → error", async () => {
    const { t, fisioA, paciente, clinicaB } = await escenario();
    await expect(
      comoUsuario(t, fisioA).query(
        api.executions.queries.listByPacienteInRange,
        {
          pacienteId: paciente._id,
          clinicId: clinicaB._id,
          desde: "2026-12-01",
        },
      ),
    ).rejects.toThrow();
  });

  it("fisio de las dos clínicas ve ambas", async () => {
    const { t, clinicaB, fisioA, paciente } = await escenario();
    await crearMembresia(t, fisioA, clinicaB, "fisio");
    const planes = await comoUsuario(t, fisioA).query(
      api.plans.queries.listByPaciente,
      { pacienteId: paciente._id },
    );
    expect(planes).toHaveLength(2);
    const sesiones = await comoUsuario(t, fisioA).query(
      api.sessions.queries.listByPaciente,
      { pacienteId: paciente._id },
    );
    expect(sesiones).toHaveLength(2);
  });

  it("el propio paciente sin clinicId ve todo lo suyo", async () => {
    const { t, paciente } = await escenario();
    const yo = comoUsuario(t, paciente);
    expect(await yo.query(api.plans.queries.listByPaciente, {})).toHaveLength(
      2,
    );
    expect(
      await yo.query(api.sessions.queries.listByPaciente, {
        pacienteId: paciente._id,
      }),
    ).toHaveLength(2);
    const rango = (await yo.query(
      api.executions.queries.listByPacienteInRange,
      { desde: "2026-12-01", hasta: HOY },
    )) as Doc<"exerciseExecutions">[];
    expect(rango).toHaveLength(2);
  });
});
