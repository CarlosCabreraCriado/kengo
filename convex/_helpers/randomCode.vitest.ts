/**
 * S06 (plan `rendimiento`): los códigos salen de `crypto.getRandomValues`,
 * sin `Math.random` ni sesgo de módulo.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  codigoDeAlfabeto,
  codigoNumerico,
  enteroAleatorio,
} from "./randomCode";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("randomCode", () => {
  it("no usa Math.random", () => {
    const spy = vi.spyOn(Math, "random");
    codigoNumerico(6);
    codigoDeAlfabeto("ABC", 8);
    expect(spy).not.toHaveBeenCalled();
  });

  it("código numérico de 6 cifras entre 100000 y 999999", () => {
    for (let i = 0; i < 500; i++) {
      const c = codigoNumerico(6);
      expect(c).toMatch(/^\d{6}$/);
      const n = Number(c);
      expect(n).toBeGreaterThanOrEqual(100000);
      expect(n).toBeLessThanOrEqual(999999);
    }
  });

  it("código de alfabeto con la longitud y los caracteres pedidos", () => {
    const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (let i = 0; i < 200; i++) {
      const c = codigoDeAlfabeto(alfabeto, 8);
      expect(c).toHaveLength(8);
      for (const ch of c) expect(alfabeto).toContain(ch);
    }
  });

  it("descarta el tramo final del uint32 (sin sesgo de módulo)", () => {
    // max = 3: el último valor aceptable es 2^32 - (2^32 % 3) - 1. El
    // primero que se lee (2^32 - 1) cae en el tramo incompleto y se descarta.
    const valores = [0xffff_ffff, 5];
    vi.spyOn(crypto, "getRandomValues").mockImplementation(((
      buf: Uint32Array,
    ) => {
      buf[0] = valores.shift()!;
      return buf;
    }) as typeof crypto.getRandomValues);
    expect(enteroAleatorio(3)).toBe(5 % 3);
    expect(valores).toHaveLength(0);
  });

  it("rechaza un máximo inválido", () => {
    expect(() => enteroAleatorio(0)).toThrow();
    expect(() => enteroAleatorio(2.5)).toThrow();
  });
});
