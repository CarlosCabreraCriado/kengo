/**
 * Tests unitarios de `planEdicion.ts`.
 *
 * Cómo correr:
 *   npx tsx convex/_helpers/planEdicion.test.ts
 */

import { strict as assert } from "node:assert";
import {
  decidirEdicion,
  ejerciciosCambian,
  EntradaEdicion,
  MOTIVO_FECHAS_INVALIDAS,
  MOTIVO_PLAN_CERRADO,
  notasFisioCambiadas,
  rangoContado,
} from "./planEdicion";
import { computeVersionDates } from "./planVersioning";

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("planEdicion.test.ts");

const HOY = "2026-12-07";

function entrada(over: Partial<EntradaEdicion>): EntradaEdicion {
  return {
    plan: {
      estado: "activo",
      fechaInicio: "2026-12-01",
      fechaFin: "2026-12-31",
    },
    pedidas: {},
    hoy: HOY,
    actividadHoy: false,
    hayEjecuciones: false,
    ejerciciosCambian: false,
    ...over,
  };
}

// ─── rangoContado ───

test("rango: plan en curso → desde el inicio hasta ayer", () => {
  assert.deepEqual(
    rangoContado(
      { estado: "activo", fechaInicio: "2026-12-01", fechaFin: "2026-12-31" },
      HOY,
    ),
    { desde: "2026-12-01", hasta: "2026-12-06" },
  );
});

test("rango: con actividad hoy (límite mañana) incluye hoy", () => {
  assert.deepEqual(
    rangoContado(
      { estado: "activo", fechaInicio: "2026-12-07", fechaFin: "2026-12-31" },
      "2026-12-08",
    ),
    { desde: "2026-12-07", hasta: "2026-12-07" },
  );
});

test("rango: plan que aún no ha empezado, borrador o cancelado legacy → null", () => {
  assert.equal(
    rangoContado(
      { estado: "activo", fechaInicio: "2026-12-10", fechaFin: "2026-12-31" },
      HOY,
    ),
    null,
  );
  assert.equal(
    rangoContado(
      { estado: "borrador", fechaInicio: "2026-12-01", fechaFin: "2026-12-31" },
      HOY,
    ),
    null,
  );
  assert.equal(
    rangoContado(
      {
        estado: "cancelado",
        fechaInicio: "2026-12-01",
        fechaFin: "2026-12-31",
      },
      HOY,
    ),
    null,
  );
});

test("rango: cortado por fechaFin y por fechaCierre", () => {
  assert.equal(
    rangoContado(
      {
        estado: "completado",
        fechaInicio: "2026-11-01",
        fechaFin: "2026-11-20",
      },
      HOY,
    )!.hasta,
    "2026-11-20",
  );
  assert.equal(
    rangoContado(
      {
        estado: "cancelado",
        fechaInicio: "2026-11-01",
        fechaFin: "2026-12-31",
        fechaCierre: "2026-11-15",
      },
      HOY,
    )!.hasta,
    "2026-11-14",
  );
});

test("rango: plan legacy sin fechas → sin suelo, hasta ayer", () => {
  assert.deepEqual(rangoContado({ estado: "activo" }, HOY), {
    desde: undefined,
    hasta: "2026-12-06",
  });
});

// ─── decidirEdicion: casos del usuario ───

test("retrasar el inicio solo con fechas (caso Ana) → versionar con PAUSA", () => {
  const d = decidirEdicion(entrada({ pedidas: { fechaInicio: "2026-12-15" } }));
  assert.equal(d.tipo, "versionar");
  if (d.tipo !== "versionar") return;
  assert.equal(d.pausa, true);
  assert.equal(d.limite, HOY);
  assert.equal(d.fechas.fechaInicio, "2026-12-15");
  // v1 deja de contar hoy: queda hasta ayer.
  const v = computeVersionDates(
    { fechaInicio: "2026-12-01", fechaFin: "2026-12-31" },
    d.fechas.fechaInicio,
    HOY,
    { pausa: d.pausa, limite: d.limite },
  );
  assert.deepEqual(v, { nuevoInicio: "2026-12-15", oldFechaFin: "2026-12-06" });
});

