/**
 * Recordatorio diario por páginas (plan `prelanzamiento`, S05).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

// 17:00 UTC del cron = 18:00 en Madrid del mismo día.
const AHORA = new Date("2026-12-15T17:00:00.000Z");
const HOY = "2026-12-15";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});
afterEach(() => {
  vi.useRealTimers();
});

async function planActivo(
  t: T,
  pacienteId: Id<"users">,
  clinic: Doc<"clinics">,
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("plans", {
      titulo: "Plan",
      estado: "activo",
      fechaInicio: "2026-11-01",
      pacienteId,
      fisioId: clinic.ownerUserId!,
      clinicId: clinic._id,
      version: 1,
    });
  });
}

async function paciente(
  t: T,
  clinic: Doc<"clinics">,
  opciones: { token: boolean; estadoDia: "parcial" | "completado" },
): Promise<Id<"users">> {
  const p = await crearUsuario(t);
  await crearMembresia(t, p, clinic, "paciente");
  await planActivo(t, p._id, clinic);
  await t.run(async (ctx) => {
    if (opciones.token) {
      await ctx.db.insert("pushTokens", {
        userId: p._id,
        token: `fcm-${p._id}`,
        platform: "android",
        deviceId: `device-${p._id}`,
        updatedAt: Date.now(),
      });
    }
    await ctx.db.insert("dailyPatientRollup", {
      pacienteId: p._id,
      clinicId: clinic._id,
      fecha: HOY,
      planAggregates: [],
      totalEsperados: 3,
      totalCompletados: opciones.estadoDia === "completado" ? 3 : 1,
      estadoDia: opciones.estadoDia,
      sessionIds: [],
      actualizadoEn: Date.now(),
    });
  });
  return p._id;
}

async function pushesProgramados(t: T): Promise<Id<"users">[]> {
  return await t.run(async (ctx) => {
    const todas = await ctx.db.system.query("_scheduled_functions").collect();
    return todas
      .filter((f) => f.name.includes("sendPushToUser"))
      .map((f) => (f.args[0] as { userId: Id<"users"> }).userId);
  });
}

describe("sendDailyPatientReminders", () => {
  it("recorre todas las páginas de planes y manda un único push por paciente", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);

    // Paciente con dos planes activos en páginas distintas (el segundo plan
    // se crea al final del índice).
    const conDosPlanes = await paciente(t, clinica, {
      token: true,
      estadoDia: "parcial",
    });
    const pendientes: Id<"users">[] = [conDosPlanes];
    for (let i = 0; i < 4; i++) {
      pendientes.push(
        await paciente(t, clinica, { token: true, estadoDia: "parcial" }),
      );
    }
    await paciente(t, clinica, { token: true, estadoDia: "completado" });
    await paciente(t, clinica, { token: false, estadoDia: "parcial" });
    await planActivo(t, conDosPlanes, clinica);

    const enviados = await t.action(
      internal.push.crons.sendDailyPatientReminders,
      { numItems: 2 },
    );

    expect(enviados).toBe(5);
    const programados = await pushesProgramados(t);
    expect(programados).toHaveLength(5);
    expect(new Set(programados)).toEqual(new Set(pendientes));
  });

  it("la query devuelve cursor mientras quedan planes", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    for (let i = 0; i < 3; i++) {
      await paciente(t, clinica, { token: true, estadoDia: "parcial" });
    }
    const primera = await t.query(internal.push.queries.getReminderCandidates, {
      numItems: 2,
    });
    expect(primera.candidatos).toHaveLength(2);
    expect(primera.cursor).toBeDefined();
    const segunda = await t.query(internal.push.queries.getReminderCandidates, {
      numItems: 2,
      cursor: primera.cursor,
    });
    expect(segunda.candidatos).toHaveLength(1);
    expect(segunda.cursor).toBeUndefined();
  });
});
