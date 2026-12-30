/**
 * Reglas diarias de alertas por lotes (plan `prelanzamiento`, S05).
 *
 * El escenario fija el resultado de la regla de inactividad (AS3) antes de
 * paginar: el recorrido por lotes debe generar exactamente las mismas alertas
 * que la versión de una sola transacción, y reejecutar no duplica.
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

const HACE_UN_MES = new Date("2026-11-15T10:00:00.000Z");
const AHORA = new Date("2026-12-15T10:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(HACE_UN_MES);
});
afterEach(() => {
  vi.useRealTimers();
});

async function planActivo(
  t: T,
  pacienteId: Id<"users">,
  clinic: Doc<"clinics">,
): Promise<void> {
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

async function snapshot7d(
  t: T,
  pacienteId: Id<"users">,
  clinic: Doc<"clinics">,
  inactividadDias: number,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("patientMetricsSnapshot", {
      pacienteId,
      clinicId: clinic._id,
      fisioId: clinic.ownerUserId!,
      ventana: "7d",
      inactividadDias,
      rachaActual: 0,
      riskScore: 0,
      actualizadoEn: Date.now(),
    });
  });
}

async function paciente(
  t: T,
  clinic: Doc<"clinics">,
  inactividadDias?: number,
): Promise<Id<"users">> {
  const p = await crearUsuario(t);
  await crearMembresia(t, p, clinic, "paciente");
  await planActivo(t, p._id, clinic);
  if (inactividadDias !== undefined) {
    await snapshot7d(t, p._id, clinic, inactividadDias);
  }
  return p._id;
}

/** Recorre todos los lotes como lo hace el orquestador del mantenimiento. */
async function ejecutarAlertas(t: T, numItems?: number): Promise<number> {
  let cursor: string | undefined;
  let generadas = 0;
  let lotes = 0;
  do {
    const res = await t.mutation(internal.alerts.internal.runDailyAlertRules, {
      ...(cursor ? { cursor } : {}),
      ...(numItems ? { numItems } : {}),
    });
    generadas += res.generadas;
    cursor = res.cursor;
    lotes += 1;
    expect(lotes).toBeLessThan(100);
  } while (cursor);
  return generadas;
}

async function alertas(t: T) {
  const todas = await t.run(async (ctx) =>
    ctx.db.query("physioAlerts").collect(),
  );
  return todas
    .map(
      (a) =>
        `${a.pacienteId}|${a.clinicId}|${a.tipo}|${a.severidad}|${a.estado}`,
    )
    .sort();
}

async function escenario(t: T) {
  vi.setSystemTime(HACE_UN_MES);
  const clinicaA = await crearClinica(t);
  const clinicaB = await crearClinica(t);

  const warn = await paciente(t, clinicaA, 6);
  const alta = await paciente(t, clinicaA, 12);
  await paciente(t, clinicaA, 3); // por debajo del umbral
  await paciente(t, clinicaA); // sin snapshot

  // Multiclínica: inactivo en A, activo en B.
  const multi = await paciente(t, clinicaA, 7);
  await crearMembresia(t, multi, clinicaB, "paciente");
  await planActivo(t, multi, clinicaB);
  await snapshot7d(t, multi, clinicaB, 2);

  // Dos planes activos en la misma clínica: una sola alerta.
  const dosPlanes = await paciente(t, clinicaB, 9);
  await planActivo(t, dosPlanes, clinicaB);

  // Ya tiene una alerta pendiente: no se crea otra.
  const conPendiente = await paciente(t, clinicaB, 8);
  await t.run(async (ctx) => {
    await ctx.db.insert("physioAlerts", {
      tipo: "inactividad",
      severidad: "warn",
      estado: "pendiente",
      pacienteId: conPendiente,
      clinicId: clinicaB._id,
      generadoPor: "regla_diaria",
      inactividadDias: 6,
      pacienteNombre: "Previo",
      fechaGeneracion: HACE_UN_MES.toISOString(),
    });
  });

  // Relleno para que haya varias páginas de planes.
  for (let i = 0; i < 6; i++) await paciente(t, clinicaB);

  vi.setSystemTime(AHORA);
  // Alta reciente (hoy): el guard de antigüedad impide la alerta.
  await paciente(t, clinicaA, 8);

  return { clinicaA, clinicaB, warn, alta, multi, dosPlanes };
}

describe("runDailyAlertRules", () => {
  it("genera las alertas de inactividad esperadas en una pasada", async () => {
    const t = crearT();
    const e = await escenario(t);

    const generadas = await ejecutarAlertas(t);

    expect(generadas).toBe(4);
    const lista = await alertas(t);
    expect(lista).toHaveLength(5); // 4 nuevas + la pendiente previa
    expect(lista).toContain(
      `${e.warn}|${e.clinicaA._id}|inactividad|warn|pendiente`,
    );
    expect(lista).toContain(
      `${e.alta}|${e.clinicaA._id}|inactividad|alta|pendiente`,
    );
    expect(lista).toContain(
      `${e.multi}|${e.clinicaA._id}|inactividad|warn|pendiente`,
    );
    expect(lista).toContain(
      `${e.dosPlanes}|${e.clinicaB._id}|inactividad|warn|pendiente`,
    );
  });

  it("por lotes más pequeños que el universo genera las mismas alertas y no duplica al reejecutar", async () => {
    const tUnaPasada = crearT();
    await escenario(tUnaPasada);
    await ejecutarAlertas(tUnaPasada);
    const esperadas = (await alertas(tUnaPasada)).map((a) =>
      a.split("|").slice(2).join("|"),
    );

    const t = crearT();
    await escenario(t);
    const generadas = await ejecutarAlertas(t, 3);
    expect(generadas).toBe(4);
    const obtenidas = (await alertas(t)).map((a) =>
      a.split("|").slice(2).join("|"),
    );
    expect(obtenidas.sort()).toEqual(esperadas.sort());

    // Reejecutar el mismo día no crea nada nuevo.
    expect(await ejecutarAlertas(t, 3)).toBe(0);
    expect(await alertas(t)).toHaveLength(5);
  });
});