test("pausa con actividad hoy → v1 conserva hoy", () => {
  const d = decidirEdicion(
    entrada({ pedidas: { fechaInicio: "2026-12-15" }, actividadHoy: true }),
  );
  assert.equal(d.tipo, "versionar");
  if (d.tipo !== "versionar") return;
  assert.equal(d.limite, "2026-12-08");
  const v = computeVersionDates(
    { fechaInicio: "2026-12-01", fechaFin: "2026-12-31" },
    d.fechas.fechaInicio,
    HOY,
    { pausa: d.pausa, limite: d.limite },
  );
  assert.equal(v.oldFechaFin, "2026-12-07");
});

test("retrasar el inicio cambiando ejercicios → nueva fase: v1 hasta la víspera", () => {
  const d = decidirEdicion(
    entrada({
      pedidas: { fechaInicio: "2026-12-15" },
      ejerciciosCambian: true,
    }),
  );
  assert.equal(d.tipo, "versionar");
  if (d.tipo !== "versionar") return;
  assert.equal(d.pausa, false);
  const v = computeVersionDates(
    { fechaInicio: "2026-12-01", fechaFin: "2026-12-31" },
    d.fechas.fechaInicio,
    HOY,
  );
  assert.deepEqual(v, { nuevoInicio: "2026-12-15", oldFechaFin: "2026-12-14" });
});

test("título o alargar el fin de un plan en curso → en sitio", () => {
  const d = decidirEdicion(
    entrada({ pedidas: { fechaInicio: "2026-12-01", fechaFin: "2027-01-31" } }),
  );
  assert.equal(d.tipo, "en_sitio");
  if (d.tipo !== "en_sitio") return;
  assert.equal(d.cambianFechas, true);
  assert.equal(d.fechas.fechaFin, "2027-01-31");
  assert.equal(d.fechaCierre, undefined);
  const soloTitulo = decidirEdicion(
    entrada({ pedidas: { fechaInicio: "2026-12-01", fechaFin: "2026-12-31" } }),
  );
  assert.equal(soloTitulo.tipo, "en_sitio");
  if (soloTitulo.tipo === "en_sitio")
    assert.equal(soloTitulo.cambianFechas, false);
});

test("con historial, inicio pedido ≤ límite → se ignora y queda en sitio", () => {
  for (const pedido of ["2026-12-03", HOY, "2026-11-20"]) {
    const d = decidirEdicion(entrada({ pedidas: { fechaInicio: pedido } }));
    assert.equal(d.tipo, "en_sitio", pedido);
    if (d.tipo === "en_sitio") assert.equal(d.fechas.fechaInicio, "2026-12-01");
  }
  // Con actividad hoy, "desde mañana" tampoco pausa nada.
  const conActividad = decidirEdicion(
    entrada({ pedidas: { fechaInicio: "2026-12-08" }, actividadHoy: true }),
  );
  assert.equal(conActividad.tipo, "en_sitio");
});

test("fin llevado al pasado → no borra días vividos (suelo en el último contado)", () => {
  const d = decidirEdicion(entrada({ pedidas: { fechaFin: "2026-12-03" } }));
  assert.equal(d.tipo, "en_sitio");
  if (d.tipo === "en_sitio") assert.equal(d.fechas.fechaFin, "2026-12-06");
});

test("ampliar el fin de un completado caducado → en sitio con fechaCierre", () => {
  const d = decidirEdicion(
    entrada({
      plan: {
        estado: "completado",
        fechaInicio: "2026-11-01",
        fechaFin: "2026-11-20",
      },
      pedidas: { fechaFin: "2026-12-31" },
    }),
  );
  assert.equal(d.tipo, "en_sitio");
  if (d.tipo !== "en_sitio") return;
  assert.equal(d.fechaCierre, "2026-11-21");
  assert.equal(d.fechas.fechaFin, "2026-12-31");
});

