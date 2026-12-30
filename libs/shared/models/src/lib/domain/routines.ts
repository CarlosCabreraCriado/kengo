/**
 * Tipos de dominio para rutinas (plantillas)
 * Tipos transformados y listos para usar en las aplicaciones
 */

import { DiaSemana, UUID } from '../types/common';
import { Usuario } from './users';
import { Ejercicio, TipoEjercicio } from './exercises';

// Re-exportado desde el payload (que es donde se define ahora)
export type { VisibilidadRutina } from '../payloads/routines.payload';

/**
 * Rutina transformada para uso en la aplicación
 */
export interface Rutina {
  id: string;
  nombre: string;
  descripcion?: string;
  autor: UUID | Usuario;
  visibilidad: 'privado' | 'clinica';
  /**
   * Clínica a la que está compartida. Solo presente con
   * `visibilidad === 'clinica'`. Se necesita para no reasignar la rutina a la
   * clínica activa al guardarla desde otro contexto.
   */
  clinicId?: string;
  dateCreated?: string;
  dateUpdated?: string;
}

export interface RutinaCompleta extends Rutina {
  autor: Usuario;
  ejercicios: EjercicioRutina[];
}

export interface EjercicioRutina {
  id: string;
  sort: number;
  rutinaId: string;
  ejercicio: Ejercicio;
  /** Denormalizado desde el catálogo; `undefined` ⇒ `'repeticiones'`. */
  tipo?: TipoEjercicio;
  series?: number;
  repeticiones?: number;
  duracionSeg?: number;
  descansoSeg?: number;
  diasSemana?: DiaSemana[];
  instruccionesPaciente?: string;
  notasFisio?: string;
  dateCreated?: string;
  dateUpdated?: string;
}
