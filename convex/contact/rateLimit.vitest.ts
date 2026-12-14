/**
 * Rate limit de los formularios públicos (plan `rendimiento`, S07).
 *
 * El backend no está tras Cloudflare: `cf-connecting-ip` y `x-forwarded-for`
 * los fija el cliente y no deben servir para saltarse el límite. La IP sale de
 * `x-real-ip` (la pone el edge de Railway) y además hay límite por email.
 */
import { describe, expect, it } from "vitest";
import { crearT, type T } from "../test.setup";

function lead(email: string) {
  return {
    nombre: "Ana",
    clinica: "Clínica Prueba",
    numFisios: "1",
    ciudad: "Madrid",
    telefono: "600123123",
    email,
    preferenciaContacto: "email",
    aceptaPrivacidad: true,
    privacidadVersion: "1.0",
  };
}

async function enviar(t: T, body: unknown, headers: Record<string, string>) {
  const res = await t.fetch("/api/leads/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return res.status;
}

describe("POST /api/leads/send · rate limit", () => {
  it("cambiar cf-connecting-ip / x-forwarded-for no reinicia el cupo de la IP", async () => {
    const t = crearT();
    const estados: number[] = [];
    for (let i = 0; i < 6; i++) {
      estados.push(
        await enviar(t, lead(`ana${i}@x.es`), {
          "x-real-ip": "203.0.113.7",
          "cf-connecting-ip": `198.51.100.${i}`,
          "x-forwarded-for": `198.51.100.${i}`,
        }),
      );
    }
    expect(estados).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("cambiar de IP no reinicia el cupo del mismo email", async () => {
    const t = crearT();
    const estados: number[] = [];
    for (let i = 0; i < 6; i++) {
      estados.push(
        await enviar(t, lead("Ana@X.es"), { "x-real-ip": `203.0.113.${i}` }),
      );
    }
    expect(estados).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

describe("POST /api/leads/send · sin x-real-ip", () => {
  it("no comparte un bucket común: emails distintos siguen pasando", async () => {
    const t = crearT();
    const estados: number[] = [];
    for (let i = 0; i < 7; i++) {
      estados.push(await enviar(t, lead(`p${i}@x.es`), {}));
    }
    expect(estados.every((s) => s === 200)).toBe(true);
  });
});
