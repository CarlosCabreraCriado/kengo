/**
 * Regresión S02 (plan `seguridad`): `accessTokens.queries.listByUser` exponía
 * los enlaces mágicos de cualquier usuario a quien tuviera sesión.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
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
  const paciente = await crearUsuario(t);
  const fisio = await crearUsuario(t);
  const ajeno = await crearUsuario(t);
  await crearMembresia(t, paciente, clinica, "paciente");
  await crearMembresia(t, fisio, clinica, "fisio");
  await crearMembresia(t, ajeno, otra, "fisio");
  await t.run(async (ctx) =>
    ctx.db.insert("accessTokens", {
      userId: paciente._id,
      token: "token-secreto-0123456789",
      usosActuales: 0,
      activo: true,
      creadoPor: fisio._id,
    }),
  );
  return { t, paciente, fisio, ajeno };
}

describe("accessTokens.queries.listByUser", () => {
  it("sin sesión → error", async () => {
    const { t, paciente } = await escenario();
    await expect(
      t.query(api.accessTokens.queries.listByUser, { userId: paciente._id }),
    ).rejects.toThrow("No autenticado");
  });

  it("fisio de otra clínica → error", async () => {
    const { t, paciente, ajeno } = await escenario();
    await expect(
      comoUsuario(t, ajeno).query(api.accessTokens.queries.listByUser, {
        userId: paciente._id,
      }),
    ).rejects.toThrow("No tienes acceso a este recurso");
  });

  it("fisio de la clínica y el propio paciente → ok", async () => {
    const { t, paciente, fisio } = await escenario();
    const vistos = await comoUsuario(t, fisio).query(
      api.accessTokens.queries.listByUser,
      { userId: paciente._id },
    );
    expect(JSON.stringify(vistos)).toContain("token-secreto-0123456789");
    await expect(
      comoUsuario(t, paciente).query(api.accessTokens.queries.listByUser, {
        userId: paciente._id,
      }),
    ).resolves.toBeDefined();
  });

  it("titular staff (S03, D6) → lista vacía", async () => {
    const { t, paciente, fisio } = await escenario();
    const otra = await crearClinica(t);
    await crearMembresia(t, paciente, otra, "admin");
    const vistos = await comoUsuario(t, fisio).query(
      api.accessTokens.queries.listByUser,
      { userId: paciente._id },
    );
    expect(vistos.data).toEqual([]);
  });

  it("token antiguo de 31 días (S03, D9) → activo: false", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, paciente, fisio } = await escenario();
    vi.setSystemTime(Date.now() + 31 * 24 * 60 * 60 * 1000);
    const vistos = await comoUsuario(t, fisio).query(
      api.accessTokens.queries.listByUser,
      { userId: paciente._id },
    );
    expect(vistos.data[0]?.activo).toBe(false);
    expect(vistos.data[0]?.usosMaximos).toBe(10);
  });

  it("token sin límite con 10 usos (S03, D9) → activo: false", async () => {
    const { t, paciente, fisio } = await escenario();
    await t.run(async (ctx) => {
      const tok = await ctx.db
        .query("accessTokens")
        .withIndex("by_userId", (q) => q.eq("userId", paciente._id))
        .first();
      await ctx.db.patch(tok!._id, { usosActuales: 10 });
    });
    const vistos = await comoUsuario(t, fisio).query(
      api.accessTokens.queries.listByUser,
      { userId: paciente._id },
    );
    expect(vistos.data[0]?.activo).toBe(false);
  });
});

afterEach(() => {
  vi.useRealTimers();
});
