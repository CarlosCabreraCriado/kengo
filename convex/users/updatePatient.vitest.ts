/**
 * Regresión S05 (plan `seguridad`): `updatePatient` reconciliaba membresías con
 * cualquier puesto (un fisio podía hacerse admin o degradar al propietario) y
 * escribía el email sin comprobar nada; `updateProfile` cambiaba el email
 * propio sin verificación.
 */
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearPacientePendiente,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

async function escenario() {
  const t = crearT();
  const owner = await crearUsuario(t);
  const clinica = await crearClinica(t, owner);
  await crearMembresia(t, owner, clinica, "admin");
  const fisio = await crearUsuario(t);
  await crearMembresia(t, fisio, clinica, "fisio");
  const paciente = await crearUsuario(t);
  await crearMembresia(t, paciente, clinica, "paciente");
  return { t, clinica, owner, fisio, paciente };
}

const membresias = (t: T, user: Doc<"users">) =>
  t.run(async (ctx) =>
    ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .collect(),
  );
const leer = (t: T, user: Doc<"users">) =>
  t.run(async (ctx) => (await ctx.db.get(user._id))!);

describe("users.mutations.updatePatient", () => {
  it("un fisio no puede darse admin editándose a sí mismo", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const fisio = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio", {
      tambienEsPaciente: true,
    });
    await expect(
      comoUsuario(t, fisio).mutation(api.users.mutations.updatePatient, {
        patientId: fisio._id,
        clinicId: clinica._id,
        clinicMemberships: [{ clinicId: clinica._id, puesto: "admin" }],
      }),
    ).rejects.toThrow(/NO_ACCESO/);
    expect((await membresias(t, fisio)).map((m) => m.puesto)).toEqual([
      "fisio",
    ]);
  });

  it("no crea membresías de staff para un paciente", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    for (const puesto of ["fisio", "admin"] as const) {
      await expect(
        comoUsuario(t, fisio).mutation(api.users.mutations.updatePatient, {
          patientId: paciente._id,
          clinicId: clinica._id,
          clinicMemberships: [{ clinicId: clinica._id, puesto }],
        }),
      ).rejects.toThrow(/NO_ACCESO/);
    }
    expect((await membresias(t, paciente)).map((m) => m.puesto)).toEqual([
      "paciente",
    ]);
  });

  it("no edita al propietario aunque también sea paciente", async () => {
    const { t, clinica, owner, fisio } = await escenario();
    await t.run(async (ctx) => {
      const m = (await ctx.db
        .query("clinicMemberships")
        .withIndex("by_userId", (q) => q.eq("userId", owner._id))
        .first())!;
      await ctx.db.patch(m._id, { tambienEsPaciente: true });
    });
    await expect(
      comoUsuario(t, fisio).mutation(api.users.mutations.updatePatient, {
        patientId: owner._id,
        clinicId: clinica._id,
        firstName: "Pirata",
        clinicMemberships: [{ clinicId: clinica._id, puesto: "paciente" }],
      }),
    ).rejects.toThrow(/NO_ACCESO/);
    expect((await leer(t, owner)).firstName).toBe(owner.firstName);
    expect((await membresias(t, owner)).map((m) => m.puesto)).toEqual([
      "admin",
    ]);
  });

  it("reenviar el mismo email (con otra caja) no falla y guarda el resto", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    await comoUsuario(t, fisio).mutation(api.users.mutations.updatePatient, {
      patientId: paciente._id,
      clinicId: clinica._id,
      firstName: "Nuevo",
      telefono: "600000000",
      email: ` ${paciente.email.toUpperCase()} `,
    });
    const despues = await leer(t, paciente);
    expect(despues.firstName).toBe("Nuevo");
    expect(despues.telefono).toBe("600000000");
    expect(despues.email).toBe(paciente.email);
  });

  it("el email de una cuenta activa no cambia", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    await expect(
      comoUsuario(t, fisio).mutation(api.users.mutations.updatePatient, {
        patientId: paciente._id,
        clinicId: clinica._id,
        email: "otro@test.kengo",
      }),
    ).rejects.toThrow(/EMAIL_NO_EDITABLE/);
    expect((await leer(t, paciente)).email).toBe(paciente.email);
  });

  it("corregir el email de un pendiente rechaza duplicados", async () => {
    const { t, clinica, fisio } = await escenario();
    const pendiente = await crearPacientePendiente(t);
    await crearMembresia(t, pendiente, clinica, "paciente");
    const otro = await crearUsuario(t, { email: "ocupado@test.kengo" });
    await expect(
      comoUsuario(t, fisio).mutation(api.users.mutations.updatePatient, {
        patientId: pendiente._id,
        clinicId: clinica._id,
        email: otro.email,
      }),
    ).rejects.toThrow(/EMAIL_EN_USO/);
    expect((await leer(t, pendiente)).email).toBe(pendiente.email);
  });

  it("corregir el email de un pendiente actualiza externalId y el código nominal", async () => {
    const { t, clinica, fisio } = await escenario();
    const pendiente = await crearPacientePendiente(t);
    await crearMembresia(t, pendiente, clinica, "paciente");
    const codigoId = await t.run(async (ctx) =>
      ctx.db.insert("accessCodes", {
        clinicId: clinica._id,
        codigo: "ABC123",
        tipo: "paciente",
        activo: true,
        usosActuales: 0,
        email: pendiente.email,
        creadoPor: fisio._id,
      }),
    );
    await comoUsuario(t, fisio).mutation(api.users.mutations.updatePatient, {
      patientId: pendiente._id,
      clinicId: clinica._id,
      email: "Corregido@Test.Kengo",
    });
    const despues = await leer(t, pendiente);
    expect(despues.email).toBe("corregido@test.kengo");
    expect(despues.externalId).toBe("pending-corregido@test.kengo");
    expect(despues.searchableText).toContain("corregido@test.kengo");
    const codigo = await t.run(async (ctx) => ctx.db.get(codigoId));
    expect(codigo?.email).toBe("corregido@test.kengo");
  });

  it("dar de baja la membresía de paciente aplica la cascada", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    const otra = await crearClinica(t);
    await crearMembresia(t, fisio, otra, "fisio");
    await crearMembresia(t, paciente, otra, "paciente");
    await t.run(async (ctx) =>
      ctx.db.insert("assignments", {
        pacienteId: paciente._id,
        fisioId: fisio._id,
        clinicId: clinica._id,
      }),
    );
    await comoUsuario(t, fisio).mutation(api.users.mutations.updatePatient, {
      patientId: paciente._id,
      clinicId: clinica._id,
      clinicMemberships: [{ clinicId: otra._id, puesto: "paciente" }],
    });
    expect((await membresias(t, paciente)).map((m) => m.clinicId)).toEqual([
      otra._id,
    ]);
    expect(
      await t.run(async (ctx) => ctx.db.query("assignments").collect()),
    ).toHaveLength(0);
  });
});

describe("users.mutations.updateProfile", () => {
  it("ignora el email y guarda el resto", async () => {
    const t = crearT();
    const user = await crearUsuario(t);
    await comoUsuario(t, user).mutation(api.users.mutations.updateProfile, {
      firstName: "Otro",
      email: "secuestro@test.kengo",
    });
    const despues = await leer(t, user);
    expect(despues.firstName).toBe("Otro");
    expect(despues.email).toBe(user.email);
  });
});
