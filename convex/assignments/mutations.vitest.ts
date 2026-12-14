/**
 * Regresión S05 (plan `seguridad`): `assign` no validaba que paciente y
 * responsable pertenecieran a la clínica.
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
  await crearMembresia(t, fisio, clinica, "fisio");
  const paciente = await crearUsuario(t);
  await crearMembresia(t, paciente, clinica, "paciente");
  const ajeno = await crearUsuario(t);
  return { t, clinica, fisio, paciente, ajeno };
}

const asignaciones = (t: Awaited<ReturnType<typeof escenario>>["t"]) =>
  t.run(async (ctx) => ctx.db.query("assignments").collect());

describe("assignments.mutations.assign", () => {
  it("rechaza un responsable ajeno a la clínica", async () => {
    const { t, clinica, fisio, paciente, ajeno } = await escenario();
    await expect(
      comoUsuario(t, fisio).mutation(api.assignments.mutations.assign, {
        pacienteId: paciente._id,
        fisioId: ajeno._id,
        clinicId: clinica._id,
      }),
    ).rejects.toThrow(/responsable/);
    expect(await asignaciones(t)).toHaveLength(0);
  });

  it("rechaza un responsable que es paciente de la clínica", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    const otroPaciente = await crearUsuario(t);
    await crearMembresia(t, otroPaciente, clinica, "paciente");
    await expect(
      comoUsuario(t, fisio).mutation(api.assignments.mutations.assign, {
        pacienteId: paciente._id,
        fisioId: otroPaciente._id,
        clinicId: clinica._id,
      }),
    ).rejects.toThrow(/responsable/);
  });

  it("rechaza un paciente ajeno a la clínica", async () => {
    const { t, clinica, fisio, ajeno } = await escenario();
    await expect(
      comoUsuario(t, fisio).mutation(api.assignments.mutations.assign, {
        pacienteId: ajeno._id,
        fisioId: fisio._id,
        clinicId: clinica._id,
      }),
    ).rejects.toThrow(/paciente/);
    expect(await asignaciones(t)).toHaveLength(0);
  });

  it("asigna cuando ambos pertenecen a la clínica", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    await comoUsuario(t, fisio).mutation(api.assignments.mutations.assign, {
      pacienteId: paciente._id,
      fisioId: fisio._id,
      clinicId: clinica._id,
    });
    expect(await asignaciones(t)).toHaveLength(1);
  });
});
