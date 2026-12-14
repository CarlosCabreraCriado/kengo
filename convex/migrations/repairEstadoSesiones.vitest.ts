/**
 * `repairEstadoSesiones` solo corrige sesiones cerradas cuyo estado contradice
 * sus propios totales; dry-run por defecto (plan `rendimiento`, S09).
 */
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import { triggers } from "../aggregates/triggers";
import { crearClinica, crearMembresia, crearT, crearUsuario } from "../test.setup";

describe("migrations/repairEstadoSesiones", () => {
  it("corrige «completada» con pendientes y respeta las coherentes y las legacy", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const paciente = await crearUsuario(t);
    await crearMembresia(t, paciente, clinica, "paciente");
    const base = {
      pacienteId: paciente._id,
      clinicId: clinica._id,
      fechaInicio: "2026-11-04T09:00:00.000Z",
      planIds: [],
    };
    const [mala, buena, legacy] = await t.run(async (ctx) => {
      const db = triggers.wrapDB(ctx as MutationCtx).db;
      return [
        await db.insert("sessions", {
          ...base,
          fecha: "2026-11-04",
          estado: "completada",
          totalEsperados: 8,
          totalCompletados: 6,
          totalExtras: 1,
        }),
        await db.insert("sessions", {
          ...base,
          fecha: "2026-11-05",
          estado: "completada",
          totalEsperados: 3,
          totalCompletados: 3,
          totalExtras: 0,
        }),
        await db.insert("sessions", { ...base, fecha: "2026-11-06", estado: "completada" }),
      ];
    });

    const seco = await t.mutation(internal.migrations.repairEstadoSesiones.run, {
      cursor: null,
    });
    expect(seco.incoherentes.map((i) => i.sessionId)).toEqual([mala]);
    expect((await t.run((ctx) => ctx.db.get(mala)))!.estado).toBe("completada");

    await t.mutation(internal.migrations.repairEstadoSesiones.run, {
      cursor: null,
      apply: true,
    });
    const [m, b, l] = await t.run(async (ctx) =>
      Promise.all([ctx.db.get(mala), ctx.db.get(buena), ctx.db.get(legacy)]),
    );
    expect(m!.estado).toBe("completada_parcial");
    expect(b!.estado).toBe("completada");
    expect(l!.estado).toBe("completada");
  });
});
