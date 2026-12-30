/**
 * Plan `mantenimiento`, S03: lo que Better-Auth 1.5.3 dejó escrito en la base
 * de datos sigue sirviendo. Si la versión nueva no supiera leer la clave de
 * firma, el hash de la contraseña o la cookie, se quedaría todo el mundo fuera.
 *
 * Los datos los generó la 1.5.3 en memoria, con el `BETTER_AUTH_SECRET` de
 * `vitest.convex.config.ts`: no son de ningún entorno real. No regenerarlos al
 * actualizar.
 */
import { describe, expect, it } from "vitest";
import { components } from "./_generated/api";
import { crearT, type T } from "./test.setup";

const EMAIL = "previo@test.kengo";
const PASSWORD = "original-123";
const COOKIE =
  "better-auth.session_token=5At5mBx1p3Kygf0QuPZSrt0Ce1Wfuj0E.ak0RTZZMcWLne%2ByIWbM7MNgcZwGEsS%2F8hRVs8UPMAc0%3D";
const TOKEN_SESION = "5At5mBx1p3Kygf0QuPZSrt0Ce1Wfuj0E";
const HASH_PASSWORD =
  "f393f039e47948ae5a20d80fb44aca07:e446d1438ba69063225c216aa0465fa1b2cbfe5e843e217b0471ed6abf526dd0284994033d08ec9cbf300c2875eaa9d1441531a43a95758902b635ab4f1d1cb6";
const JWKS = {
  publicKey:
    '{"kty":"RSA","n":"iKtUiTL7_yJm91ldl86mCaCOLgNibzgZQE6THVPf-GC_uTDBIasnpkb60PXiUWhwbKAwnSJqK5dMhpM9XHFfL1tfxgolNkx72c_i_N48sN0pPeCcWNnaMJuJaMSOo28NtH8r-9Ngw9dQ15bd1cbn3LaPMZoj1FfUIMgeuDKB5hQmz14Vu5k9eir15DE14NYWy_M2LXY67_VmryaFjUwvmeFxkukOcF4vs5_DIJKznU4du1VlhhdKCYRUHiWXxgfj8PLzUWxZkyB8wJ1j-v1jXhnMlJCt4P4tuOa-r4L4nU4ywapCnOytgipxBjhOWn3M7nmzR8Dch4F95EBudnldzQ","e":"AQAB"}',
  privateKey:
    '"f4029d5f66f1da365a3408a5fcd22bdf6a2b7908992151c43bcbc3fadecc2f832c9e69eadfeedfb61682c22c23abeec231b2591eb506d0ddb07c965ae0298d5147f6cedc951725eb9c60089b7739982d3e24feb5b0870299c7cd40ed151b6e0775f7f564a0a5152ab4aef9bdf30e66971d088179489639a16a8b6912522a2883264e452d6ef1f46159e3d5000ed7e7ac674805addd9e2a40d45c60e92c4514e392f13d0d3e4a071e8350c9f6f9dfd3bc88a3dd7dfae09e4298c64ccef96f63037ff96fb1b2761efd622410fb219ea507be9b13fe4563aabb88f12094d85c429502fefa90288e4ee46d470c9af6c3338c6b8972dd79cf3b4749e290d878ccf339d5182d68b63def840b81020ed2597a2b672cf175904d651bab62a5d6fcff3e6394f60f472d9946b32183cf6564cb2cee51e61e7024e15373333b5df8743eaae45eab7caf015fcbd12bf6afa23da642368d6a5f03ed7f4f2fc7a859594b3cb1b259797b87f2940b98eb5690abecb0dc68f8750ccdacf6618fda706744dc3de79675edb045e42d4c1dd956a150b2b2924ca3ac80b45be601cab8e9449768b6afb3929187168796a6eab1d1627b95a9337a6265029b9bfb589592aa21571c469162870ef7710a12a7cfc73749a69912594405e89fa4e0369d36a2ef1122c353878e76a1dd3144961b918a405bffac51bd4a8eb808e9409c8cd68b7b754c98db36efb8ed8294b7de2a1adcaafc36e572b2c33f66db116886731087ae201f6ed43e6e40f17d3e6eb6c9a45f09bf5ffd502f0622c79b961c84fb91fc310a45c298d684445b3ea2b45ff95e486a04d5a3e85fa8bc060384b160d988ea00cf8095cea94175b49d53b356c6ed7f30eb00d5044e8fbcd0e36bcc7e7a8799853cc60d9ae45139261f78139248d44fcf179c629cd1739f6477bcbb54bd571661e441ab734e2e69f15ac783767d5680ffe8d82dad31a7cb5de6a1cd74321ca2203eca158c5a43385c735f031a2479ae87b0b80d04a5fcf697baefe060e0c45eeb00ea5ceab92324797f63c5908a7d01e7260930cb456cdc6b272dfa224cd0eaa18bc301354000a13216695d55ff0ea9e627ad62d91a55ef7860a4a9771983ff71c8c7bc3c5a7e037daef983894c2a5fb5999534f4db9dd8f315cd123472a8ab8b8bbe183e333816cbc26c2fa010dc3e2f15d0ba20215ccf3fdee8f5b99671e012a2e219469dc10ca3b03f0c4255e21a67228418a0fa07498c82d9787ffb243c8aa80c205f72098dffe2384cbcbfc1f979381961fd57b4dceb781cd15fb9921ce84da451d5e372c2166eda6ee3656691ec17ac8635c41b9f26b4e1203080a20820b54c2255a5c582d941148ffa576fed217fe41a251004e534d6d249f4d0e2879f3f5a0ecf7338de2c27c860eb305ac40dc5f72289daed932eb29ba9051a59139479aa11ec4189aa622fa318b39058bb3ba292c226ad28e765c8b5b89bcbd0960dbedd5de462ed386b4b125b75f4a14792776e0b3cee2b019837c144eccb79368b364e273c364de0113800267c3354dcae4e0da7f71d42df8ad50f5907d1c891df62e420254e995c1b4792dcdd15a1789969fed25c475470e34613bfc327cefc4ee1df86487da01d948f3cfa8b770d085e6134a3fcadc126e30dfcb8e5f1de79639b968a1977ad9672fc6a89304dcf3e541dee60e1bbd73bbc6d89818682521c9ab6af291085f9e3cda52484f149118ffe16ce3729421a271cfb986aa68c87e53b4b0e20eed8d9f78faf72a0328dc6f0d1c8d7a55fbf3ca6d90eb76bfc60cbd35738300dc1a2d9133920517c05c2bd89b90743922fae5c77515895ec43fa749d299551da34b8292fdf40c1d67e5bb09dae69c7f049a8ea88bb89f47bb28cb9df612bd1f115e52ae45980a315e97c9ac61748afb046e772194f6e6f4822f0b0a62d902f74b1d54cf02ab36781a86e7a636adcad6ba754ea40f52eff690f1fa0849758bd41fb23abfa81f5133b12740e05d1937234726c980eed5975eb3fd347f7d3b8dbf4bd097b1473098d2c546de6486150a056f20079ab208135434ddcd9ee4938b8eda3fffc51fa774559cad98c708281df2770415fb44aaca1905ea8f8ee132f082e3d9d7ad43d3b0ac7cbfe0d98041fdded06af421664eac4686945ece0bf903fc64898bb36993f113ae34da8120d55f1b0c4b32eb6c52150f898d53d660ce5d9c7dc40b5376241a298837967874b4ee67d1ef07b61f3ef2debb68180a3ac04e40c201036946e30bb4025a6f20023472066b29180fc3f807b4f41e0b970ae8203d24f7f43e7b4ac9d191a01f3c12b344f9857c9f99b22a25a121ae8"',
};

