/**
 * Reglas puras de la migración `repairPlanClosures` (testeables en
 * `planClosureRepair.test.ts`).
 *
 * (a) Revertir las restauraciones que hizo `plans.remove` hasta 2026-12: al
 *     eliminar una versión sucesora, el predecesor volvía a `activo` con su
 *     fechaFin original y seguía contando ejercicios esperados (caso Javier).
 * (b) Fijar `fechaCierre` a planes completados a mano antes de su fechaFin,
 *     que seguían sumando esperados que el paciente ya no veía.
 */

import { addDaysToYMD } from "./datetime";

/** Campos del plan guardados en `dataRepairAudit.antes` por `planChainRepair`. */
export interface SnapshotAuditoria {
  estado?: string;
  fechaInicio?: string | null;
  fechaFin?: string | null;
  planSucesor?: string | null;
  fechaFinPreVersion?: string | null;
}

export type PatchPredecesor =
  | {
      /** El sucesor sigue existiendo (cancelado): la cadena vuelve a estar
       *  como la dejó `version()`, con el sucesor como último eslabón. */
      tipo: "volver_a_modificado";
      estado: "modificado";
      fechaFin: string | undefined;
      planSucesor: string;
      fechaFinPreVersion: string | null | undefined;
      fechaCierre: undefined;
    }
  | {
      /** El sucesor se borró: el predecesor se cierra en su ventana real. */
      tipo: "cerrar";
      estado: "cancelado";
      fechaFin: string | undefined;
      fechaCierre: string;
      planSucesor: undefined;
      fechaFinPreVersion: undefined;
    };

/**
 * Patch que deshace una restauración de `plans.remove` a partir del
 * `antes` auditado. Devuelve `null` si el `antes` no describe una
 * restauración (no era un `modificado` con sucesor).
 */
export function computeReversionRestauracion(
  antes: SnapshotAuditoria,
  sucesorExiste: boolean,
): PatchPredecesor | null {
  if (antes.estado !== "modificado" || !antes.planSucesor) return null;
  const fechaFin = antes.fechaFin ?? undefined;
  if (sucesorExiste) {
    return {
      tipo: "volver_a_modificado",
      estado: "modificado",
      fechaFin,
      planSucesor: antes.planSucesor,
      fechaFinPreVersion: antes.fechaFinPreVersion,
      fechaCierre: undefined,
    };
  }
  if (!fechaFin) return null; // sin ventana conocida: no se inventa
  return {
    tipo: "cerrar",
    estado: "cancelado",
    fechaFin,
    fechaCierre: addDaysToYMD(fechaFin, 1),
    planSucesor: undefined,
    fechaFinPreVersion: undefined,
  };
}

/**
 * Primer día afectado por la restauración: desde el día siguiente al final
 * real del predecesor, sus esperados se sumaron (o sustituyeron a los del
 * sucesor) en los rollups.
 */
export function primerDiaAfectadoRestauracion(
  antes: SnapshotAuditoria,
): string | null {
  return antes.fechaFin ? addDaysToYMD(antes.fechaFin, 1) : null;
}

export type FuenteFechaCierre = "override" | "ultima_actividad";

/**
 * `fechaCierre` inferida para un plan completado antes de tiempo. No hay
 * registro de cuándo se completó, así que:
 *   1. `override` manual (acordado con el fisio), si llega.
 *   2. Día siguiente a la última ejecución completada del plan: tras
 *      completarlo, el paciente deja de verlo y no puede registrar más.
 * Nunca después de hoy+1 ni antes del inicio del plan. `null` ⇒ sin datos:
 * hay que pasar un override.
 */
export function inferirFechaCierreCompletado(args: {
  fechaInicio?: string;
  today: string;
  override?: string;
  ultimaActividad?: string;
}): { fechaCierre: string; fuente: FuenteFechaCierre } | null {
  let fechaCierre: string;
  let fuente: FuenteFechaCierre;
  if (args.override) {
    fechaCierre = args.override;
    fuente = "override";
  } else if (args.ultimaActividad) {
    fechaCierre = addDaysToYMD(args.ultimaActividad, 1);
    fuente = "ultima_actividad";
  } else {
    return null;
  }
  const tope = addDaysToYMD(args.today, 1);
  if (fechaCierre > tope) fechaCierre = tope;
  if (args.fechaInicio && fechaCierre < args.fechaInicio) {
    fechaCierre = args.fechaInicio;
  }
  return { fechaCierre, fuente };
}
