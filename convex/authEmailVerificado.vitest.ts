/**
 * Plan `mantenimiento`, S03 (D11): toda prueba de posesión del buzón se anota
 * también en el `user` de Better-Auth, que desde la 1.6 borra la contraseña y
 * las sesiones de quien entra por enlace mágico con el email sin verificar.
 */
import { describe, expect, it } from "vitest";
import { api, components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  comoUsuario,
  crearPacientePendiente,
  crearT,
  crearUsuario,
  type T,
} from "./test.setup";

const JSON_ORIGEN = {
  "Content-Type": "application/json",
  Origin: "http://localhost:4200",
};
const PASSWORD = "original-123";

function post(t: T, ruta: string, body: Record<string, unknown>) {
  return t.fetch(ruta, {
    method: "POST",
    headers: JSON_ORIGEN,
    body: JSON.stringify(body),
  });
}

async function fila(t: T, email: string): Promise<Doc<"users">> {
  return (await t.run(async (ctx) =>
    ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique(),
  ))!;
}

/** Alta con contraseña: deja una sesión abierta y el email sin verificar. */
async function registrar(t: T, email: string): Promise<Doc<"users">> {
  const res = await post(t, "/api/auth/sign-up/email", {
    email,
    password: PASSWORD,
    name: "Persona Prueba",
  });
  expect(res.status).toBe(200);
  return await fila(t, email);
}

async function cuentaVerificada(t: T, email: string) {
  const cuenta = (await t.query(components.betterAuth.adapter.findOne, {
    model: "user",
    where: [{ field: "email", value: email }],
  })) as { emailVerified: boolean } | null;
  return cuenta?.emailVerified;
}

async function sesiones(t: T, user: Doc<"users">) {
  const res = (await t.query(components.betterAuth.adapter.findMany, {
    model: "session",
    where: [{ field: "userId", value: user.externalId }],
    paginationOpts: { numItems: 50, cursor: null },
  })) as { page: unknown[] };
  return res.page.length;
}

async function codigoRecuperacion(t: T, email: string, usado = false) {
  await t.run(async (ctx) =>
    ctx.db.insert("recoveryCodes", {
      email,
      codigo: "123456",
      expiration: new Date(Date.now() + 600_000).toISOString(),
      usado,
      intentos_fallidos: 0,
    }),
  );
}

async function codigoVerificacion(t: T, user: Doc<"users">, usado = false) {
  await t.run(async (ctx) =>
    ctx.db.insert("verificationCodes", {
      userId: user._id,
      codigo: "654321",
      expiration: new Date(Date.now() + 600_000).toISOString(),
      usado,
      intentos_fallidos: 0,
    }),
  );
}

describe("verificar el email con código", () => {
  it("marca también la cuenta de Better-Auth y conserva la sesión", async () => {
    const t = crearT();
    const user = await registrar(t, "codigo@test.kengo");
    expect(await cuentaVerificada(t, user.email)).toBe(false);
    await codigoVerificacion(t, user);

    const res = await comoUsuario(t, user).action(
      api.auth.actions.verifyEmail,
      { codigo: "654321" },
    );
    expect(res.success).toBe(true);
    expect((await fila(t, user.email)).emailVerified).toBe(true);
    expect(await cuentaVerificada(t, user.email)).toBe(true);
    expect(await sesiones(t, user)).toBe(1);
  });

  it("no marca una cuenta cuyo email no es el del perfil", async () => {
    const t = crearT();
    const user = await registrar(t, "cuenta@test.kengo");
    await t.run(async (ctx) =>
      ctx.db.patch(user._id, { email: "otro@test.kengo" }),
    );
    await t.mutation(internal.auth.mutations.markEmailVerified, {
      userId: user._id,
    });
    expect(await cuentaVerificada(t, "cuenta@test.kengo")).toBe(false);
  });
});

describe("recuperar la contraseña con código", () => {
  const recuperar = (t: T, email: string, codigo = "123456") =>
    post(t, "/api/auth/convex-reset-password", {
      email,
      codigo,
      nuevaPassword: "recuperada-123",
    });

  it("cuenta existente: verifica y cierra las sesiones previas", async () => {
    const t = crearT();
    const user = await registrar(t, "existente@test.kengo");
    await codigoRecuperacion(t, user.email);
    expect(await sesiones(t, user)).toBe(1);

    expect((await recuperar(t, user.email)).status).toBe(200);
    expect(await cuentaVerificada(t, user.email)).toBe(true);
    expect((await fila(t, user.email)).emailVerified).toBe(true);
    expect(await sesiones(t, user)).toBe(0);
  });

  it("cuenta ya verificada: conserva sus sesiones", async () => {
    const t = crearT();
    const user = await registrar(t, "verificada@test.kengo");
    await t.mutation(internal.auth.mutations.markEmailVerified, {
      userId: user._id,
    });
    await codigoRecuperacion(t, user.email);

    expect((await recuperar(t, user.email)).status).toBe(200);
    expect(await sesiones(t, user)).toBe(1);
  });

  it("paciente pendiente: la cuenta nueva nace verificada", async () => {
    const t = crearT();
    const pendiente = await crearPacientePendiente(t);
    await codigoRecuperacion(t, pendiente.email);

    expect((await recuperar(t, pendiente.email)).status).toBe(200);
    expect(await cuentaVerificada(t, pendiente.email)).toBe(true);
    expect((await fila(t, pendiente.email)).emailVerified).toBe(true);
  });

  it("código incorrecto: no marca nada", async () => {
    const t = crearT();
    const user = await registrar(t, "malcodigo@test.kengo");
    await codigoRecuperacion(t, user.email);

    expect((await recuperar(t, user.email, "000000")).status).toBe(400);
    expect(await cuentaVerificada(t, user.email)).toBe(false);
    expect(await sesiones(t, user)).toBe(1);
  });
});

