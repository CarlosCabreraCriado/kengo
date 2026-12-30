/**
 * Edición de un plan sin reescribir su historial.
 *
 * Problema que resuelve: parchear `fechaInicio`/`fechaFin` o los
 * `planExercises` de un plan que ya contó días cambia lo que esos días
 * "esperaban". Los rollups ya calculados no se tocan, así que el historial
 * queda inestable: cualquier recálculo posterior lo reescribe (caso de los
 * planes cuyo inicio se retrasó tras haber contado, revisión 2026-12-07).
 *
 * Regla: el servidor decide si la edición se guarda en el mismo plan o crea
 * una versión nueva, comparando los días ya contados antes y después:
 *   - `en_sitio`: los días contados no cambian (título, descripción, notas
 *     privadas, alargar el fin de un plan en curso, mover fechas de un plan
 *     que aún no ha empezado...).
 *   - `versionar`: cambiarían (retrasar el inicio de un plan en curso,
 *     reabrir un plan caducado ampliando su fin) o cambian los ejercicios de
 *     un plan con historial. Solo desde `activo`: la versión nueva nace
 *     `activo` y versionar un plan cerrado lo reactivaría de tapadillo.
 *   - `rechazar`: plan cerrado cuyo historial cambiaría, o fechas inválidas.
 *
 * Retrasar el inicio sin tocar ejercicios es una PAUSA: el plan viejo deja de
 * contar desde el límite y no hay ejercicios hasta el nuevo inicio. Si además
 * cambian los ejercicios es una "nueva fase": el viejo sigue hasta la víspera.
 *
 * Funciones puras — tests en `planEdicion.test.ts`.
 */

import { addDaysToYMD } from "./datetime";
import {
  DiaSemana,
  normalizarMetricaEjercicio,
  TipoEjercicio,
} from "./exercises";
import { PlanVigencia } from "./planStatus";

// ─── LÍMITE Y DÍAS CONTADOS ───

/**
 * Primer día que todavía no es historia. Hoy cuenta como historia si el
 * paciente ya hizo ejercicios del plan (mismo criterio que
 * `computeFechaCierre`): su día en curso debe quedar como lo vivió.
 */
export function limiteHistoria(hoy: string, actividadHoy: boolean): string {
  return actividadHoy ? addDaysToYMD(hoy, 1) : hoy;
}

export interface RangoContado {
  /** `undefined` = plan legacy sin `fechaInicio` (sin suelo). */
  desde?: string;
  hasta: string;
}

function estadoCuenta(plan: PlanVigencia): boolean {
  switch (plan.estado) {
    case "activo":
    case "completado":
    case "modificado":
      return true;
    case "cancelado":
    case "borrador":
      return plan.fechaCierre !== undefined;
  }
}

/**
 * Días anteriores a `limite` en los que el plan contó como programado (ver
 * `planCuentaEnFecha`). La ventana es contigua, así que basta con sus
 * extremos: `[fechaInicio, min(fechaFin, fechaCierre-1, limite-1)]`.
 * `null` si no contó ningún día.
 */
export function rangoContado(
  plan: PlanVigencia,
  limite: string,
): RangoContado | null {
  if (!estadoCuenta(plan)) return null;
  let hasta = addDaysToYMD(limite, -1);
  if (plan.fechaFin && plan.fechaFin < hasta) hasta = plan.fechaFin;
  if (plan.fechaCierre) {
    const ultimoAntesDelCierre = addDaysToYMD(plan.fechaCierre, -1);
    if (ultimoAntesDelCierre < hasta) hasta = ultimoAntesDelCierre;
  }
  if (plan.fechaInicio && plan.fechaInicio > hasta) return null;
  return { desde: plan.fechaInicio, hasta };
}

function mismoRango(a: RangoContado | null, b: RangoContado | null): boolean {
  if (a === null || b === null) return a === b;
  return a.desde === b.desde && a.hasta === b.hasta;
}

// ─── EJERCICIOS ───

