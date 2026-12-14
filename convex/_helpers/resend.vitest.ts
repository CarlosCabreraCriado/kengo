/**
 * S06 (plan `rendimiento`): los envíos a Resend tienen un límite de tiempo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enviarConLimite, RESEND_TIMEOUT_MS } from "./resend";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const payload = {
  from: "Kengo <noreply@kengoapp.com>",
  to: "a@test.kengo",
  subject: "Prueba",
  html: "<p>hola</p>",
};

describe("enviarConLimite", () => {
  it("devuelve un error si Resend no contesta a tiempo", async () => {
    const colgado = { emails: { send: () => new Promise<never>(() => {}) } };
    const p = enviarConLimite(colgado, payload);
    await vi.advanceTimersByTimeAsync(RESEND_TIMEOUT_MS);
    const { error } = await p;
    expect(error).toMatchObject({ name: "timeout" });
  });

  it("devuelve la respuesta de Resend si llega antes", async () => {
    const ok = {
      emails: { send: async () => ({ data: { id: "1" }, error: null }) },
    };
    await expect(enviarConLimite(ok, payload)).resolves.toMatchObject({
      error: null,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