describe("auth.onCreate", () => {
  it("no degrada un email que ya estaba verificado", async () => {
    const t = crearT();
    const email = "importado@test.kengo";
    await crearUsuario(t, {
      email,
      externalId: `pending-${email}`,
      emailVerified: true,
    });
    await t.mutation(internal.auth.mutations.grantRelink, { email });
    const user = await registrar(t, email);
    expect(user.externalId.startsWith("pending-")).toBe(false);
    expect(user.emailVerified).toBe(true);
  });
});

describe("migración marcarEmailsVerificados", () => {
  const { run, pagina } = internal.migrations.marcarEmailsVerificados;

  async function escenario(t: T) {
    const porPerfil = await registrar(t, "perfil@test.kengo");
    await t.run(async (ctx) =>
      ctx.db.patch(porPerfil._id, { emailVerified: true }),
    );
    await codigoVerificacion(t, await registrar(t, "cverif@test.kengo"), true);
    await registrar(t, "crecup@test.kengo");
    await codigoRecuperacion(t, "crecup@test.kengo", true);

    // No se marcan: sin prueba, con el código sin usar, con otro email en el
    // perfil, sin activar y sin cuenta en Better-Auth.
    await registrar(t, "sinprueba@test.kengo");
    await codigoRecuperacion(t, "sinprueba@test.kengo");
    const cambiado = await registrar(t, "cambiado@test.kengo");
    await t.run(async (ctx) =>
      ctx.db.patch(cambiado._id, {
        email: "nuevo@test.kengo",
        emailVerified: true,
      }),
    );
    await crearPacientePendiente(t);
    await crearUsuario(t);

    const hecha = await registrar(t, "hecha@test.kengo");
    await t.mutation(internal.auth.mutations.markEmailVerified, {
      userId: hecha._id,
    });
  }

  const esperado = {
    revisados: 8,
    porMarcar: 3,
    porMarcarSoloPorCodigo: 2,
    yaVerificados: 1,
    sinPrueba: 1,
    emailDistinto: 1,
    sinActivar: 1,
    sinCuenta: 1,
  };

  it("la simulación cuenta y no escribe", async () => {
    const t = crearT();
    await escenario(t);
    expect(await t.action(run, {})).toEqual({ aplicado: false, ...esperado });
    expect(await cuentaVerificada(t, "perfil@test.kengo")).toBe(false);
    expect(await t.action(run, {})).toEqual({ aplicado: false, ...esperado });
  });

  it("con apply marca solo a quien tiene prueba; después da 0", async () => {
    const t = crearT();
    await escenario(t);
    expect(await t.action(run, { apply: true })).toEqual({
      aplicado: true,
      ...esperado,
    });

    for (const email of ["perfil", "cverif", "crecup"]) {
      const user = await fila(t, `${email}@test.kengo`);
      expect(await cuentaVerificada(t, user.email)).toBe(true);
      expect(user.emailVerified).toBe(true);
      expect(await sesiones(t, user)).toBe(1);
    }
    expect(await cuentaVerificada(t, "sinprueba@test.kengo")).toBe(false);
    expect(await cuentaVerificada(t, "cambiado@test.kengo")).toBe(false);

    expect(await t.action(run, {})).toMatchObject({
      porMarcar: 0,
      yaVerificados: 4,
    });
  });

  it("recorre varias páginas", async () => {
    const t = crearT();
    await escenario(t);
    let cursor: string | null = null;
    let porMarcar = 0;
    let paginas = 0;
    for (;;) {
      const lote: {
        recuentos: { porMarcar: number };
        continueCursor: string;
        isDone: boolean;
      } = await t.mutation(pagina, { cursor, numItems: 3 });
      porMarcar += lote.recuentos.porMarcar;
      paginas++;
      if (lote.isDone) break;
      cursor = lote.continueCursor;
    }
    expect(paginas).toBeGreaterThan(1);
    expect(porMarcar).toBe(3);
  });
});