test("ampliar el fin de un activo ya caducado → versión desde hoy (reabrir)", () => {
  const d = decidirEdicion(
    entrada({
      plan: {
        estado: "activo",
        fechaInicio: "2026-11-01",
        fechaFin: "2026-11-20",
      },
      pedidas: { fechaFin: "2026-12-31" },
    }),
  );
  assert.equal(d.tipo, "versionar");
  if (d.tipo !== "versionar") return;
  assert.equal(d.pausa, false);
  const v = computeVersionDates(
    { fechaInicio: "2026-11-01", fechaFin: "2026-11-20" },
    d.fechas.fechaInicio,
    HOY,
  );
  assert.deepEqual(v, { nuevoInicio: HOY, oldFechaFin: "2026-11-20" });
});

test("plan cerrado con historial cuyo historial cambiaría → rechazar", () => {
  const d = decidirEdicion(
    entrada({
      plan: {
        estado: "cancelado",
        fechaInicio: "2026-12-01",
        fechaFin: "2026-12-31",
        fechaCierre: "2026-12-05",
      },
      pedidas: { fechaInicio: "2026-12-20" },
    }),
  );
  assert.deepEqual(d, { tipo: "rechazar", motivo: MOTIVO_PLAN_CERRADO });
  const ejercicios = decidirEdicion(
    entrada({
      plan: {
        estado: "completado",
        fechaInicio: "2026-12-01",
        fechaFin: "2026-12-31",
        fechaCierre: "2026-12-05",
      },
      ejerciciosCambian: true,
    }),
  );
  assert.equal(ejercicios.tipo, "rechazar");
});

test("ejercicios de un plan con historial → versión desde hoy", () => {
  const d = decidirEdicion(
    entrada({
      pedidas: { fechaInicio: "2026-12-01" },
      ejerciciosCambian: true,
    }),
  );
  assert.equal(d.tipo, "versionar");
  if (d.tipo === "versionar") assert.equal(d.pausa, false);
});

test("ejercicios con ejecuciones aunque el rango esté vacío → versionar", () => {
  const d = decidirEdicion(
    entrada({
      plan: {
        estado: "activo",
        fechaInicio: "2026-12-10",
        fechaFin: "2026-12-31",
      },
      ejerciciosCambian: true,
      hayEjecuciones: true,
    }),
  );
  assert.equal(d.tipo, "versionar");
});

test("plan sin historial → en sitio; inicio pasado se sube a hoy solo si cambia", () => {
  const futuro = decidirEdicion(
    entrada({
      plan: {
        estado: "activo",
        fechaInicio: "2026-12-10",
        fechaFin: "2026-12-31",
      },
      pedidas: { fechaInicio: "2026-12-20" },
      ejerciciosCambian: true,
    }),
  );
  assert.equal(futuro.tipo, "en_sitio");
  if (futuro.tipo === "en_sitio")
    assert.equal(futuro.fechas.fechaInicio, "2026-12-20");

  const alPasado = decidirEdicion(
    entrada({
      plan: {
        estado: "activo",
        fechaInicio: "2026-12-10",
        fechaFin: "2026-12-31",
      },
      pedidas: { fechaInicio: "2026-11-01" },
    }),
  );
  assert.equal(alPasado.tipo, "en_sitio");
  if (alPasado.tipo === "en_sitio")
    assert.equal(alPasado.fechas.fechaInicio, HOY);

  // Un borrador con inicio pasado al que solo se le cambia el título no se mueve.
  const borrador = decidirEdicion(
    entrada({
      plan: {
        estado: "borrador",
        fechaInicio: "2026-11-01",
        fechaFin: "2026-11-30",
      },
      pedidas: { fechaInicio: "2026-11-01", fechaFin: "2026-11-30" },
    }),
  );
  assert.equal(borrador.tipo, "en_sitio");
  if (borrador.tipo === "en_sitio") {
    assert.equal(borrador.cambianFechas, false);
    assert.equal(borrador.fechas.fechaInicio, "2026-11-01");
  }
});

