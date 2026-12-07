/**
 * Helpers para calcular planes activos y ejercicios esperados de un
 * paciente en una fecha concreta.
 *
 * Comparten lógica con `compliance/internal.ts` (legacy). Esta versión es
 * la canónica para el modelo nuevo (`sessions` rediseñada,
 * `dailyPatientRollup`, `exerciseUsageRollup`).
 */

import { Doc, Id } from "../_generated/dataModel";
import { GenericQueryCtx } from "convex/server";
import type { DataModel } from "../_generated/dataModel";
import { DiaSemana } from "./datetime";
import { planCuentaEnFecha } from "./planStatus";

type DBCtx = GenericQueryCtx<DataModel>;

/**
 * Colapsa cadenas de versiones: descarta todo plan cuyo `planSucesor` también
 * esté presente en la lista. Tras un `plans.version`, el plan viejo
 * (`modificado`) y el nuevo (`activo`) pueden quedar vigentes el mismo día; sin
 * este filtro ambos se contabilizarían y el plan histórico generaría una barra
 * de progreso fantasma (`esperados>0, completados=0`) en el timeline y duplicaría
 * `totalEsperados`. Maneja cadenas de N versiones: cada predecesor se elimina si
 * su sucesor inmediato sigue en la lista.
 */
export function dropSupersededVersions(
  plans: Doc<"plans">[],
): Doc<"plans">[] {
  const ids = new Set(plans.map((p) => p._id));
  return plans.filter((p) => !(p.planSucesor && ids.has(p.planSucesor)));
}

/**
 * Todos los planes del paciente (cualquier estado). Un paciente tiene decenas
 * de planes como mucho; los bucles que evalúan muchos días seguidos
 * (`getNextSessionForPatient`, días virtuales) lo cargan una vez y pasan el
 * resultado a `getActivePlansForPatientOnDate` / `getExpectedExercises…`.
 */
export async function loadPlanesPaciente(
  ctx: DBCtx,
  pacienteId: Id<"users">,
): Promise<Doc<"plans">[]> {
  return await ctx.db
    .query("plans")
    .withIndex("by_pacienteId", (q) => q.eq("pacienteId", pacienteId))
    .collect();
}

/**
 * Parte pura de `getActivePlansForPatientOnDate`: aplica la regla canónica
 * `planCuentaEnFecha`, colapsa versiones y filtra por clínica.
 *
 * Si se pasa `clinicId`, filtra los planes a los de esa clínica (criterio
 * de aislamiento multiclinica). Para preservar compatibilidad con planes
 * legacy sin `clinicId`, esos siguen entrando aunque se filtre — se asume
 * que ya están autorizados por el caller.
 */
export function seleccionarPlanesQueCuentan(
  planes: Doc<"plans">[],
  target: string,
  clinicId?: Id<"clinics">,
): Doc<"plans">[] {
  const cuentan = planes.filter((p) => planCuentaEnFecha(p, target));
  const sinSuperseder = dropSupersededVersions(cuentan);
  if (!clinicId) return sinSuperseder;
  return sinSuperseder.filter(
    (p) => p.clinicId === undefined || p.clinicId === clinicId,
  );
}

/**
 * Devuelve los planes que cuentan como programados para el paciente en la
 * fecha indicada según la regla canónica `planCuentaEnFecha`
 * (`_helpers/planStatus.ts`): activos, completados y versiones históricas
 * dentro de su ventana, y planes cerrados (cancelado/borrador con
 * `fechaCierre`) hasta el día de su cierre. Un plan completado o cancelado a
 * mano deja de contar desde su `fechaCierre`, aunque su `fechaFin`
 * planificada sea posterior.
 *
 * `planes` (opcional): planes del paciente ya cargados con
 * `loadPlanesPaciente`, para no releerlos en bucles de varios días.
 */
export async function getActivePlansForPatientOnDate(
  ctx: DBCtx,
  pacienteId: Id<"users">,
  target: string,
  clinicId?: Id<"clinics">,
  planes?: Doc<"plans">[],
): Promise<Doc<"plans">[]> {
  return seleccionarPlanesQueCuentan(
    planes ?? (await loadPlanesPaciente(ctx, pacienteId)),
    target,
    clinicId,
  );
}

export interface ExpectedExerciseItem {
  planExerciseId: Id<"planExercises">;
  planId: Id<"plans">;
  exerciseId: Id<"exercises">;
}

/**
 * Devuelve la lista expandida de ejercicios esperados para el paciente en
 * la fecha indicada (1 entrada por planExercise). Cada entrada cuenta
 * como una unidad de "completar" en el día.
 */
export async function getExpectedExercisesForPatientOnDate(
  ctx: DBCtx,
  pacienteId: Id<"users">,
  target: string,
  diaSemana: DiaSemana,
  clinicId?: Id<"clinics">,
  planesPaciente?: Doc<"plans">[],
): Promise<ExpectedExerciseItem[]> {
  const planes = await getActivePlansForPatientOnDate(
    ctx,
    pacienteId,
    target,
    clinicId,
    planesPaciente,
  );
  if (planes.length === 0) return [];

  const allItems = await Promise.all(
    planes.map((plan) =>
      ctx.db
        .query("planExercises")
        .withIndex("by_planId", (q) => q.eq("planId", plan._id))
        .collect(),
    ),
  );

  const out: ExpectedExerciseItem[] = [];
  for (let i = 0; i < planes.length; i++) {
    const plan = planes[i];
    for (const item of allItems[i]) {
      // Si no hay diasSemana definidos, el ejercicio aplica todos los días.
      if (
        item.diasSemana &&
        item.diasSemana.length > 0 &&
        !item.diasSemana.includes(diaSemana)
      ) {
        continue;
      }
      out.push({
        planExerciseId: item._id,
        planId: plan._id,
        exerciseId: item.exerciseId,
      });
    }
  }
  return out;
}

/**
 * Devuelve el clinicId del paciente (su primer membership). Devuelve null
 * si el paciente no tiene membership asignado.
 *
 * @deprecated Solo como fallback para datos legados (planes sin `clinicId`).
 * Con un paciente multiclínica devuelve la membresía más antigua, que no
 * tiene por qué ser la del plan: atribuye datos a la clínica equivocada.
 * Deriva la clínica del plan, la sesión o la ejecución de origen.
 */
export async function getClinicIdForPatient(
  ctx: DBCtx,
  pacienteId: Id<"users">,
): Promise<Id<"clinics"> | null> {
  const membership = await ctx.db
    .query("clinicMemberships")
    .withIndex("by_userId", (q) => q.eq("userId", pacienteId))
    .first();
  return membership?.clinicId ?? null;
}

/**
 * Suma totales esperados (cuenta cada planExerciseId) y los agrupa por
 * plan. Útil para `sessions.totalEsperados` y para
 * `dailyPatientRollup.planAggregates`.
 */
export function sumExpectedByPlan(
  items: ExpectedExerciseItem[],
): {
  totalEsperados: number;
  porPlan: Map<Id<"plans">, number>;
} {
  const porPlan = new Map<Id<"plans">, number>();
  for (const it of items) {
    porPlan.set(it.planId, (porPlan.get(it.planId) ?? 0) + 1);
  }
  return { totalEsperados: items.length, porPlan };
}
