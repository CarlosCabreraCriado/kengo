/**
 * Plan `mantenimiento`, S03: Better-Auth 1.6.
 *
 * - El robo de cuenta por pre-registro (GHSA-qq9h-g4jm-xgf3) está cerrado y el
 *   usuario legítimo conserva su contraseña y sus sesiones.
 * - Las apps instaladas llevan el cliente 1.5.3 y no se actualizan solas: sus
 *   peticiones, y su forma de leer las cookies, tienen que seguir sirviendo.
 */
import { describe, expect, it } from "vitest";
import { components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "./test.setup";

const ORIGEN_NATIVO = "https://app.kengoapp.local";
const PASSWORD = "original-123";

// ─── Cliente de las apps instaladas ──────────────────────────────────────────
// Copia de `crossDomainClient` de @convex-dev/better-auth 0.11.5: así guarda y
// reenvía las cookies. No actualizar junto con el paquete.

type CookieGuardada = { value: string; expires: string | null };

class AppInstalada {
  guardadas: Record<string, CookieGuardada> = {};
  constructor(private readonly t: T) {}

  get cookie() {
    return Object.entries(this.guardadas).reduce(
      (acc, [clave, { value, expires }]) =>
        expires && new Date(expires) < new Date()
          ? acc
          : `${acc}; ${clave}=${value}`,
      "",
    );
  }

  async pedir(ruta: string, body?: Record<string, unknown>) {
    const res = await this.t.fetch(ruta, {
      method: body ? "POST" : "GET",
      headers: {
        Origin: ORIGEN_NATIVO,
        "Better-Auth-Cookie": this.cookie,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const cabecera = res.headers.get("set-better-auth-cookie");
    for (const cookie of cabecera?.split(", ") ?? []) {
      const [par, ...atributos] = cookie.split("; ");
      const [clave, value] = par!.split("=");
      const attrs: Record<string, string | undefined> = {};
      for (const a of atributos) {
        const [nombre, valor] = a.split("=");
        attrs[nombre!.toLowerCase()] = valor;
      }
      const expira = attrs["expires"]
        ? new Date(attrs["expires"])
        : attrs["max-age"]
          ? new Date(Date.now() + Number(attrs["max-age"]) * 1000)
          : null;
      this.guardadas[clave!] = {
        value: value!,
        expires: expira?.toISOString() ?? null,
      };
    }
    return res;
  }

  entrar(email: string, password: string) {
    return this.pedir("/api/auth/sign-in/email", { email, password });
  }

  /** `getConvexToken()`: `fetch` directo, solo con la cabecera de la cookie. */
  tokenConvex() {
    return this.t.fetch("/api/auth/convex/token", {
      method: "GET",
      headers: { "Better-Auth-Cookie": this.cookie },
    });
  }

  /** Enlace mágico o QR: `consumirTokenAcceso()`. */
  async entrarConEnlace(token: string) {
    const res = await this.t.fetch("/api/auth/consume-access-token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGEN_NATIVO },
      body: JSON.stringify({ token }),
    });
    expect(res.status).toBe(200);
    const { magicLinkToken } = (await res.json()) as { magicLinkToken: string };
    return await this.pedir(
      `/api/auth/magic-link/verify?token=${encodeURIComponent(magicLinkToken)}`,
    );
  }
}

// ─── Datos ───────────────────────────────────────────────────────────────────

/** Alta con contraseña desde una app, que se queda con la sesión abierta. */
async function registrar(t: T, email: string) {
  const app = new AppInstalada(t);
  const res = await app.pedir("/api/auth/sign-up/email", {
    email,
    password: PASSWORD,
    name: "Persona Prueba",
  });
  expect(res.status).toBe(200);
  const user = (await t.run(async (ctx) =>
    ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique(),
  ))!;
  return { app, user };
}

/** El fisio da de alta como paciente ese email y le manda su enlace. */
async function enlaceDePaciente(t: T, user: Doc<"users">) {
  const clinica = await crearClinica(t);
  const fisio = await crearUsuario(t);
  await crearMembresia(t, fisio, clinica, "fisio");
  await crearMembresia(t, user, clinica, "paciente");
  const token = `enlace-${user._id}`;
  await t.run(async (ctx) =>
    ctx.db.insert("accessTokens", {
      userId: user._id,
      token,
      usosActuales: 0,
      activo: true,
      creadoPor: fisio._id,
    }),
  );
  return token;
}

describe("pre-registro de un email ajeno (GHSA-qq9h-g4jm-xgf3)", () => {
  it("al entrar su dueño por enlace, la contraseña y la sesión del atacante dejan de valer", async () => {
    const t = crearT();
    const atacante = await registrar(t, "victima@test.kengo");
    expect((await atacante.app.tokenConvex()).status).toBe(200);
    const enlace = await enlaceDePaciente(t, atacante.user);

    const victima = new AppInstalada(t);
    expect((await victima.entrarConEnlace(enlace)).status).toBeLessThan(400);
    expect((await victima.tokenConvex()).status).toBe(200);

    expect((await atacante.app.tokenConvex()).status).toBe(401);
    const otraVez = new AppInstalada(t);
    expect((await otraVez.entrar("victima@test.kengo", PASSWORD)).status).toBe(
      401,
    );
  });

  it("quien verificó su email con código conserva contraseña y sesiones", async () => {
    const t = crearT();
    const { app, user } = await registrar(t, "legitimo@test.kengo");
    await t.mutation(internal.auth.mutations.markEmailVerified, {
      userId: user._id,
    });
    const enlace = await enlaceDePaciente(t, user);

    const otroMovil = new AppInstalada(t);
    expect((await otroMovil.entrarConEnlace(enlace)).status).toBeLessThan(400);
    expect((await otroMovil.tokenConvex()).status).toBe(200);

    expect((await app.tokenConvex()).status).toBe(200);
    const conPassword = new AppInstalada(t);
    expect((await conPassword.entrar(user.email, PASSWORD)).status).toBe(200);
  });
});

describe("apps instaladas (cliente 1.5.3)", () => {
  it("login, token de Convex, sesión y cierre", async () => {
    const t = crearT();
    const { user } = await registrar(t, "app@test.kengo");

    const app = new AppInstalada(t);
    const login = await app.entrar(user.email, PASSWORD);
    expect(login.status).toBe(200);
    expect(await login.json()).toMatchObject({ user: { email: user.email } });
    expect(Object.keys(app.guardadas)).toContain("better-auth.session_token");

    const token = await app.tokenConvex();
    expect(token.status).toBe(200);
    const { token: jwt } = (await token.json()) as { token: string };
    const [, cuerpo] = jwt.split(".");
    expect(
      JSON.parse(atob(cuerpo!.replace(/-/g, "+").replace(/_/g, "/"))),
    ).toMatchObject({
      sub: user.externalId,
      email: user.email,
      aud: "convex",
    });

    const sesion = await app.pedir("/api/auth/get-session");
    expect(await sesion.json()).toMatchObject({ user: { email: user.email } });

    const antes = app.cookie;
    expect((await app.pedir("/api/auth/sign-out", {})).status).toBe(200);
    const res = await t.fetch("/api/auth/convex/token", {
      method: "GET",
      headers: { "Better-Auth-Cookie": antes },
    });
    expect(res.status).toBe(401);
  });

  it("contraseña incorrecta: 401 con el código que lee la app", async () => {
    const t = crearT();
    const { user } = await registrar(t, "mal@test.kengo");
    const res = await new AppInstalada(t).entrar(user.email, "otra-cosa-1");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      code: "INVALID_EMAIL_OR_PASSWORD",
    });
  });
});

describe("IP del cliente", () => {
  // Sin una IP fiable, Better-Auth 1.6 aplica un único límite de peticiones
  // para todos los usuarios (3 logins cada 10 s).
  it("sale de x-real-ip aunque x-forwarded-for traiga varias", async () => {
    const t = crearT();
    const { user } = await registrar(t, "ip@test.kengo");
    const res = await t.fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGEN_NATIVO,
        "x-real-ip": "203.0.113.7",
        "x-forwarded-for": "198.51.100.1, 100.64.0.3",
      },
      body: JSON.stringify({ email: user.email, password: PASSWORD }),
    });
    const { token } = (await res.json()) as { token: string };
    const sesion = await t.query(components.betterAuth.adapter.findOne, {
      model: "session",
      where: [{ field: "token", value: token }],
    });
    expect(sesion).toMatchObject({ ipAddress: "203.0.113.7" });
  });
});
