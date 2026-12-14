/**
 * Regresión S04 (plan `seguridad`): los códigos de fisioterapeuta podían
 * crearse sin email y los canjeaba cualquiera que los viera.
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

describe("accessCodes.mutations.create", () => {
  it("código de fisio sin email → EMAIL_OBLIGATORIO y no se crea", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const fisio = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio");

    for (const email of [undefined, "", "   "]) {
      await expect(
        comoUsuario(t, fisio).mutation(api.accessCodes.mutations.create, {
          clinicId: clinica._id,
          tipo: "fisioterapeuta",
          email,
        }),
      ).rejects.toThrow(/EMAIL_OBLIGATORIO/);
    }
    const codigos = await t.run(async (ctx) =>
      ctx.db.query("accessCodes").collect(),
    );
    expect(codigos).toHaveLength(0);
  });
});
