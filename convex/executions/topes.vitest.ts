/**
 * S04 (plan `rendimiento`): los listados por paciente no aceptan rangos ni
 * tamaños sin tope.
 */
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
} from "../test.setup";

async function escenario() {
  const t = crearT();
  const clinica = await crearClinica(t);
  const fisio = await crearUsuario(t);
  const paciente = await crearUsuario(t);
  await crearMembresia(t, fisio, clinica, "fisio");
  await crearMembresia(t, paciente, clinica, "paciente");
  return { t, clinica, fisio, paciente };
}

describe("executions.listByPacienteInRange", () => {
  it("366 días → ok; 367 → RANGO_EXCEDIDO", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    const yo = comoUsuario(t, fisio);
    const base = { pacienteId: paciente._id, clinicId: clinica._id };
    await expect(
      yo.query(api.executions.queries.listByPacienteInRange, {
        ...base,
        desde: "2025-12-15",
        hasta: "2026-12-15",
      }),
    ).resolves.toEqual([]);
    await expect(
      yo.query(api.executions.queries.listByPacienteInRange, {
        ...base,
        desde: "2025-12-14",
        hasta: "2026-12-15",
      }),
    ).rejects.toThrow(/RANGO_EXCEDIDO/);
    await expect(
      yo.query(api.executions.queries.listByPacienteInRange, {
        ...base,
        desde: "2020-01-01",
        hasta: "2026-12-15",
        paginationOpts: { numItems: 10, cursor: null },
      }),
    ).rejects.toThrow(/RANGO_EXCEDIDO/);
  });
});

describe("sessions.listByPaciente", () => {
  it("devuelve las más recientes, en orden ascendente, con tope", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    await t.run(async (ctx) => {
      for (let i = 0; i < 370; i++) {
        const fecha = new Date(Date.UTC(2025, 0, 1 + i))
          .toISOString()
          .slice(0, 10);
        await ctx.db.insert("sessions", {
          pacienteId: paciente._id,
          clinicId: clinica._id,
          fecha,
          fechaInicio: `${fecha}T10:00:00.000Z`,
          estado: "completada",
        });
      }
    });
    const sesiones = await comoUsuario(t, fisio).query(
      api.sessions.queries.listByPaciente,
      { pacienteId: paciente._id, clinicId: clinica._id },
    );
    expect(sesiones).toHaveLength(366);
    expect(sesiones[0].fecha).toBe("2025-01-05");
    expect(sesiones[365].fecha).toBe("2026-01-05");
  });
});

describe("plans.getNextSessionForPatient", () => {
  it("un lookahead enorme no falla (tope de 60 días)", async () => {
    const { t, clinica, paciente } = await escenario();
    await expect(
      comoUsuario(t, paciente).query(
        api.plans.queries.getNextSessionForPatient,
        { clinicId: clinica._id, maxDaysLookahead: 100000 },
      ),
    ).resolves.toBeNull();
  });
});
