/**
 * Regresión S02 (plan `seguridad`, D5): `POST /api/auth/convex-set-password`
 * cambiaba la contraseña de cualquier email que se enviara en el cuerpo.
 * Ahora exige el JWT de Convex y toma el email de la identidad.
 */
import { describe, expect, it } from "vitest";
import { crearT, type T } from "./test.setup";

const ORIGEN = { Origin: "http://localhost:4200" };

async function registrar(t: T, email: string, password: string) {
  const res = await t.fetch("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...ORIGEN },
    body: JSON.stringify({ email, password, name: email }),
  });
  expect(res.status).toBe(200);
}

async function entra(t: T, email: string, password: string) {
  const res = await t.fetch("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...ORIGEN },
    body: JSON.stringify({ email, password }),
  });
  return res.status === 200;
}

function setPassword(cliente: Pick<T, "fetch">, body: Record<string, unknown>) {
  return cliente.fetch("/api/auth/convex-set-password", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...ORIGEN },
    body: JSON.stringify(body),
  });
}

describe("POST /api/auth/convex-set-password", () => {
  it("sin identidad → 401 y no toca la cuenta del email del cuerpo", async () => {
    const t = crearT();
    await registrar(t, "victima@test.kengo", "original-123");

    const res = await setPassword(t, {
      email: "victima@test.kengo",
      password: "robada-123",
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      success: false,
      message: "No autenticado",
    });
    expect(await entra(t, "victima@test.kengo", "original-123")).toBe(true);
    expect(await entra(t, "victima@test.kengo", "robada-123")).toBe(false);
  });

  it("con identidad cambia la contraseña propia e ignora un email ajeno", async () => {
    const t = crearT();
    await registrar(t, "yo@test.kengo", "mia-original-1");
    await registrar(t, "victima@test.kengo", "original-123");

    const res = await setPassword(
      t.withIdentity({ subject: "x", email: "yo@test.kengo" }),
      { email: "victima@test.kengo", password: "nueva-segura-1" },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true });

    expect(await entra(t, "yo@test.kengo", "nueva-segura-1")).toBe(true);
    expect(await entra(t, "victima@test.kengo", "original-123")).toBe(true);
    expect(await entra(t, "victima@test.kengo", "nueva-segura-1")).toBe(false);
  });
});
