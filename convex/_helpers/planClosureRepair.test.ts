/**
 * Tests unitarios de las reglas de la migración `repairPlanClosures`.
 *
 * Cómo correr:
 *   npx tsx convex/_helpers/planClosureRepair.test.ts
 */

import { strict as assert } from "node:assert";
import {
  computeReversionRestauracion,
  inferirFechaCierreCompletado,
  primerDiaAfectadoRestauracion,
} from "./planClosureRepair";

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

console.log("planClosureRepair.test.ts");

// `antes` real auditado por plans.remove para la Fase 1 v1 de Javier.
const ANTES_JAVIER = {
  estado: "modificado",
  fechaInicio: "2026-11-04",
  fechaFin: "2026-11-09",
  planSucesor: "kx7b60nffk85p7j3wz736dbt5d8hz2zq",
  fechaFinPreVersion: "2026-12-18",
};

test("(a) sucesor existe → vuelve a modificado con su ventana real y su sucesor", () => {
  const out = computeReversionRestauracion(ANTES_JAVIER, true);
  assert.ok(out);
  assert.equal(out.tipo, "volver_a_modificado");
  assert.equal(out.estado, "modificado");
  assert.equal(out.fechaFin, "2026-11-09");
  assert.equal(out.planSucesor, "kx7b60nffk85p7j3wz736dbt5d8hz2zq");
  assert.equal(out.fechaCierre, undefined);
});

test("(a) sucesor borrado → cancelado con fechaCierre tras su ventana real", () => {
  const out = computeReversionRestauracion(ANTES_JAVIER, false);
  assert.ok(out);
  assert.equal(out.tipo, "cerrar");
  assert.equal(out.estado, "cancelado");
  assert.equal(out.fechaFin, "2026-11-09");
  assert.equal(out.fechaCierre, "2026-11-10");
  assert.equal(out.planSucesor, undefined);
});

test("(a) `antes` que no era modificado con sucesor → null", () => {
  assert.equal(computeReversionRestauracion({ estado: "activo" }, true), null);
  assert.equal(
    computeReversionRestauracion(
      { estado: "modificado", planSucesor: null },
      true,
    ),
    null,
  );
});

test("(a) primer día afectado = día siguiente al final real del predecesor", () => {
  assert.equal(primerDiaAfectadoRestauracion(ANTES_JAVIER), "2026-11-10");
  assert.equal(primerDiaAfectadoRestauracion({ estado: "modificado" }), null);
});

test("(b) override manda", () => {
  assert.deepEqual(
    inferirFechaCierreCompletado({
      fechaInicio: "2026-11-01",
      today: "2026-12-07",
      override: "2026-11-20",
      ultimaActividad: "2026-12-01",
    }),
    { fechaCierre: "2026-11-20", fuente: "override" },
  );
});

test("(b) sin override → día siguiente a la última actividad", () => {
  assert.deepEqual(
    inferirFechaCierreCompletado({
      fechaInicio: "2026-11-01",
      today: "2026-12-07",
      ultimaActividad: "2026-12-01",
    }),
    { fechaCierre: "2026-12-02", fuente: "ultima_actividad" },
  );
});

test("(b) sin override ni actividad → null (requiere decisión manual)", () => {
  assert.equal(
    inferirFechaCierreCompletado({
      fechaInicio: "2026-11-01",
      today: "2026-12-07",
    }),
    null,
  );
});

test("(b) acotado a [fechaInicio, hoy+1]", () => {
  assert.equal(
    inferirFechaCierreCompletado({
      fechaInicio: "2026-11-01",
      today: "2026-12-07",
      override: "2027-01-10",
    })!.fechaCierre,
    "2026-12-08",
  );
  assert.equal(
    inferirFechaCierreCompletado({
      fechaInicio: "2026-11-01",
      today: "2026-12-07",
      override: "2026-10-01",
    })!.fechaCierre,
    "2026-11-01",
  );
});
