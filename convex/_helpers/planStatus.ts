import { Doc, Id } from "../_generated/dataModel";
import { QueryCtx, MutationCtx } from "../_generated/server";
import { addDaysToYMD } from "./datetime";

type Ctx = QueryCtx | MutationCtx;

/**
 * Devuelve true si el plan está "en curso" en la fecha indicada
 * (`hoyMadrid` en formato YYYY-MM-DD, zona Europe/Madrid):
 *   - `plan.estado === 'activo'`
 *   - `plan.fechaInicio` es nula **o** `<= hoyMadrid`
 *   - `plan.fechaFin` es nula **o** `>= hoyMadrid`
 *
 * Es la única definición canónica de "plan en curso". Consumidores:
 *   - `plans.queries.listEnCursoPacientesInClinics`
 *   - `snapshots.internal.recomputeClinicForWindow`
 */
export function isPlanEnCurso(
  plan: Pick<Doc<"plans">, "estado" | "fechaInicio" | "fechaFin">,
  hoyMadrid: string,
): boolean {
  if (plan.estado !== "activo") return false;
  if (plan.fechaInicio && plan.fechaInicio > hoyMadrid) return false;
  if (plan.fechaFin && plan.fechaFin < hoyMadrid) return false;
  return true;
}

// ─── REGLA ÚNICA DE "PLAN PROGRAMADO EN UNA FECHA" ───

export type PlanVigencia = Pick<
  Doc<"plans">,
  "estado" | "fechaInicio" | "fechaFin" | "fechaCierre"
>;

/**
 * La fecha cae dentro de la ventana en que el plan estuvo programado:
 * `[fechaInicio, fechaFin]` (extremos opcionales) y antes de su cierre.
 */
function enVentana(plan: PlanVigencia, fecha: string): boolean {
  if (plan.fechaInicio && plan.fechaInicio > fecha) return false;
  if (plan.fechaFin && plan.fechaFin < fecha) return false;
  if (plan.fechaCierre && plan.fechaCierre <= fecha) return false;
  return true;
}

/**
 * Regla canónica: ¿cuenta el plan como programado para el paciente en
 * `fecha`? Es lo que alimenta los ejercicios ESPERADOS de rollups, sesiones,
 * detalle del día, próxima sesión y recordatorios push.
 *
 * - `activo` / `completado` / `modificado`: cuentan dentro de su ventana.
 *   `modificado` ya llega con la `fechaFin` recortada por `version()`.
 * - `cancelado` / `borrador`: solo cuentan si tienen `fechaCierre`, es decir,
 *   si se cerraron estando activos; entonces cuentan HASTA el cierre. Un
 *   cancelado legacy (anterior a `fechaCierre`) sigue excluido entero.
 * - `fechaCierre` corta la ventana en cualquier estado: un plan completado
 *   antes de tiempo deja de contar desde el día del cierre aunque su
 *   `fechaFin` sea posterior.
 *
 * Así cerrar un plan solo afecta a hoy y a los días siguientes: los días
 * pasados quedan como los vio el paciente (mismo principio que `version()`).
 */
export function planCuentaEnFecha(plan: PlanVigencia, fecha: string): boolean {
  switch (plan.estado) {
    case "activo":
    case "completado":
    case "modificado":
      return enVentana(plan, fecha);
    case "cancelado":
    case "borrador":
      return plan.fechaCierre !== undefined && enVentana(plan, fecha);
  }
}

/** Estados desde los que el plan estaba contando al cerrarse. */
function estadoContaba(estado: Doc<"plans">["estado"]): boolean {
  return estado === "activo" || estado === "completado";
}

/**
 * `fechaCierre` que debe quedar al cerrar el plan (`today` en la TZ del
 * paciente). `undefined` ⇒ no se fija (el plan no estaba contando: p.ej. un
 * borrador que nunca se publicó y se cancela).
 *
 * - Por defecto el plan deja de contar desde HOY.
 * - Si el paciente ya ha hecho hoy ejercicios de este plan, deja de contar
 *   desde MAÑANA: el día en curso queda como lo vivió (si no, un 8/8 hecho
 *   por la mañana se convertiría en "descanso + 8 extras").
 * - Nunca se amplía un cierre previo (se queda el menor).
 */
