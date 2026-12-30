/**
 * Tests unitarios de la regla de vigencia de planes (`planStatus.ts`).
 *
 * Cómo correr:
 *   npx tsx convex/_helpers/planStatus.test.ts
 */

import { strict as assert } from "node:assert";
import {
  computeFechaCierre,
  planCuentaEnFecha,
  planHaContado,
  PlanVigencia,
  requiereReabrirComoVersion,
} from "./planStatus";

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

const HOY = "2026-12-07";
const VENTANA = { fechaInicio: "2026-11-01", fechaFin: "2026-12-31" };

function plan(p: Partial<PlanVigencia>): PlanVigencia {
  return { estado: "activo", ...VENTANA, ...p } as PlanVigencia;
}

console.log("planStatus.test.ts");

// ─── planCuentaEnFecha ───

test("activo / completado / modificado cuentan dentro de su ventana", () => {
  for (const estado of ["activo", "completado", "modificado"] as const) {
    assert.equal(
      planCuentaEnFecha(plan({ estado }), "2026-11-15"),
      true,
      estado,
    );
    assert.equal(
      planCuentaEnFecha(plan({ estado }), "2026-10-31"),
      false,
      estado,
    );
    assert.equal(
      planCuentaEnFecha(plan({ estado }), "2027-01-01"),
      false,
      estado,
    );
  }
});

test("extremos de la ventana son inclusivos", () => {
  assert.equal(planCuentaEnFecha(plan({}), "2026-11-01"), true);
  assert.equal(planCuentaEnFecha(plan({}), "2026-12-31"), true);
});

test("fechaCierre corta la ventana en cualquier estado (es el primer día que NO cuenta)", () => {
  for (const estado of [
    "activo",
    "completado",
    "modificado",
    "cancelado",
    "borrador",
  ] as const) {
    const p = plan({ estado, fechaCierre: "2026-12-01" });
    assert.equal(planCuentaEnFecha(p, "2026-11-30"), true, estado);
    assert.equal(planCuentaEnFecha(p, "2026-12-01"), false, estado);
  }
});

test("cancelado / borrador sin fechaCierre no cuentan nunca", () => {
  assert.equal(
    planCuentaEnFecha(plan({ estado: "cancelado" }), "2026-11-15"),
    false,
  );
  assert.equal(
    planCuentaEnFecha(plan({ estado: "borrador" }), "2026-11-15"),
    false,
  );
});

test("sin fechas (legacy) cuenta siempre si el estado cuenta", () => {
  const p = { estado: "activo" } as PlanVigencia;
  assert.equal(planCuentaEnFecha(p, "2020-01-01"), true);
});

// ─── computeFechaCierre ───

test("cerrar un activo sin actividad hoy → deja de contar hoy", () => {
  assert.equal(computeFechaCierre({ estado: "activo" }, HOY, false), HOY);
});

test("cerrar un activo con actividad hoy → deja de contar mañana", () => {
  assert.equal(
    computeFechaCierre({ estado: "activo" }, HOY, true),
    "2026-12-08",
  );
});

test("cerrar un completado → también fija fechaCierre", () => {
  assert.equal(computeFechaCierre({ estado: "completado" }, HOY, false), HOY);
});

test("borrador que nunca se publicó → no fija fechaCierre (no contaba)", () => {
  assert.equal(
    computeFechaCierre({ estado: "borrador" }, HOY, false),
    undefined,
  );
});

test("cancelado → borrador conserva el cierre previo", () => {
  assert.equal(
    computeFechaCierre(
      { estado: "cancelado", fechaCierre: "2026-11-20" },
      HOY,
      false,
    ),
    "2026-11-20",
  );
});

test("nunca amplía un cierre previo: se queda el menor", () => {
  assert.equal(
    computeFechaCierre(
      { estado: "completado", fechaCierre: "2026-11-20" },
      HOY,
      true,
    ),
    "2026-11-20",
  );
});

// ─── planHaContado ───

test("activo que empezó antes de hoy → ha contado", () => {
  assert.equal(planHaContado(plan({}), HOY), true);
});

test("activo que empieza hoy o en el futuro → no ha contado", () => {
  assert.equal(planHaContado(plan({ fechaInicio: HOY }), HOY), false);
  assert.equal(planHaContado(plan({ fechaInicio: "2026-12-20" }), HOY), false);
});

test("borrador nunca publicado → no ha contado", () => {
  assert.equal(planHaContado(plan({ estado: "borrador" }), HOY), false);
});

test("cerrado el mismo día de su inicio → no ha contado", () => {
  assert.equal(
    planHaContado(
      plan({
        estado: "cancelado",
        fechaInicio: "2026-12-01",
        fechaCierre: "2026-12-01",
      }),
      HOY,
    ),
    false,
  );
});

test("cancelado con fechaCierre tras su inicio → ha contado", () => {
  assert.equal(
    planHaContado(
      plan({ estado: "cancelado", fechaCierre: "2026-11-15" }),
      HOY,
    ),
    true,
  );
});

test("legacy sin fechaInicio: ha contado si contaba ayer o antes", () => {
  assert.equal(planHaContado({ estado: "activo" } as PlanVigencia, HOY), true);
  assert.equal(
    planHaContado({ estado: "cancelado" } as PlanVigencia, HOY),
    false,
  );
});

// ─── requiereReabrirComoVersion ───

test("deshacer un cierre del mismo día → en sitio", () => {
  assert.equal(
    requiereReabrirComoVersion(
      plan({ estado: "cancelado", fechaCierre: HOY }),
      HOY,
    ),
    false,
  );
  assert.equal(
    requiereReabrirComoVersion(
      plan({ estado: "completado", fechaCierre: "2026-12-08" }),
      HOY,
    ),
    false,
  );
});

test("cerrado antes de hoy → nueva versión (no reescribe el hueco)", () => {
  assert.equal(
    requiereReabrirComoVersion(
      plan({ estado: "cancelado", fechaCierre: "2026-12-01" }),
      HOY,
    ),
    true,
  );
  assert.equal(
    requiereReabrirComoVersion(
      plan({ estado: "borrador", fechaCierre: "2026-12-01" }),
      HOY,
    ),
    true,
  );
});

test("cancelado legacy ya empezado → nueva versión; aún no empezado → en sitio", () => {
  assert.equal(
    requiereReabrirComoVersion(plan({ estado: "cancelado" }), HOY),
    true,
  );
  assert.equal(
    requiereReabrirComoVersion(
      plan({ estado: "cancelado", fechaInicio: "2026-12-20" }),
      HOY,
    ),
    false,
  );
});

test("publicar un borrador nuevo o un completado natural → en sitio", () => {
  assert.equal(
    requiereReabrirComoVersion(plan({ estado: "borrador" }), HOY),
    false,
  );
  assert.equal(
    requiereReabrirComoVersion(plan({ estado: "completado" }), HOY),
    false,
  );
});
