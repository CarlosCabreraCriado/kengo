/**
 * Tests unitarios para `dropSupersededVersions` y `seleccionarPlanesQueCuentan`
 * (`expectedExercises.ts`).
 *
 * Cómo correr:
 *   npx tsx convex/_helpers/expectedExercises.test.ts
 */

import { strict as assert } from "node:assert";
import { Doc, Id } from "../_generated/dataModel";
import {
  dropSupersededVersions,
  seleccionarPlanesQueCuentan,
} from "./expectedExercises";
import { DiaSemana, getDiaSemana } from "./datetime";

/**
 * Construye un `Doc<"plans">` mínimo: `dropSupersededVersions` solo usa `_id` y
 * `planSucesor`, el resto se castea para satisfacer el tipo.
 */
function plan(id: string, planSucesor?: string): Doc<"plans"> {
  return {
    _id: id as Id<"plans">,
    planSucesor: planSucesor as Id<"plans"> | undefined,
  } as Doc<"plans">;
}

function ids(plans: Doc<"plans">[]): string[] {
  return plans.map((p) => p._id as string).sort();
}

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

console.log("expectedExercises.test.ts");

test("lista vacía → vacía", () => {
  assert.deepEqual(dropSupersededVersions([]), []);
});

test("plan sin versionar → se conserva", () => {
  const out = dropSupersededVersions([plan("p1")]);
  assert.deepEqual(ids(out), ["p1"]);
});

test("2 versiones ambas vigentes → solo la nueva (descarta el modificado)", () => {
  const out = dropSupersededVersions([plan("p1", "p2"), plan("p2")]);
  assert.deepEqual(ids(out), ["p2"]);
});

test("cadena de 3 versiones todas vigentes → solo la última", () => {
  const out = dropSupersededVersions([
    plan("p1", "p2"),
    plan("p2", "p3"),
    plan("p3"),
  ]);
  assert.deepEqual(ids(out), ["p3"]);
});

test("sucesor NO vigente (no está en la lista) → se conserva el predecesor", () => {
  // Día pre-versionado: solo el plan viejo está vigente; su sucesor existe pero
  // no entra en la lista (fechaInicio futura). Debe mantenerse el viejo.
  const out = dropSupersededVersions([plan("p1", "p2")]);
  assert.deepEqual(ids(out), ["p1"]);
});

test("solape parcial: viejo + intermedio vigentes, último no → queda el intermedio", () => {
  const out = dropSupersededVersions([plan("p1", "p2"), plan("p2", "p3")]);
  assert.deepEqual(ids(out), ["p2"]);
});

test("planes independientes (sin relación de versión) → se conservan todos", () => {
  const out = dropSupersededVersions([plan("a"), plan("b"), plan("c")]);
  assert.deepEqual(ids(out), ["a", "b", "c"]);
});

// ─── seleccionarPlanesQueCuentan: regla canónica con `fechaCierre` ───

type PlanFixture = Partial<Doc<"plans">> & { _id: string };

function p(f: PlanFixture): Doc<"plans"> {
  return {
    estado: "activo",
    clinicId: "c1" as Id<"clinics">,
    ...f,
    _id: f._id as Id<"plans">,
    planSucesor: f.planSucesor as Id<"plans"> | undefined,
  } as Doc<"plans">;
}

test("completado a mano antes de tiempo: cuenta hasta fechaCierre, no hasta fechaFin", () => {
  const planes = [
    p({
      _id: "a",
      estado: "completado",
      fechaInicio: "2026-11-01",
      fechaFin: "2026-12-31",
      fechaCierre: "2026-12-01",
    }),
  ];
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-30")), [
    "a",
  ]);
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-12-01")), []);
});

test("completado legacy (sin fechaCierre) sigue contando hasta fechaFin", () => {
  const planes = [
    p({
      _id: "a",
      estado: "completado",
      fechaInicio: "2026-11-01",
      fechaFin: "2026-11-30",
    }),
  ];
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-30")), [
    "a",
  ]);
});

test("cancelado con fechaCierre: cuenta en su pasado, no después", () => {
  const planes = [
    p({
      _id: "a",
      estado: "cancelado",
      fechaInicio: "2026-11-10",
      fechaFin: "2026-12-18",
      fechaCierre: "2026-11-24",
    }),
  ];
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-23")), [
    "a",
  ]);
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-24")), []);
});

test("cancelado legacy (sin fechaCierre) no cuenta nunca", () => {
  const planes = [
    p({
      _id: "a",
      estado: "cancelado",
      fechaInicio: "2026-11-10",
      fechaFin: "2026-12-18",
    }),
  ];
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-20")), []);
});

test("borrador nunca publicado no cuenta; borrador con fechaCierre cuenta hasta el cierre", () => {
  const planes = [
    p({
      _id: "nuevo",
      estado: "borrador",
      fechaInicio: "2026-11-01",
      fechaFin: "2026-12-31",
    }),
    p({
      _id: "pausado",
      estado: "borrador",
      fechaInicio: "2026-11-01",
      fechaFin: "2026-12-31",
      fechaCierre: "2026-11-15",
    }),
  ];
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-10")), [
    "pausado",
  ]);
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-15")), []);
});

