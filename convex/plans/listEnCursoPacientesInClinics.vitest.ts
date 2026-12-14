/**
 * Regresión S02 (plan `seguridad`): `plans.queries.listEnCursoPacientesInClinics`
 * listaba los pacientes de cualquier clínica que se le pidiera.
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
  await crearMembresia(t, ajeno, otra, "fisio");
  return { t, clinica, otra, fisio, paciente, ajeno };
}

describe("plans.queries.listEnCursoPacientesInClinics", () => {
  it("sin sesión → error", async () => {
    const { t, clinica } = await escenario();
    await expect(
      t.query(api.plans.queries.listEnCursoPacientesInClinics, {
        clinicIds: [clinica._id],
      }),
    ).rejects.toThrow("No autenticado");
  });

  it("fisio de otra clínica, paciente, o lista que mezcla una ajena → error", async () => {
    const { t, clinica, otra, fisio, paciente, ajeno } = await escenario();
    const casos = [
      { quien: ajeno, clinicIds: [clinica._id] },
      { quien: paciente, clinicIds: [clinica._id] },
      { quien: fisio, clinicIds: [clinica._id, otra._id] },
    ];
    for (const { quien, clinicIds } of casos) {
      await expect(
        comoUsuario(t, quien).query(
          api.plans.queries.listEnCursoPacientesInClinics,
          { clinicIds },
        ),
      ).rejects.toThrow("No tienes permisos");
    }
  });

  it("fisio de la clínica → ok", async () => {
    const { t, clinica, fisio } = await escenario();
    const ids = await comoUsuario(t, fisio).query(
      api.plans.queries.listEnCursoPacientesInClinics,
      { clinicIds: [clinica._id] },
    );
    expect(ids).toEqual([]);
  });
});
