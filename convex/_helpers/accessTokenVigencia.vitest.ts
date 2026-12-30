/** Regresión S03 (plan `seguridad`, D9): vigencia de los enlaces mágicos. */
import { describe, expect, it } from "vitest";
import {
  estaVigente,
  finVigenciaMs,
  motivoNoVigente,
  usosLimite,
} from "./accessTokenVigencia";

const DIA = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 1);
const base = { _creationTime: T0, activo: true, usosActuales: 0 };

describe("accessTokenVigencia", () => {
  it("token antiguo sin topes caduca a los 30 días", () => {
    expect(finVigenciaMs(base)).toBe(T0 + 30 * DIA);
    expect(estaVigente(base, T0 + 29 * DIA)).toBe(true);
    expect(motivoNoVigente(base, T0 + 30 * DIA)).toBe("TOKEN_EXPIRADO");
  });

  it("fechaExpiracion anterior manda; posterior se recorta a 30 días", () => {
    const corta = {
      ...base,
      fechaExpiracion: new Date(T0 + 5 * DIA).toISOString(),
    };
    expect(finVigenciaMs(corta)).toBe(T0 + 5 * DIA);
    const larga = {
      ...base,
      fechaExpiracion: new Date(T0 + 365 * DIA).toISOString(),
    };
    expect(finVigenciaMs(larga)).toBe(T0 + 30 * DIA);
  });

  it("usos: 10 por defecto, nunca por encima de 10", () => {
    expect(usosLimite({})).toBe(10);
    expect(usosLimite({ usosMaximos: 0 })).toBe(10);
    expect(usosLimite({ usosMaximos: 3 })).toBe(3);
    expect(usosLimite({ usosMaximos: 50 })).toBe(10);
    expect(motivoNoVigente({ ...base, usosActuales: 10 }, T0)).toBe(
      "TOKEN_AGOTADO",
    );
    expect(motivoNoVigente({ ...base, usosActuales: 9 }, T0)).toBeNull();
  });

  it("revocado", () => {
    expect(motivoNoVigente({ ...base, activo: false }, T0)).toBe(
      "TOKEN_REVOCADO",
    );
  });
});
