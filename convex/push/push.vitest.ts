/**
 * S06 (plan `rendimiento`): baja de tokens push — `unregisterPushToken` solo
 * toca filas propias y los errores de FCM que indican token muerto lo borran.
 */
import { describe, expect, it } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { comoUsuario, crearT, crearUsuario, type T } from "../test.setup";
import { isTokenStale, isTransient } from "./fcmErrors";

async function insertarToken(t: T, user: Doc<"users">, deviceId: string) {
  return await t.run(async (ctx) =>
    ctx.db.insert("pushTokens", {
      userId: user._id,
      token: `tok-${user._id}-${deviceId}`,
      platform: "ios",
      deviceId,
      updatedAt: Date.now(),
      lastSeenAt: Date.now(),
    }),
  );
}

async function tokensDe(t: T) {
  return await t.run(async (ctx) => ctx.db.query("pushTokens").collect());
}

describe("push.unregisterPushToken", () => {
  it("borra el token propio del dispositivo", async () => {
    const t = crearT();
    const yo = await crearUsuario(t);
    await insertarToken(t, yo, "dev-1");
    const otroDispositivo = await insertarToken(t, yo, "dev-2");

    await comoUsuario(t, yo).mutation(api.push.mutations.unregisterPushToken, {
      deviceId: "dev-1",
    });

    expect((await tokensDe(t)).map((r) => r._id)).toEqual([otroDispositivo]);
  });

  it("no borra tokens de otro usuario aunque compartan deviceId", async () => {
    const t = crearT();
    const yo = await crearUsuario(t);
    const otro = await crearUsuario(t);
    const ajeno = await insertarToken(t, otro, "dev-1");

    await comoUsuario(t, yo).mutation(api.push.mutations.unregisterPushToken, {
      deviceId: "dev-1",
    });

    expect((await tokensDe(t)).map((r) => r._id)).toEqual([ajeno]);
  });

  it("exige sesión", async () => {
    const t = crearT();
    await expect(
      t.mutation(api.push.mutations.unregisterPushToken, { deviceId: "dev-1" }),
    ).rejects.toThrow();
  });
});

describe("FCM · token muerto", () => {
  it.each([
    [404, '{"error":{"status":"NOT_FOUND"}}'],
    [
      404,
      '{"error":{"details":[{"errorCode":"UNREGISTERED"}],"status":"NOT_FOUND"}}',
    ],
    [
      403,
      '{"error":{"details":[{"errorCode":"SENDER_ID_MISMATCH"}],"status":"PERMISSION_DENIED"}}',
    ],
    [
      400,
      '{"error":{"message":"The registration token is not a valid FCM registration token","status":"INVALID_ARGUMENT"}}',
    ],
    [
      400,
      '{"error":{"status":"INVALID_ARGUMENT","details":[{"fieldViolations":[{"field":"message.token","description":"Invalid registration token"}]}]}}',
    ],
  ])("%i %s → borrar", (status, body) => {
    expect(isTokenStale(status, body)).toBe(true);
  });

  it.each([
    [
      400,
      '{"error":{"status":"INVALID_ARGUMENT","details":[{"fieldViolations":[{"field":"message.data","description":"Invalid value"}]}]}}',
    ],
    [500, '{"error":{"status":"INTERNAL"}}'],
    [401, '{"error":{"status":"UNAUTHENTICATED"}}'],
  ])("%i %s → conservar", (status, body) => {
    expect(isTokenStale(status, body)).toBe(false);
  });

  it("429 y 5xx son transitorios", () => {
    expect(isTransient(429)).toBe(true);
    expect(isTransient(503)).toBe(true);
    expect(isTransient(400)).toBe(false);
  });

  it("deletePushTokenById (camino de UNREGISTERED) borra la fila", async () => {
    const t = crearT();
    const yo = await crearUsuario(t);
    const tokenId = await insertarToken(t, yo, "dev-1");
    await t.mutation(internal.push.mutations.deletePushTokenById, { tokenId });
    expect(await tokensDe(t)).toEqual([]);
  });
});
