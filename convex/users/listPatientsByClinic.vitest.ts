/**
 * S04 (plan `rendimiento`): la búsqueda de `users.queries.listPatientsByClinic`
 * tomaba los 500 primeros resultados del índice global `search_users` y
 * filtraba después por clínica; con más coincidencias en otras clínicas,
 * los pacientes propios desaparecían.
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

describe("users.queries.listPatientsByClinic con búsqueda", () => {
  it("encuentra al paciente propio aunque haya más de 500 coincidencias en otra clínica", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const otra = await crearClinica(t);
    const fisio = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio");

    await t.run(async (ctx) => {
      for (let i = 0; i < 510; i++) {
        const id = await ctx.db.insert("users", {
          externalId: `ajeno-${i}`,
          email: `garcia${i}@otra.test`,
          emailVerified: true,
          firstName: "Ana",
          lastName: "García",
          searchableText: `ana garcía garcia${i}@otra.test`,
        });
        await ctx.db.insert("clinicMemberships", {
          userId: id,
          clinicId: otra._id,
          puesto: "paciente",
        });
      }
    });
    const propio = await crearUsuario(t, {
      firstName: "Ana",
      lastName: "García",
      email: "ana.propia@test.kengo",
      searchableText: "ana garcía ana.propia@test.kengo",
    });
    await crearMembresia(t, propio, clinica, "paciente");

    const r = await comoUsuario(t, fisio).query(
      api.users.queries.listPatientsByClinic,
      { clinicId: clinica._id, search: "garcía", limit: 200 },
    );
    expect(r.results.map((u) => u._id)).toEqual([propio._id]);
    expect(r.total).toBe(1);
  });

  it("busca por nombre, apellido, email y sin tildes, solo en la clínica", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const otra = await crearClinica(t);
    const fisio = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio");
    const lucia = await crearUsuario(t, {
      firstName: "Lucía",
      lastName: "Pérez Gómez",
      email: "lucia.p@correo.es",
      searchableText: "lucía pérez gómez lucia.p@correo.es",
    });
    await crearMembresia(t, lucia, clinica, "paciente");
    // Sin `searchableText` (filas antiguas): se usa nombre + email.
    const mario = await crearUsuario(t, {
      firstName: "Mario",
      lastName: "Ruiz",
      email: "mruiz@correo.es",
    });
    await crearMembresia(t, mario, clinica, "paciente");
    const ajena = await crearUsuario(t, {
      firstName: "Lucía",
      lastName: "Pérez",
      searchableText: "lucía pérez",
    });
    await crearMembresia(t, ajena, otra, "paciente");

    const buscar = async (search: string) =>
      (
        await comoUsuario(t, fisio).query(
          api.users.queries.listPatientsByClinic,
          { clinicId: clinica._id, search },
        )
      ).results.map((u) => u._id);

    expect(await buscar("lucia")).toEqual([lucia._id]);
    expect(await buscar("GÓMEZ")).toEqual([lucia._id]);
    expect(await buscar("perez luc")).toEqual([lucia._id]);
    expect(await buscar("correo")).toEqual([lucia._id, mario._id]);
    expect(await buscar("mruiz")).toEqual([mario._id]);
    expect(await buscar("rui")).toEqual([mario._id]);
    expect(await buscar("lucia ruiz")).toEqual([]);
    expect(await buscar("   ")).toEqual([lucia._id, mario._id]);
  });
});