test("v1 modificado con v2 cancelada: cada una cuenta solo en su ventana", () => {
  const planes = [
    p({
      _id: "v1",
      estado: "modificado",
      fechaInicio: "2026-11-04",
      fechaFin: "2026-11-09",
      planSucesor: "v2",
    }),
    p({
      _id: "v2",
      estado: "cancelado",
      fechaInicio: "2026-11-10",
      fechaFin: "2026-12-18",
      fechaCierre: "2026-11-24",
    }),
  ];
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-09")), [
    "v1",
  ]);
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-11-20")), [
    "v2",
  ]);
  assert.deepEqual(ids(seleccionarPlanesQueCuentan(planes, "2026-12-04")), []);
});

test("filtro por clínica tras colapsar versiones", () => {
  const planes = [
    p({ _id: "a", fechaInicio: "2026-11-01", fechaFin: "2026-12-31" }),
    p({
      _id: "b",
      fechaInicio: "2026-11-01",
      fechaFin: "2026-12-31",
      clinicId: "c2" as Id<"clinics">,
    }),
  ];
  assert.deepEqual(
    ids(
      seleccionarPlanesQueCuentan(planes, "2026-11-20", "c2" as Id<"clinics">),
    ),
    ["b"],
  );
});

// ─── Caso real: Javier (estado tras repairPlanClosures) ───
// Ejercicios por plan = lista de `diasSemana` (datos de producción 2026-12-07).

const LMJV: DiaSemana[] = ["L", "M", "J", "V"];
const LMXJV: DiaSemana[] = ["L", "M", "X", "J", "V"];
const TODOS: DiaSemana[] = ["L", "M", "X", "J", "V", "S", "D"];
const rep = (n: number, d: DiaSemana[]) => Array.from({ length: n }, () => d);

const JAVIER: Array<{ plan: Doc<"plans">; ejercicios: DiaSemana[][] }> = [
  {
    plan: p({
      _id: "fase1v1",
      estado: "modificado",
      fechaInicio: "2026-11-04",
      fechaFin: "2026-11-09",
      planSucesor: "fase1v2",
    }),
    ejercicios: [...rep(4, LMJV), ...rep(4, LMXJV)],
  },
  {
    plan: p({
      _id: "fase1v2",
      estado: "cancelado",
      fechaInicio: "2026-11-10",
      fechaFin: "2026-12-18",
      fechaCierre: "2026-11-24",
    }),
    ejercicios: [...rep(4, LMJV), ...rep(4, LMXJV), ...rep(2, ["X", "V"])],
  },
  {
    plan: p({
      _id: "fase0",
      estado: "completado",
      fechaInicio: "2026-10-24",
      fechaFin: "2026-11-17",
    }),
    ejercicios: [...rep(4, TODOS), LMXJV, ["L", "X", "V"]],
  },
  {
    plan: p({
      _id: "post1",
      estado: "modificado",
      fechaInicio: "2026-11-19",
      fechaFin: "2026-11-23",
      planSucesor: "post2",
    }),
    ejercicios: rep(10, LMJV),
  },
  {
    plan: p({
      _id: "post2",
      estado: "modificado",
      fechaInicio: "2026-11-24",
      fechaFin: "2026-12-06",
      planSucesor: "post3",
    }),
    ejercicios: rep(12, ["M", "V"]),
  },
  {
    plan: p({
      _id: "post3",
      estado: "activo",
      fechaInicio: "2026-12-07",
      fechaFin: "2026-12-20",
    }),
    ejercicios: rep(12, ["M", "V"]),
  },
  {
    plan: p({
      _id: "calentamiento",
      estado: "activo",
      fechaInicio: "2026-11-24",
      fechaFin: "2026-12-25",
    }),
    ejercicios: rep(7, ["L", "J"]),
  },
  {
    plan: p({
      _id: "fuerza",
      estado: "activo",
      fechaInicio: "2026-11-24",
      fechaFin: "2026-12-25",
    }),
    ejercicios: rep(5, ["L", "J"]),
  },
];

function esperadosJavier(fecha: string): number {
  const dia = getDiaSemana(fecha);
  const cuentan = new Set(
    seleccionarPlanesQueCuentan(
      JAVIER.map((x) => x.plan),
      fecha,
    ).map((x) => x._id as string),
  );
  return JAVIER.filter((x) => cuentan.has(x.plan._id as string))
    .flatMap((x) => x.ejercicios)
    .filter((dias) => dias.includes(dia)).length;
}

test("Javier 2026-12-04 (viernes): 12 esperados (antes 20 por la Fase 1 resucitada)", () => {
  assert.equal(esperadosJavier("2026-12-04"), 12);
});

test("Javier 2026-11-20 (viernes): 20 esperados = Fase 1 v2 (10) + Post Cirugía v1 (10), lo que veía entonces", () => {
  assert.equal(esperadosJavier("2026-11-20"), 20);
});

test("Javier 2026-11-26 (jueves): 12 esperados = Calentamiento (7) + Fuerza (5)", () => {
  assert.equal(esperadosJavier("2026-11-26"), 12);
});
