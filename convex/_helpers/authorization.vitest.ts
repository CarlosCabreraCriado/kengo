/**
 * Tests de humo del arnés `convex-test` (plan `seguridad`, S01): prueban que
 * las funciones públicas, los componentes y las rutas HTTP funcionan en
 * memoria. Los tests de regresión de cada agujero llegan en S02–S06.
 */
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import { sessionsByClinic } from "../aggregates/sessionsByClinic";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
} from "../test.setup";

describe("arnés convex-test", () => {
  it("assertCanAccessPaciente: acepta al fisio de la clínica y rechaza al ajeno", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const otra = await crearClinica(t);
    const paciente = await crearUsuario(t);
    const fisio = await crearUsuario(t);
    const ajeno = await crearUsuario(t);
    await crearMembresia(t, paciente, clinica, "paciente");
    await crearMembresia(t, fisio, clinica, "fisio");
    await crearMembresia(t, ajeno, otra, "fisio");

    const visto = await comoUsuario(t, fisio).query(api.users.queries.getById, {
      userId: paciente._id,
    });
    expect(visto?._id).toBe(paciente._id);

    await expect(
      comoUsuario(t, ajeno).query(api.users.queries.getById, {
        userId: paciente._id,
      }),
    ).rejects.toThrow("No tienes acceso a este recurso");

    await expect(
      t.query(api.users.queries.getById, { userId: paciente._id }),
    ).rejects.toThrow("No autenticado");
  });

  it("mutationWithTriggers: sessions.create alimenta el agregado sessionsByClinic", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const paciente = await crearUsuario(t);
    await crearMembresia(t, paciente, clinica, "paciente");

    const sessionId = await comoUsuario(t, paciente).mutation(
      api.sessions.mutations.create,
      { clinicId: clinica._id },
    );

    const { sesion, total } = await t.run(async (ctx) => ({
      sesion: await ctx.db.get(sessionId),
      total: await sessionsByClinic.count(ctx, { namespace: clinica._id }),
    }));
    expect(sesion?.clinicId).toBe(clinica._id);
    expect(total).toBe(1);
  });

  it("http: las rutas de convex/http.ts responden vía t.fetch", async () => {
    const t = crearT();
    const res = await t.fetch("/api/auth/consume-access-token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      error: "TOKEN_NO_PROPORCIONADO",
    });

    // Las rutas de Better-Auth también cargan en edge-runtime y leen del
    // componente `betterAuth` registrado en el arnés.
    const sesion = await t.fetch("/api/auth/get-session", { method: "GET" });
    expect(sesion.status).toBe(200);
    expect(await sesion.json()).toBeNull();
  });
});