async function sembrar(t: T) {
  const ahora = Date.now();
  const fechas = { createdAt: ahora - 86_400_000, updatedAt: ahora };
  const { create } = components.betterAuth.adapter;
  const user = (await t.mutation(create, {
    input: {
      model: "user",
      data: { name: "Previo", email: EMAIL, emailVerified: true, ...fechas },
    },
  })) as { _id: string };
  await t.mutation(create, {
    input: {
      model: "account",
      data: {
        accountId: user._id,
        providerId: "credential",
        userId: user._id,
        password: HASH_PASSWORD,
        ...fechas,
      },
    },
  });
  await t.mutation(create, {
    input: {
      model: "session",
      data: {
        token: TOKEN_SESION,
        userId: user._id,
        expiresAt: ahora + 86_400_000,
        ipAddress: "127.0.0.1",
        userAgent: "",
        ...fechas,
      },
    },
  });
  await t.mutation(create, {
    input: { model: "jwks", data: { ...JWKS, createdAt: ahora - 86_400_000 } },
  });
  return user._id;
}

async function clavesDeFirma(t: T) {
  const res = await t.fetch("/api/auth/convex/jwks", { method: "GET" });
  expect(res.status).toBe(200);
  return ((await res.json()) as { keys: { n: string }[] }).keys;
}

describe("datos escritos por Better-Auth 1.5.3", () => {
  it("una sesión ya abierta da token de Convex, firmado con la clave que había", async () => {
    const t = crearT();
    const userId = await sembrar(t);
    const res = await t.fetch("/api/auth/convex/token", {
      method: "GET",
      headers: { "Better-Auth-Cookie": COOKIE },
    });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    const [cabecera, cuerpo, firma] = token
      .split(".")
      .map((p) => p.replace(/-/g, "+").replace(/_/g, "/"));
    expect(JSON.parse(atob(cuerpo!))).toMatchObject({ sub: userId });

    // Una clave nueva obligaría a Convex a refrescar el JWKS.
    const claves = await clavesDeFirma(t);
    expect(claves).toHaveLength(1);
    expect(claves[0]!.n).toBe(JSON.parse(JWKS.publicKey).n);

    const clave = await crypto.subtle.importKey(
      "jwk",
      JSON.parse(JWKS.publicKey),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const bytes = (b64: string) =>
      Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect(JSON.parse(atob(cabecera!))).toMatchObject({ alg: "RS256" });
    expect(
      await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        clave,
        bytes(firma!),
        new TextEncoder().encode(token.split(".").slice(0, 2).join(".")),
      ),
    ).toBe(true);
  });

  it("la contraseña guardada sigue entrando", async () => {
    const t = crearT();
    await sembrar(t);
    const res = await t.fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://app.kengoapp.local",
      },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
  });
});
