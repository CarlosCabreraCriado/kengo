/**
 * S06 (plan `rendimiento`): las fechas de un plan llegan como `YYYY-MM-DD`
 * reales; vacías equivalen a ausentes y, al crear, el fin no precede al
 * inicio.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T10:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function escenario(t: T) {
  const fisio = await crearUsuario(t);
  const clinica = await crearClinica(t, fisio);
  await crearMembresia(t, fisio, clinica, "admin");
  const paciente = await crearUsuario(t);
  await crearMembresia(t, paciente, clinica, "paciente");
  const exerciseId = await t.run(async (ctx) =>
    ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: "Puente",
    }),
  );
  const base = {
    titulo: "Plan",
    pacienteId: paciente._id,
    clinicId: clinica._id,
    ejercicios: [{ exerciseId, sort: 1, series: 3, repeticiones: 10 }],
  };
  return { yo: comoUsuario(t, fisio), base };
}

describe("plans.create · fechas", () => {
  it.each(["2026/12/01", "2026-02-30", "2026-12-1", "mañana"])(
    "rechaza %s",
    async (fecha) => {
      const t = crearT();
      const { yo, base } = await escenario(t);
      await expect(
        yo.mutation(api.plans.mutations.create, {
          ...base,
          fechaInicio: fecha,
        }),
      ).rejects.toThrow(/FECHA_INVALIDA|AAAA-MM-DD/);
    },
  );

  it("rechaza un fin anterior al inicio", async () => {
    const t = crearT();
    const { yo, base } = await escenario(t);
    await expect(
      yo.mutation(api.plans.mutations.create, {
        ...base,
        fechaInicio: "2026-12-20",
        fechaFin: "2026-12-19",
      }),
    ).rejects.toThrow(/FECHA_INVALIDA|posterior a la fecha de fin/);
  });

  it("una fecha vacía equivale a ausente (borrador)", async () => {
    const t = crearT();
    const { yo, base } = await escenario(t);
    const planId = await yo.mutation(api.plans.mutations.create, {
      ...base,
      fechaInicio: "",
      fechaFin: "",
    });
    const plan = await t.run(async (ctx) => ctx.db.get(planId));
    expect(plan?.estado).toBe("borrador");
    expect(plan?.fechaInicio).toBeUndefined();
    expect(plan?.fechaFin).toBeUndefined();
  });
});

describe("plans.update · fechas", () => {
  it("rechaza una fecha mal formada", async () => {
    const t = crearT();
    const { yo, base } = await escenario(t);
    const planId = await yo.mutation(api.plans.mutations.create, base);
    await expect(
      yo.mutation(api.plans.mutations.update, {
        planId,
        fechaFin: "31-12-2026",
      }),
    ).rejects.toThrow(/FECHA_INVALIDA|AAAA-MM-DD/);
  });

  it("acepta fechas válidas", async () => {
    const t = crearT();
    const { yo, base } = await escenario(t);
    const planId = await yo.mutation(api.plans.mutations.create, base);
    const vigente = await yo.mutation(api.plans.mutations.update, {
      planId,
      fechaInicio: "2026-12-20",
      fechaFin: "2027-01-20",
    });
    const plan = await t.run(async (ctx) => ctx.db.get(vigente));
    expect(plan?.fechaInicio).toBe("2026-12-20");
    expect(plan?.fechaFin).toBe("2027-01-20");
  });
});
