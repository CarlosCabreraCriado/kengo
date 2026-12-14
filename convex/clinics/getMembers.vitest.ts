/**
 * Regresión S06 (plan `seguridad`): un paciente leía el documento `users`
 * completo de todos los miembros de su clínica (`clinics.getMembers`) y la
 * lista de pacientes (`users.listPatientsByClinic`); y podía consultar el
 * responsable de otro paciente (`assignments.getFisioResponsable`).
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
  const fisio = await crearUsuario(t, {
    telefono: "600000000",
    numeroColegiado: "123",
    dni: "11111111H",
  } as never);
  const paciente = await crearUsuario(t);
  const otroPaciente = await crearUsuario(t, { dni: "22222222J" } as never);
  await crearMembresia(t, fisio, clinica, "fisio");
  await crearMembresia(t, paciente, clinica, "paciente");
  await crearMembresia(t, otroPaciente, clinica, "paciente");
  await t.run(async (ctx) =>
    ctx.db.insert("assignments", {
      pacienteId: otroPaciente._id,
      fisioId: fisio._id,
      clinicId: clinica._id,
    } as never),
  );
  return { t, clinica, fisio, paciente, otroPaciente };
}

describe("clinics.queries.getMembers", () => {
  it("paciente → solo staff con contacto profesional", async () => {
    const { t, clinica, fisio, paciente, otroPaciente } = await escenario();
    const miembros = await comoUsuario(t, paciente).query(
      api.clinics.queries.getMembers,
      { clinicId: clinica._id },
    );
    const ids = miembros.map((m) => m._id);
    expect(ids).toContain(fisio._id);
    expect(ids).not.toContain(otroPaciente._id);
    expect(ids).not.toContain(paciente._id);
    expect(miembros.every((m) => m.puesto !== "paciente")).toBe(true);
    const f = miembros.find((m) => m._id === fisio._id)!;
    expect(f).toMatchObject({
      email: fisio.email,
      telefono: "600000000",
      numeroColegiado: "123",
    });
    expect(f).not.toHaveProperty("dni");
    expect(f).not.toHaveProperty("externalId");
  });

  it("fisio → todos los miembros", async () => {
    const { t, clinica, fisio, otroPaciente } = await escenario();
    const miembros = await comoUsuario(t, fisio).query(
      api.clinics.queries.getMembers,
      { clinicId: clinica._id },
    );
    expect(miembros.map((m) => m._id)).toContain(otroPaciente._id);
  });
});

describe("users.queries.listPatientsByClinic", () => {
  it("paciente → error", async () => {
    const { t, clinica, paciente } = await escenario();
    await expect(
      comoUsuario(t, paciente).query(api.users.queries.listPatientsByClinic, {
        clinicId: clinica._id,
      }),
    ).rejects.toThrow("No tienes acceso a esta clínica");
  });

  it("fisio → ok", async () => {
    const { t, clinica, fisio } = await escenario();
    const res = await comoUsuario(t, fisio).query(
      api.users.queries.listPatientsByClinic,
      { clinicId: clinica._id },
    );
    expect(res.total).toBe(2);
  });
});

describe("assignments.queries", () => {
  it("getFisioResponsable de otro paciente, como paciente → error", async () => {
    const { t, clinica, paciente, otroPaciente } = await escenario();
    await expect(
      comoUsuario(t, paciente).query(
        api.assignments.queries.getFisioResponsable,
        { pacienteId: otroPaciente._id, clinicId: clinica._id },
      ),
    ).rejects.toThrow();
  });

  it("getFisioResponsable propio y listByClinic proyectado", async () => {
    const { t, clinica, fisio, otroPaciente } = await escenario();
    const propio = await comoUsuario(t, otroPaciente).query(
      api.assignments.queries.getFisioResponsable,
      { pacienteId: otroPaciente._id, clinicId: clinica._id },
    );
    expect(propio?.fisioId).toBe(fisio._id);

    const lista = await comoUsuario(t, fisio).query(
      api.assignments.queries.listByClinic,
      { clinicId: clinica._id },
    );
    expect(lista[0].paciente).toEqual({
      _id: otroPaciente._id,
      firstName: otroPaciente.firstName,
      lastName: otroPaciente.lastName,
      avatar: undefined,
    });
  });
});