/** Ejercicio prescrito tal como se guarda (o tras `sanearEjercicioPrescrito`). */
export interface EjercicioComparable {
  exerciseId: string;
  sort: number;
  tipo?: TipoEjercicio;
  series?: number;
  repeticiones?: number;
  duracionSeg?: number;
  descansoSeg?: number;
  diasSemana?: DiaSemana[];
  instruccionesPaciente?: string;
  notasFisio?: string;
}

const ORDEN_DIAS: DiaSemana[] = ["L", "M", "X", "J", "V", "S", "D"];

/**
 * Lo que el PACIENTE ve de un ejercicio, sin ruido de representación:
 * `tipo` legacy ausente = repeticiones, `diasSemana` vacío = todos los días
 * (igual que `getExpectedExercisesForPatientOnDate`), `""` = ausente.
 * Excluye `notasFisio`: es privada del fisio y no cambia la prescripción.
 */
function clavePaciente(ej: EjercicioComparable): string {
  const m = normalizarMetricaEjercicio({
    tipo: ej.tipo ?? "repeticiones",
    repeticiones: ej.repeticiones,
    duracionSeg: ej.duracionSeg,
  });
  const dias =
    ej.diasSemana && ej.diasSemana.length > 0
      ? ORDEN_DIAS.filter((d) => ej.diasSemana!.includes(d)).join("")
      : "";
  return JSON.stringify([
    ej.exerciseId,
    m.tipo,
    ej.series ?? null,
    m.repeticiones ?? null,
    m.duracionSeg ?? null,
    ej.descansoSeg ?? null,
    dias,
    ej.instruccionesPaciente?.trim() || null,
  ]);
}

function ordenados<T extends { sort: number }>(lista: readonly T[]): T[] {
  return [...lista].sort((a, b) => a.sort - b.sort);
}

/** ¿Cambia la prescripción que ve el paciente (orden incluido)? */
export function ejerciciosCambian(
  actuales: readonly EjercicioComparable[],
  nuevos: readonly EjercicioComparable[],
): boolean {
  if (actuales.length !== nuevos.length) return true;
  const a = ordenados(actuales);
  const b = ordenados(nuevos);
  return a.some((ej, i) => clavePaciente(ej) !== clavePaciente(b[i]));
}

/**
 * Notas privadas a actualizar en sitio cuando la prescripción NO cambia:
 * pares (posición en orden de `sort`, nota nueva) que difieren.
 */
export function notasFisioCambiadas(
  actuales: readonly EjercicioComparable[],
  nuevos: readonly EjercicioComparable[],
): { indice: number; notasFisio: string | undefined }[] {
  const a = ordenados(actuales);
  const b = ordenados(nuevos);
  const cambios: { indice: number; notasFisio: string | undefined }[] = [];
  a.forEach((ej, i) => {
    const antes = ej.notasFisio?.trim() || undefined;
    const despues = b[i]?.notasFisio?.trim() || undefined;
    if (antes !== despues) cambios.push({ indice: i, notasFisio: despues });
  });
  return cambios;
}

// ─── DECISIÓN ───

export interface EntradaEdicion {
  plan: PlanVigencia;
  /** Fechas enviadas por el cliente. `undefined` = sin cambio. */
  pedidas: { fechaInicio?: string; fechaFin?: string };
  /** Hoy en la TZ del paciente. */
  hoy: string;
  /** El paciente ya completó hoy ejercicios de este plan (o de su cadena). */
  actividadHoy: boolean;
  /** Hay `exerciseExecutions` del plan (en cualquier fecha). */
  hayEjecuciones: boolean;
  ejerciciosCambian: boolean;
}

export interface FechasEfectivas {
  fechaInicio?: string;
  fechaFin?: string;
}

export type DecisionEdicion =
  | {
      tipo: "en_sitio";
      fechas: FechasEfectivas;
      /** `fechaCierre` a fijar (plan completado caducado al que se amplía el fin). */
      fechaCierre?: string;
      /** ¿Cambian las fechas efectivas respecto al plan? */
      cambianFechas: boolean;
    }
  | {
      tipo: "versionar";
      fechas: FechasEfectivas;
      pausa: boolean;
      limite: string;
    }
  | { tipo: "rechazar"; motivo: string };

