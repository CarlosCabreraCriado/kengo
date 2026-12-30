/**
 * Panel del fisio (plan `rendimiento`, S03).
 *
 * Fija los números del inicio del fisio y los listados de alertas para un
 * escenario con admin, fisio con pacientes asignados y no asignados, y un
 * paciente multiclínica. Las optimizaciones (lecturas en paralelo, topes)
 * deben devolver exactamente lo mismo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { patientsByClinicAdherencia } from "../aggregates/patientsByClinicAdherencia";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

const AHORA = new Date("2026-12-15T10:00:00.000Z"); // hoy = 2026-12-15 (Madrid)

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
});
afterEach(() => {
  vi.useRealTimers();
});

type Ventana = "7d" | "15d" | "30d";

async function plan(
  t: T,
  pacienteId: Id<"users">,
  clinic: Doc<"clinics">,
  datos: { fechaFin?: string; titulo?: string } = {},
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("plans", {
      titulo: datos.titulo ?? "Plan",
      estado: "activo",
      fechaInicio: "2026-11-01",
      fechaFin: datos.fechaFin,
      pacienteId,
      fisioId: clinic.ownerUserId!,
      clinicId: clinic._id,
      version: 1,
    });
  });
}

async function sesion(
  t: T,
  pacienteId: Id<"users">,
  clinicId: Id<"clinics">,
  fecha: string,
  esSintetica = false,
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("sessions", {
      pacienteId,
      clinicId,
      fecha,
      fechaInicio: `${fecha}T09:00:00.000Z`,
      estado: "completada",
      ...(esSintetica ? { esSintetica: true } : {}),
    }),
  );
}

async function snapshot(
  t: T,
  pacienteId: Id<"users">,
  clinic: Doc<"clinics">,
  ventana: Ventana,
  datos: { adherencia?: number; dolorPromedio?: number; riskScore: number },
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("patientMetricsSnapshot", {
      pacienteId,
      clinicId: clinic._id,
      fisioId: clinic.ownerUserId!,
      ventana,
      adherencia: datos.adherencia,
      dolorPromedio: datos.dolorPromedio,
      inactividadDias: 0,
      rachaActual: 0,
      riskScore: datos.riskScore,
      actualizadoEn: Date.now(),
    });
    if (datos.adherencia !== undefined) {
      await patientsByClinicAdherencia.insert(ctx, {
        namespace: [clinic._id, ventana],
        key: datos.adherencia,
        id: pacienteId,
        sumValue: datos.adherencia,
      });
    }
  });
}

async function alerta(
  t: T,
  pacienteId: Id<"users">,
  clinicId: Id<"clinics">,
  datos: {
    tipo?: Doc<"physioAlerts">["tipo"];
    estado?: Doc<"physioAlerts">["estado"];
    severidad?: Doc<"physioAlerts">["severidad"];
    fecha: string;
  },
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("physioAlerts", {
      tipo: datos.tipo ?? "comentario",
      severidad: datos.severidad ?? "info",
      estado: datos.estado ?? "pendiente",
      pacienteId,
      clinicId,
      generadoPor: "evento_sesion",
      pacienteNombre: "P",
      texto: "nota",
      fechaGeneracion: datos.fecha,
    }),
  );
}

async function escenario(t: T) {
  const clinicaA = await crearClinica(t);
  const clinicaB = await crearClinica(t);
  const admin = (await t.run(async (ctx) =>
    ctx.db.get(clinicaA.ownerUserId!),
  ))!;

  const fisio = await crearUsuario(t, { firstName: "Fisio" });
  await crearMembresia(t, fisio, clinicaA, "fisio");
  await crearMembresia(t, fisio, clinicaB, "fisio");

  const p1 = await crearUsuario(t, { firstName: "Ana", lastName: "Uno" });
  const p2 = await crearUsuario(t, { firstName: "Bea", lastName: "Dos" });
  const p3 = await crearUsuario(t, { firstName: "Carla", lastName: "Tres" });
  const sinPlan = await crearUsuario(t, {
    firstName: "Dani",
    lastName: "Cuatro",
  });
  for (const p of [p1, p2, p3, sinPlan]) {
    await crearMembresia(t, p, clinicaA, "paciente");
  }
  await crearMembresia(t, p1, clinicaB, "paciente");

  await t.run(async (ctx) => {
    for (const p of [p1, p2, sinPlan]) {
      await ctx.db.insert("assignments", {
        pacienteId: p._id,
        fisioId: fisio._id,
        clinicId: clinicaA._id,
      });
    }
    await ctx.db.insert("assignments", {
      pacienteId: p1._id,
      fisioId: fisio._id,
      clinicId: clinicaB._id,
    });
  });

  // Planes: vencen en ≤7 días p1 (A y B) y p3 (no asignado); p2 vence tarde.
  await plan(t, p1._id, clinicaA, { fechaFin: "2026-12-18", titulo: "A1" });
  await plan(t, p2._id, clinicaA, { fechaFin: "2026-12-30", titulo: "A2" });
  await plan(t, p3._id, clinicaA, { fechaFin: "2026-12-17", titulo: "A3" });
  await plan(t, p1._id, clinicaB, { fechaFin: "2026-12-16", titulo: "B1" });

  // Sesiones: ventana actual 12-06..12-15, previa 11-26..12-05.
  await sesion(t, p1._id, clinicaA._id, "2026-12-15");
  await sesion(t, p1._id, clinicaA._id, "2026-12-14");
  await sesion(t, p1._id, clinicaA._id, "2026-12-14");
  await sesion(t, p1._id, clinicaA._id, "2026-12-13", true); // sintética
  await sesion(t, p2._id, clinicaA._id, "2026-12-10");
  await sesion(t, p2._id, clinicaA._id, "2026-12-01");
  await sesion(t, p3._id, clinicaA._id, "2026-12-15"); // no asignado
  await sesion(t, p1._id, clinicaB._id, "2026-12-15"); // otra clínica

  await snapshot(t, p1._id, clinicaA, "7d", {
    adherencia: 80,
    dolorPromedio: 3,
    riskScore: 20,
  });
  await snapshot(t, p2._id, clinicaA, "7d", {
    adherencia: 60,
    dolorPromedio: 5,
    riskScore: 50,
  });
  await snapshot(t, p3._id, clinicaA, "7d", {
    adherencia: 40,
    dolorPromedio: 7,
    riskScore: 70,
  });
  await snapshot(t, sinPlan._id, clinicaA, "7d", { riskScore: 90 });
  await snapshot(t, p1._id, clinicaB, "7d", { adherencia: 10, riskScore: 95 });

  const a1 = await alerta(t, p1._id, clinicaA._id, {
    fecha: "2026-12-10T10:00:00.000Z",
  });
  const a2 = await alerta(t, p2._id, clinicaA._id, {
    tipo: "dolor_alto",
    severidad: "alta",
    fecha: "2026-12-11T10:00:00.000Z",
  });
  const a3 = await alerta(t, p3._id, clinicaA._id, {
    fecha: "2026-12-12T10:00:00.000Z",
  });
  const aRev = await alerta(t, p1._id, clinicaA._id, {
    estado: "revisada",
    fecha: "2026-12-13T10:00:00.000Z",
  });
  const aB = await alerta(t, p1._id, clinicaB._id, {
    fecha: "2026-12-14T10:00:00.000Z",
  });

  return {
    clinicaA,
    clinicaB,
    admin,
    fisio,
    p1,
    p2,
    p3,
    sinPlan,
    a1,
    a2,
    a3,
    aRev,
    aB,
  };
}

describe("dashboard.planesPorVencer", () => {
  it("fisio: solo los planes de sus asignados, por clínica y ordenados", async () => {
    const t = crearT();
    const e = await escenario(t);
    const fisio = comoUsuario(t, e.fisio);

    const enA = await fisio.query(api.dashboard.queries.planesPorVencer, {
      clinicId: e.clinicaA._id,
    });
    expect(enA.map((p) => p.titulo)).toEqual(["A1"]);
    expect(enA[0].pacienteNombre).toBe("Ana Uno");

    const todas = await fisio.query(api.dashboard.queries.planesPorVencer, {});
    expect(todas.map((p) => p.titulo)).toEqual(["B1", "A1"]);
  });

  it("admin: todos los planes de la clínica", async () => {
    const t = crearT();
    const e = await escenario(t);
    const res = await comoUsuario(t, e.admin).query(
      api.dashboard.queries.planesPorVencer,
      { clinicId: e.clinicaA._id },
    );
    expect(res.map((p) => p.titulo)).toEqual(["A3", "A1"]);
  });
});

describe("dashboard.getActividadDiariaClinica", () => {
  it("fisio: sesiones reales de sus asignados en la clínica", async () => {
    const t = crearT();
    const e = await escenario(t);
    const res = await comoUsuario(t, e.fisio).query(
      api.dashboard.queries.getActividadDiariaClinica,
      { clinicId: e.clinicaA._id },
    );
    const porFecha = Object.fromEntries(
      res.days.map((d) => [d.fecha, d.sesiones]),
    );
    expect(porFecha["2026-12-15"]).toBe(1);
    expect(porFecha["2026-12-14"]).toBe(2);
    expect(porFecha["2026-12-13"]).toBe(0);
    expect(porFecha["2026-12-10"]).toBe(1);
    expect(res.totalActual).toBe(4);
    expect(res.totalAnterior).toBe(1);
    expect(res.deltaPct).toBe(300);
    expect(res.days.find((d) => d.today)?.fecha).toBe("2026-12-15");
  });
});

describe("snapshots.getClinicMetrics", () => {
  it("fisio: métricas calculadas sobre sus asignados", async () => {
    const t = crearT();
    const e = await escenario(t);
    const res = await comoUsuario(t, e.fisio).query(
      api.snapshots.queries.getClinicMetrics,
      { clinicId: e.clinicaA._id, ventana: "7d" },
    );
    expect(res).toMatchObject({
      pacientesActivos: 2,
      adherenciaPromedio: 70,
      dolorMedio: 4,
      sesionesUltimos7d: 4,
      alertasPendientes: 2,
      clinicId: e.clinicaA._id,
      ventana: "7d",
    });
  });
});

describe("snapshots.getPatientMetrics", () => {
  it("admin: toda la clínica por riskScore y por adherencia", async () => {
    const t = crearT();
    const e = await escenario(t);
    const admin = comoUsuario(t, e.admin);
    const porRiesgo = await admin.query(
      api.snapshots.queries.getPatientMetrics,
      {
        clinicId: e.clinicaA._id,
        ventana: "7d",
      },
    );
    expect(porRiesgo.map((s) => s.pacienteId)).toEqual([
      e.sinPlan._id,
      e.p3._id,
      e.p2._id,
      e.p1._id,
    ]);
    const porAdherencia = await admin.query(
      api.snapshots.queries.getPatientMetrics,
      {
        clinicId: e.clinicaA._id,
        ventana: "7d",
        ordenarPor: "adherencia",
      },
    );
    expect(porAdherencia.map((s) => s.pacienteId)).toEqual([
      e.p3._id,
      e.p2._id,
      e.p1._id,
    ]);
    const limitados = await admin.query(
      api.snapshots.queries.getPatientMetrics,
      {
        clinicId: e.clinicaA._id,
        ventana: "7d",
        limit: 2,
      },
    );
    expect(limitados).toHaveLength(2);
  });

  it("fisio: solo sus asignados, con el mismo orden", async () => {
    const t = crearT();
    const e = await escenario(t);
    const fisio = comoUsuario(t, e.fisio);
    const porRiesgo = await fisio.query(
      api.snapshots.queries.getPatientMetrics,
      {
        clinicId: e.clinicaA._id,
        ventana: "7d",
      },
    );
    expect(porRiesgo.map((s) => s.pacienteId)).toEqual([
      e.sinPlan._id,
      e.p2._id,
      e.p1._id,
    ]);
    const porAdherencia = await fisio.query(
      api.snapshots.queries.getPatientMetrics,
      {
        clinicId: e.clinicaA._id,
        ventana: "7d",
        ordenarPor: "adherencia",
        limit: 1,
      },
    );
    expect(porAdherencia.map((s) => s.pacienteId)).toEqual([e.p2._id]);
  });
});

describe("alerts.listForCurrentFisio", () => {
  const pagina = { numItems: 50, cursor: null };

  it("fisio con clínica: pendientes de sus asignados, recientes primero", async () => {
    const t = crearT();
    const e = await escenario(t);
    const res = await comoUsuario(t, e.fisio).query(
      api.alerts.queries.listForCurrentFisio,
      { paginationOpts: pagina, clinicId: e.clinicaA._id },
    );
    expect(res.page.map((a) => a._id)).toEqual([e.a2, e.a1]);

    const altas = await comoUsuario(t, e.fisio).query(
      api.alerts.queries.listForCurrentFisio,
      { paginationOpts: pagina, clinicId: e.clinicaA._id, severidad: "alta" },
    );
    expect(altas.page.map((a) => a._id)).toEqual([e.a2]);
  });

  it("admin con clínica: todas las pendientes", async () => {
    const t = crearT();
    const e = await escenario(t);
    const res = await comoUsuario(t, e.admin).query(
      api.alerts.queries.listForCurrentFisio,
      { paginationOpts: pagina, clinicId: e.clinicaA._id },
    );
    expect(res.page.map((a) => a._id)).toEqual([e.a3, e.a2, e.a1]);
  });

  it("sin clínica: une las clínicas gestionadas", async () => {
    const t = crearT();
    const e = await escenario(t);
    const res = await comoUsuario(t, e.fisio).query(
      api.alerts.queries.listForCurrentFisio,
      { paginationOpts: pagina },
    );
    expect(res.page.map((a) => a._id)).toEqual([e.aB, e.a2, e.a1]);
  });

  it("respeta numItems (D8)", async () => {
    const t = crearT();
    const e = await escenario(t);
    const pequena = { numItems: 2, cursor: null };
    const admin = await comoUsuario(t, e.admin).query(
      api.alerts.queries.listForCurrentFisio,
      { paginationOpts: pequena, clinicId: e.clinicaA._id },
    );
    expect(admin.page.map((a) => a._id)).toEqual([e.a3, e.a2]);
    expect(admin.isDone).toBe(false);

    const fisio = await comoUsuario(t, e.fisio).query(
      api.alerts.queries.listForCurrentFisio,
      {
        paginationOpts: { numItems: 1, cursor: null },
        clinicId: e.clinicaA._id,
      },
    );
    expect(fisio.page.map((a) => a._id)).toEqual([e.a2]);

    const legado = await comoUsuario(t, e.fisio).query(
      api.alerts.queries.listForCurrentFisio,
      { paginationOpts: pequena },
    );
    expect(legado.page.map((a) => a._id)).toEqual([e.aB, e.a2]);
  });
});

describe("alerts.listByPaciente", () => {
  it("todas las alertas del paciente en la clínica compartida", async () => {
    const t = crearT();
    const e = await escenario(t);
    const res = await comoUsuario(t, e.fisio).query(
      api.alerts.queries.listByPaciente,
      { pacienteId: e.p1._id, clinicId: e.clinicaA._id },
    );
    expect(res.items.map((a) => a._id)).toEqual([e.aRev, e.a1]);
    expect(res.pendientes).toBe(1);
    expect(res.total).toBe(2);

    const pendientes = await comoUsuario(t, e.fisio).query(
      api.alerts.queries.listByPaciente,
      { pacienteId: e.p1._id, estado: "pendiente" },
    );
    expect(pendientes.items.map((a) => a._id).sort()).toEqual(
      [e.a1, e.aB].sort(),
    );
  });
});