export function computeFechaCierre(
  plan: Pick<Doc<"plans">, "estado" | "fechaCierre">,
  today: string,
  actividadHoy: boolean,
): string | undefined {
  if (!estadoContaba(plan.estado)) return plan.fechaCierre;
  const candidata = actividadHoy ? addDaysToYMD(today, 1) : today;
  if (plan.fechaCierre && plan.fechaCierre < candidata) return plan.fechaCierre;
  return candidata;
}

/**
 * ¿Contó el plan como programado algún día ANTERIOR a hoy? Si es así, sus
 * días pasados forman parte del historial del paciente y el plan no puede
 * borrarse físicamente (se cancela).
 */
export function planHaContado(plan: PlanVigencia, today: string): boolean {
  // La ventana en que cuenta es contigua: si contó algún día anterior a hoy,
  // contó su primer día. Sin `fechaInicio` (legacy) se prueba el último día
  // pasado posible.
  if (plan.fechaInicio) {
    return (
      plan.fechaInicio < today && planCuentaEnFecha(plan, plan.fechaInicio)
    );
  }
  let sonda = addDaysToYMD(today, -1);
  if (plan.fechaFin && plan.fechaFin < sonda) sonda = plan.fechaFin;
  if (plan.fechaCierre && plan.fechaCierre <= sonda) {
    sonda = addDaysToYMD(plan.fechaCierre, -1);
  }
  return planCuentaEnFecha(plan, sonda);
}

/**
 * Al reactivar un plan cerrado: ¿hay que reabrirlo como versión nueva en
 * lugar de reactivarlo en el mismo documento? Sí cuando reactivarlo en sitio
 * reescribiría días pasados:
 *   - Se cerró antes de hoy (`fechaCierre < today`): los días entre el cierre
 *     y hoy pasarían a contar como fallidos.
 *   - Cancelado legacy (sin `fechaCierre`) que ya había empezado: todo su
 *     pasado, hoy excluido, volvería a contar.
 * Deshacer un cierre el mismo día (`fechaCierre >= today`) o publicar un
 * borrador nuevo se resuelve en sitio.
 */
export function requiereReabrirComoVersion(
  plan: PlanVigencia,
  today: string,
): boolean {
  if (plan.estado === "activo" || plan.estado === "modificado") return false;
  if (plan.fechaCierre !== undefined) return plan.fechaCierre < today;
  if (plan.estado === "cancelado") {
    return !!plan.fechaInicio && plan.fechaInicio < today;
  }
  return false;
}

/**
 * Resuelve si un paciente tiene al menos un plan en curso (ver
 * `isPlanEnCurso`). Usa el índice `by_pacienteId_estado` para evitar
 * recorrer todos los planes del paciente.
 */
export async function pacienteTienePlanEnCurso(
  ctx: Ctx,
  pacienteId: Id<"users">,
  hoyMadrid: string,
): Promise<boolean> {
  const planesActivos = await ctx.db
    .query("plans")
    .withIndex("by_pacienteId_estado", (q) =>
      q.eq("pacienteId", pacienteId).eq("estado", "activo"),
    )
    .collect();
  return planesActivos.some((p) => isPlanEnCurso(p, hoyMadrid));
}

/**
 * Variante de `pacienteTienePlanEnCurso` acotada a una clínica: un paciente
 * multiclínica solo cuenta como activo en las clínicas donde tiene un plan
 * en curso (misma partición que el aggregate `patientsWithActivePlanByClinic`).
 */
export async function pacienteTienePlanEnCursoEnClinica(
  ctx: Ctx,
  pacienteId: Id<"users">,
  clinicId: Id<"clinics">,
  hoy: string,
): Promise<boolean> {
  const planesActivos = await ctx.db
    .query("plans")
    .withIndex("by_pacienteId_estado", (q) =>
      q.eq("pacienteId", pacienteId).eq("estado", "activo"),
    )
    .collect();
  return planesActivos.some(
    (p) => p.clinicId === clinicId && isPlanEnCurso(p, hoy),
  );
}
