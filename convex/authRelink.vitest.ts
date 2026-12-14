/**
 * Regresión S04 (plan `seguridad`, D12): un alta directa en
 * `/api/auth/sign-up/email` con el email de un paciente pendiente de activar
 * ocupaba su cuenta. Ahora el trigger `auth.ts:onCreate` solo revincula la
 * fila `pending-<email>` con un permiso de `relinkGrants`, que solo escriben
 * los flujos propios de activación.
 */
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import {
  crearClinica,
  crearMembresia,
  crearPacientePendiente,
  crearT,
  crearUsuario,
  type T,
} from "./test.setup";

const ORIGEN = { Origin: "http://localhost:4200" };
const JSON_ORIGEN = { "Content-Type": "application/json", ...ORIGEN };

function altaDirecta(t: T, email: string, password = "atacante-123") {
  return t.fetch("/api/auth/sign-up/email", {
    method: "POST",
    headers: JSON_ORIGEN,
    body: JSON.stringify({ email, password, name: "Atacante" }),
  });
}

async function entra(t: T, email: string, password: string) {
  const res = await t.fetch("/api/auth/sign-in/email", {
    method: "POST",
    headers: JSON_ORIGEN,
    body: JSON.stringify({ email, password }),
  });
  return res.status === 200;
}

async function filasUsers(t: T, email: string) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect(),
  );
}

async function permisos(t: T, email: string) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("relinkGrants")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect(),
  );
}

describe("auth.onCreate con fila pendiente (D12)", () => {
  it("alta directa sin permiso → rechazada, sin segundo users y sin sesión", async () => {
    const t = crearT();
    const pendiente = await crearPacientePendiente(t);

    const res = await altaDirecta(t, pendiente.email);
    expect(res.status).not.toBe(200);

    const filas = await filasUsers(t, pendiente.email);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.externalId).toBe(`pending-${pendiente.email}`);
    expect(await entra(t, pendiente.email, "atacante-123")).toBe(false);
  });

  it("alta directa con email nuevo sigue funcionando", async () => {
    const t = crearT();
    const res = await altaDirecta(t, "nuevo@test.kengo", "nuevo-123456");
    expect(res.status).toBe(200);
    const filas = await filasUsers(t, "nuevo@test.kengo");
    expect(filas).toHaveLength(1);
    expect(filas[0]!.externalId.startsWith("pending-")).toBe(false);
  });

  it("con permiso revincula la fila y consume el permiso", async () => {
    const t = crearT();
    const pendiente = await crearPacientePendiente(t);
    await t.mutation(internal.auth.mutations.grantRelink, {
      email: pendiente.email,
    });
    expect(await permisos(t, pendiente.email)).toHaveLength(1);

    const res = await altaDirecta(t, pendiente.email, "legitima-123");
    expect(res.status).toBe(200);

    const filas = await filasUsers(t, pendiente.email);
    expect(filas).toHaveLength(1);
    expect(filas[0]!._id).toBe(pendiente._id);
    expect(filas[0]!.externalId.startsWith("pending-")).toBe(false);
    expect(await permisos(t, pendiente.email)).toHaveLength(0);
  });

  it("grantRelink no crea permiso si la cuenta ya está activa", async () => {
    const t = crearT();
    const activo = await crearUsuario(t);
    const ok = await t.mutation(internal.auth.mutations.grantRelink, {
      email: activo.email,
    });
    expect(ok).toBe(false);
    expect(await permisos(t, activo.email)).toHaveLength(0);
  });

  it("recuperación de contraseña con código activa al paciente pendiente", async () => {
    const t = crearT();
    const pendiente = await crearPacientePendiente(t);
    await t.mutation(internal.auth.mutations.createRecoveryCode, {
      email: pendiente.email,
      codigo: "123456",
      expiration: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });

    const res = await t.fetch("/api/auth/convex-reset-password", {
      method: "POST",
      headers: JSON_ORIGEN,
      body: JSON.stringify({
        email: pendiente.email,
        codigo: "123456",
        nuevaPassword: "recuperada-123",
      }),
    });
    expect(res.status).toBe(200);

    const filas = await filasUsers(t, pendiente.email);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.externalId.startsWith("pending-")).toBe(false);
    expect(await entra(t, pendiente.email, "recuperada-123")).toBe(true);
  });

  it("enlace mágico (QR) + /magic-link/verify activa al paciente pendiente", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const fisio = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio");
    const pendiente = await crearPacientePendiente(t);
    await crearMembresia(t, pendiente, clinica, "paciente");
    await t.run(async (ctx) =>
      ctx.db.insert("accessTokens", {
        userId: pendiente._id,
        token: "token-qr-s04",
        usosActuales: 0,
        activo: true,
        creadoPor: fisio._id,
      }),
    );

    const res = await t.fetch("/api/auth/consume-access-token", {
      method: "POST",
      headers: JSON_ORIGEN,
      body: JSON.stringify({ token: "token-qr-s04" }),
    });
    expect(res.status).toBe(200);
    const { magicLinkToken } = (await res.json()) as { magicLinkToken: string };
    expect(await permisos(t, pendiente.email)).toHaveLength(1);

    const verify = await t.fetch(
      `/api/auth/magic-link/verify?token=${encodeURIComponent(magicLinkToken)}`,
      { method: "GET", headers: ORIGEN },
    );
    expect(verify.status).toBeLessThan(400);

    const filas = await filasUsers(t, pendiente.email);
    expect(filas).toHaveLength(1);
    expect(filas[0]!._id).toBe(pendiente._id);
    expect(filas[0]!.externalId.startsWith("pending-")).toBe(false);
    expect(await permisos(t, pendiente.email)).toHaveLength(0);
  });
});