export const MOTIVO_PLAN_CERRADO =
  "Este plan ya tiene días registrados y está cerrado. Reactiva el plan antes de cambiar sus fechas o ejercicios.";
export const MOTIVO_FECHAS_INVALIDAS =
  "La fecha de inicio no puede ser posterior a la fecha de fin.";

/**
 * Decide cómo aplicar una edición (ver cabecera del módulo).
 *
 * Normalización de las fechas pedidas, solo para las que cambian (el editor
 * reenvía siempre las actuales):
 *   - Sin historial: el inicio no puede quedar en el pasado (suelo en hoy).
 *   - Con historial: un inicio ≤ límite se ignora (una "pausa" de cero días
 *     solo crearía una versión inútil); el fin no puede borrar días ya
 *     vividos (suelo en el último día contado).
 *   - Ampliar el fin de un `completado` sin `fechaCierre` (caducado por el
 *     cron) le fija `fechaCierre`: sus días entre el fin antiguo y hoy no
 *     pasan a contar. Si luego se reactiva, se reabre como versión nueva.
 */
export function decidirEdicion(e: EntradaEdicion): DecisionEdicion {
  const { plan, pedidas, hoy } = e;
  const limite = limiteHistoria(hoy, e.actividadHoy);
  const rangoActual = rangoContado(plan, limite);
  const historial = rangoActual !== null;

  let fechaInicio = plan.fechaInicio;
  let fechaFin = plan.fechaFin;
  let fechaCierre = plan.fechaCierre;

  const pedidoInicio = pedidas.fechaInicio;
  if (pedidoInicio !== undefined && pedidoInicio !== plan.fechaInicio) {
    if (!historial) {
      fechaInicio = pedidoInicio < hoy ? hoy : pedidoInicio;
    } else if (pedidoInicio > limite) {
      fechaInicio = pedidoInicio;
    }
    // Con historial y pedido ≤ límite: se conserva el inicio actual.
  }

  const pedidoFin = pedidas.fechaFin;
  if (pedidoFin !== undefined && pedidoFin !== plan.fechaFin) {
    fechaFin = pedidoFin;
    if (rangoActual && fechaFin < rangoActual.hasta) {
      fechaFin = rangoActual.hasta;
    }
    if (
      plan.estado === "completado" &&
      plan.fechaCierre === undefined &&
      plan.fechaFin &&
      fechaFin > plan.fechaFin
    ) {
      const trasElFin = addDaysToYMD(plan.fechaFin, 1);
      fechaCierre = trasElFin < limite ? trasElFin : limite;
    }
  }

  const cambianFechas =
    fechaInicio !== plan.fechaInicio || fechaFin !== plan.fechaFin;
  if (cambianFechas && fechaInicio && fechaFin && fechaInicio > fechaFin) {
    return { tipo: "rechazar", motivo: MOTIVO_FECHAS_INVALIDAS };
  }

  const rangoNuevo = rangoContado(
    { estado: plan.estado, fechaInicio, fechaFin, fechaCierre },
    limite,
  );
  const ejerciciosExigenVersion =
    e.ejerciciosCambian && (historial || e.hayEjecuciones);

  if (mismoRango(rangoActual, rangoNuevo) && !ejerciciosExigenVersion) {
    return {
      tipo: "en_sitio",
      fechas: { fechaInicio, fechaFin },
      ...(fechaCierre !== plan.fechaCierre ? { fechaCierre } : {}),
      cambianFechas,
    };
  }

  if (plan.estado !== "activo") {
    return { tipo: "rechazar", motivo: MOTIVO_PLAN_CERRADO };
  }

  return {
    tipo: "versionar",
    fechas: { fechaInicio, fechaFin },
    pausa: !e.ejerciciosCambian && !!fechaInicio && fechaInicio > limite,
    limite,
  };
}
