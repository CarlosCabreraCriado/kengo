/**
 * Regresión S02 (plan `seguridad`): `accessCodes.queries.listByClinic` no
 * exigía ni sesión, así que cualquiera leía los códigos de invitación.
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
  const otra = await crearClinica(t);
  const fisio = await crearUsuario(t);
  const paciente = await crearUsuario(t);
  const ajeno = await crearUsuario(t);
  await crearMembresia(t, fisio, clinica, "fisio");
  await crearMembresia(t, paciente, clinica, "paciente");
  await crearMembresia(t, ajeno, otra, "admin");
  await t.run(async (ctx) =>
    ctx.db.insert("accessCodes", {
      clinicId: clinica._id,
      codigo: "INVITA-1234",
      tipo: "fisioterapeuta",
      activo: true,
      usosActuales: 0,
      creadoPor: fisio._id,
    }),
  );
  return { t, clinica, fisio, paciente, ajeno };
}

describe("accessCodes.queries.listByClinic", () => {
  it("sin sesión → error", async () => {
    const { t, clinica } = await escenario();
    await expect(
      t.query(api.accessCodes.queries.listByClinic, { clinicId: clinica._id }),
    ).rejects.toThrow("No autenticado");
  });

  it("admin de otra clínica o paciente de la misma → error", async () => {
    const { t, clinica, ajeno, paciente } = await escenario();
    for (const quien of [ajeno, paciente]) {
      await expect(
        comoUsuario(t, quien).query(api.accessCodes.queries.listByClinic, {
          clinicId: clinica._id,
        }),
      ).rejects.toThrow("No tienes permisos");
    }
  });

  it("fisio de la clínica → ok", async () => {
    const { t, clinica, fisio } = await escenario();
    const codigos = await comoUsuario(t, fisio).query(
      api.accessCodes.queries.listByClinic,
      { clinicId: clinica._id },
    );
    expect(codigos.map((c) => c.codigo)).toEqual(["INVITA-1234"]);
  });
});
