/**
 * Orquestador del mantenimiento diario: reintentos por lote (plan
 * `prelanzamiento`, S04).
 */
import { describe, expect, it } from "vitest";
import {
  MAX_INTENTOS_POR_LOTE,
  siguienteLlamadaMantenimiento,
} from "./internal";

describe("siguienteLlamadaMantenimiento", () => {
  it("reintenta el mismo paso, cursor y lote mientras queden intentos", () => {
    let actual = { step: 3, cursor: "c-7", batch: 7, intento: 0 };
    for (let i = 1; i < MAX_INTENTOS_POR_LOTE; i++) {
      const r = siguienteLlamadaMantenimiento(actual, { ok: false });
      expect(r.motivo).toBe("reintento");
      expect(r.llamada).toEqual({
        step: 3,
        cursor: "c-7",
        batch: 7,
        intento: i,
      });
      expect(r.esperaMs).toBeGreaterThan(0);
      actual = { ...actual, intento: i };
    }
    const ultimo = siguienteLlamadaMantenimiento(actual, { ok: false });
    expect(ultimo.motivo).toBe("agotados-intentos");
    expect(ultimo.llamada).toEqual({ step: 4 });
  });

  it("un lote correcto con cursor sigue en el mismo paso y reinicia los intentos", () => {
    const r = siguienteLlamadaMantenimiento(
      { step: 2, cursor: "a", batch: 4, intento: 2 },
      { ok: true, cursor: "b" },
    );
    expect(r.llamada).toEqual({ step: 2, cursor: "b", batch: 5 });
    expect(r.esperaMs).toBe(0);
  });

  it("un lote correcto sin cursor pasa al paso siguiente", () => {
    const r = siguienteLlamadaMantenimiento(
      { step: 5, batch: 1, intento: 1 },
      { ok: true },
    );
    expect(r.motivo).toBe("fin-paso");
    expect(r.llamada).toEqual({ step: 6 });
  });

  it("al llegar al tope de lotes aborta el paso", () => {
    const r = siguienteLlamadaMantenimiento(
      { step: 0, cursor: "x", batch: 499 },
      { ok: true, cursor: "y" },
    );
    expect(r.motivo).toBe("tope-lotes");
    expect(r.llamada).toEqual({ step: 1 });
  });
});