test("pausa que empieza después del fin → rechazar por fechas inválidas", () => {
  const d = decidirEdicion(entrada({ pedidas: { fechaInicio: "2027-02-01" } }));
  assert.deepEqual(d, { tipo: "rechazar", motivo: MOTIVO_FECHAS_INVALIDAS });
});

test("plan que empezó hoy con actividad hoy tiene historial", () => {
  const d = decidirEdicion(
    entrada({
      plan: { estado: "activo", fechaInicio: HOY, fechaFin: "2026-12-31" },
      pedidas: { fechaInicio: "2026-12-15" },
      actividadHoy: true,
    }),
  );
  assert.equal(d.tipo, "versionar");
  if (d.tipo === "versionar") assert.equal(d.pausa, true);
  // Sin actividad hoy no hay historial: se mueve en sitio.
  const sin = decidirEdicion(
    entrada({
      plan: { estado: "activo", fechaInicio: HOY, fechaFin: "2026-12-31" },
      pedidas: { fechaInicio: "2026-12-15" },
    }),
  );
  assert.equal(sin.tipo, "en_sitio");
});

test("plan legacy sin fechas: alargar no versiona, poner inicio futuro sí (pausa)", () => {
  const legacy = { estado: "activo" as const };
  assert.equal(
    decidirEdicion(
      entrada({ plan: legacy, pedidas: { fechaFin: "2027-01-31" } }),
    ).tipo,
    "en_sitio",
  );
  const d = decidirEdicion(
    entrada({ plan: legacy, pedidas: { fechaInicio: "2026-12-15" } }),
  );
  assert.equal(d.tipo, "versionar");
});

// ─── Ejercicios ───

const BASE = {
  exerciseId: "e1",
  sort: 1,
  tipo: "repeticiones" as const,
  series: 3,
  repeticiones: 12,
  descansoSeg: 30,
  diasSemana: ["L", "X", "V"] as ("L" | "X" | "V")[],
  instruccionesPaciente: "Despacio",
  notasFisio: "Ojo rodilla",
};

test("ejercicios: sin falsos positivos por representación", () => {
  assert.equal(
    ejerciciosCambian([BASE], [{ ...BASE, diasSemana: ["V", "L", "X"] }]),
    false,
  );
  assert.equal(
    ejerciciosCambian([{ ...BASE, tipo: undefined }], [BASE]),
    false,
  );
  assert.equal(
    ejerciciosCambian(
      [{ ...BASE, diasSemana: [] }],
      [{ ...BASE, diasSemana: undefined }],
    ),
    false,
  );
  assert.equal(
    ejerciciosCambian(
      [{ ...BASE, instruccionesPaciente: undefined }],
      [{ ...BASE, instruccionesPaciente: "" }],
    ),
    false,
  );
  assert.equal(
    ejerciciosCambian([BASE], [{ ...BASE, notasFisio: "Otra nota" }]),
    false,
  );
  assert.equal(
    ejerciciosCambian([{ ...BASE, sort: 7 }], [{ ...BASE, sort: 1 }]),
    false,
  );
});

test("ejercicios: cambios reales de prescripción u orden", () => {
  assert.equal(ejerciciosCambian([BASE], [{ ...BASE, series: 4 }]), true);
  assert.equal(
    ejerciciosCambian([BASE], [{ ...BASE, diasSemana: ["L"] }]),
    true,
  );
  assert.equal(
    ejerciciosCambian([BASE], [BASE, { ...BASE, exerciseId: "e2", sort: 2 }]),
    true,
  );
  const b = { ...BASE, exerciseId: "e2", sort: 2 };
  assert.equal(
    ejerciciosCambian(
      [BASE, b],
      [
        { ...b, sort: 1 },
        { ...BASE, sort: 2 },
      ],
    ),
    true,
  );
});

test("notas privadas: se detectan por posición", () => {
  assert.deepEqual(
    notasFisioCambiadas([BASE], [{ ...BASE, notasFisio: "Nueva" }]),
    [{ indice: 0, notasFisio: "Nueva" }],
  );
  assert.deepEqual(
    notasFisioCambiadas([BASE], [{ ...BASE, notasFisio: "  Ojo rodilla " }]),
    [],
  );
});
