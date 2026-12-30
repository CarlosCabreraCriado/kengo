/**
 * Regresión S03 (plan `seguridad`): enlaces mágicos solo para pacientes puros
 * (D6) y con caducidad a 30 días / 10 usos, también los ya emitidos (D9).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

const DIA_MS = 24 * 60 * 60 * 1000;

async function escenario() {
  const t = crearT();
  const clinica = await crearClinica(t);
  const otra = await crearClinica(t);
  const fisio = await crearUsuario(t);
  const paciente = await crearUsuario(t);
  // Staff en otra clínica que además es paciente de la del fisio.
  const staff = await crearUsuario(t);
  await crearMembresia(t, fisio, clinica, "fisio");
  await crearMembresia(t, paciente, clinica, "paciente");
  await crearMembresia(t, staff, clinica, "paciente");
  await crearMembresia(t, staff, otra, "admin");
  return { t, clinica, fisio, paciente, staff };
}

async function insertarToken(
  t: T,
  userId: Id<"users">,
  creadoPor: Id<"users">,
  token: string,
  extra: {
    usosActuales?: number;
    usosMaximos?: number;
    fechaExpiracion?: string;
  } = {},
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("accessTokens", {
      userId,
      token,
      usosActuales: extra.usosActuales ?? 0,
      usosMaximos: extra.usosMaximos,
      fechaExpiracion: extra.fechaExpiracion,
      activo: true,
      creadoPor,
    }),
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("accessTokens.mutations.create", () => {
  it("staff → ENLACE_SOLO_PACIENTES", async () => {
    const { t, clinica, fisio, staff } = await escenario();
    await expect(
      comoUsuario(t, fisio).mutation(api.accessTokens.mutations.create, {
        userId: staff._id,
        clinicId: clinica._id,
      }),
    ).rejects.toThrow(
      /ENLACE_SOLO_PACIENTES|solo están disponibles para pacientes/,
    );
  });

  it("paciente → topes de 30 días y 10 usos aunque se pidan más", async () => {
    const { t, clinica, fisio, paciente } = await escenario();
    const { id } = await comoUsuario(t, fisio).mutation(
      api.accessTokens.mutations.create,
      {
        userId: paciente._id,
        clinicId: clinica._id,
        usosMaximos: 500,
        diasExpiracion: 365,
      },
    );
    const tok = await t.run(async (ctx) =>
      ctx.db.get(id as Id<"accessTokens">),
    );
    expect(tok?.usosMaximos).toBe(10);
    const dias =
      (new Date(tok!.fechaExpiracion!).getTime() - Date.now()) / DIA_MS;
    expect(dias).toBeLessThanOrEqual(30);
    expect(dias).toBeGreaterThan(29);
  });
});

describe("accessTokens.mutations.validateAndConsume", () => {
  it("enlace antiguo de un usuario staff → rechazado sin consumir", async () => {
    const { t, fisio, staff } = await escenario();
    const id = await insertarToken(t, staff._id, fisio._id, "tok-staff");
    const r = await t.mutation(
      internal.accessTokens.mutations.validateAndConsume,
      {
        token: "tok-staff",
      },
    );
    expect(r.valid).toBe(false);
    const tok = await t.run(async (ctx) => ctx.db.get(id));
    expect(tok?.usosActuales).toBe(0);
  });

  it("token sin caducidad de hace 31 días → TOKEN_EXPIRADO", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, fisio, paciente } = await escenario();
    await insertarToken(t, paciente._id, fisio._id, "tok-viejo");
    vi.setSystemTime(Date.now() + 31 * DIA_MS);
    const r = await t.mutation(
      internal.accessTokens.mutations.validateAndConsume,
      {
        token: "tok-viejo",
      },
    );
    expect(r).toEqual({ valid: false, error: "TOKEN_EXPIRADO" });
  });

  it("token sin límite con 10 usos → TOKEN_AGOTADO", async () => {
    const { t, fisio, paciente } = await escenario();
    await insertarToken(t, paciente._id, fisio._id, "tok-gastado", {
      usosActuales: 10,
    });
    const r = await t.mutation(
      internal.accessTokens.mutations.validateAndConsume,
      {
        token: "tok-gastado",
      },
    );
    expect(r).toEqual({ valid: false, error: "TOKEN_AGOTADO" });
  });

  it("token vigente de paciente → válido y consume un uso", async () => {
    const { t, fisio, paciente } = await escenario();
    const id = await insertarToken(t, paciente._id, fisio._id, "tok-ok");
    const r = await t.mutation(
      internal.accessTokens.mutations.validateAndConsume,
      {
        token: "tok-ok",
      },
    );
    expect(r.valid).toBe(true);
    const tok = await t.run(async (ctx) => ctx.db.get(id));
    expect(tok?.usosActuales).toBe(1);
  });
});

describe("accessTokens.mutations.getOrCreateForUser", () => {
  it("staff → null", async () => {
    const { t, fisio, staff } = await escenario();
    const r = await t.mutation(
      internal.accessTokens.mutations.getOrCreateForUser,
      {
        pacienteId: staff._id,
        creadoPor: fisio._id,
      },
    );
    expect(r).toBeNull();
  });

  it("existente agotado → crea uno nuevo con 10 usos", async () => {
    const { t, fisio, paciente } = await escenario();
    await insertarToken(t, paciente._id, fisio._id, "tok-agotado", {
      usosActuales: 10,
    });
    const r = await t.mutation(
      internal.accessTokens.mutations.getOrCreateForUser,
      {
        pacienteId: paciente._id,
        creadoPor: fisio._id,
      },
    );
    expect(r?.token).toBeDefined();
    expect(r?.token).not.toBe("tok-agotado");
    const nuevo = await t.run(async (ctx) =>
      ctx.db
        .query("accessTokens")
        .withIndex("by_token", (q) => q.eq("token", r!.token))
        .unique(),
    );
    expect(nuevo?.usosMaximos).toBe(10);
    expect(nuevo?.fechaExpiracion).toBeDefined();
  });

  it("existente vigente con margen → lo reutiliza", async () => {
    const { t, fisio, paciente } = await escenario();
    await insertarToken(t, paciente._id, fisio._id, "tok-vigente");
    const r = await t.mutation(
      internal.accessTokens.mutations.getOrCreateForUser,
      {
        pacienteId: paciente._id,
        creadoPor: fisio._id,
      },
    );
    expect(r?.token).toBe("tok-vigente");
  });
});

describe("accessTokens.actions.sendByEmail", () => {
  it("destinatario staff → error legible", async () => {
    const { t, clinica, fisio, staff } = await escenario();
    await expect(
      comoUsuario(t, fisio).action(api.accessTokens.actions.sendByEmail, {
        userId: staff._id,
        clinicId: clinica._id,
      }),
    ).rejects.toThrow(
      /ENLACE_SOLO_PACIENTES|solo están disponibles para pacientes/,
    );
  });
});
