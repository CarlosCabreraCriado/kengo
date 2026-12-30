import {
  Injectable,
  computed,
  inject,
  signal,
  type Signal,
  type WritableSignal,
} from '@angular/core';
import type { FunctionReturnType } from 'convex/server';
import { assetUrl } from '../../../core/utils/asset-url';
import { ConvexService } from '../../../core/convex/convex.service';
import { LoggerService } from '../../../core/services/logger.service';
import { SessionService } from '../../../core/auth/services/session.service';
import { ClinicaActivaService } from '../../../core/auth/services/clinica-activa.service';
import { mapConvexBase, mapId } from '../../../shared/utils/convex-mappers';
import {
  createFilteredList,
  type FilteredList,
} from '../../../shared/data-access/create-filtered-list';
import { api } from '../../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../../convex/_generated/dataModel';
import {
  describirErrorRutina,
  errorRutinaLocal,
  type ErrorRutina,
} from './rutina-error';

import {
  Rutina,
  RutinaCompleta,
  EjercicioRutina,
  CreateRutinaPayload,
  VisibilidadRutina,
  Ejercicio,
  Usuario,
} from '../../../../types/global';

type RutinaConvex = NonNullable<
  FunctionReturnType<typeof api.routines.queries.getById>
>;

type FiltroVisibilidad = 'todas' | 'privadas' | 'clinica';

/**
 * Resultado discriminado de `getRutinaById`: distingue "sin acceso" (la
 * rutina existe pero pertenece a una clínica donde el usuario no es miembro)
 * de un fallo genérico, para que la UI no los confunda con "sin ejercicios".
 */
export type GetRutinaResult =
  | { status: 'ok'; rutina: RutinaCompleta }
  | { status: 'no-acceso' }
  | { status: 'error' };

/**
 * Resultado de una escritura de rutina. A diferencia del `boolean` que
 * devolvían antes estos métodos, conserva el motivo del fallo para que el
 * editor pueda explicárselo al usuario en un diálogo.
 */
export type GuardarRutinaResult =
  | { status: 'ok'; id: string }
  | { status: 'fallo'; error: ErrorRutina };

@Injectable({ providedIn: 'root' })
export class RutinasService {
  private convex = inject(ConvexService);
  private sessionService = inject(SessionService);
  private clinicaActiva = inject(ClinicaActivaService);
  private logger = inject(LoggerService);

  readonly filtroVisibilidad: WritableSignal<FiltroVisibilidad> =
    signal('todas');

  private readonly routinesQuery = this.convex.watchQuery(
    api.routines.queries.list,
    () => {
      if (!this.sessionService.usuario()?.id) return 'skip' as const;
      // Aislamiento multiclínica: las rutinas de clínica se acotan a la
      // clínica activa. Leer la señal aquí re-suscribe la query al cambiar
      // de clínica. Si el usuario tiene clínicas pero aún no hay activa
      // (autoselección pendiente en el primer arranque), esperamos.
      const clinicId = this.clinicaActiva.selectedClinicaId();
      if (this.sessionService.misclinicas().length > 0 && !clinicId) {
        return 'skip' as const;
      }
      const vis = this.filtroVisibilidad();
      const visibilidad =
        vis === 'privadas'
          ? ('privado' as const)
          : vis === 'clinica'
            ? ('clinica' as const)
            : undefined;
      return {
        visibilidad,
        clinicId: (clinicId ?? undefined) as never,
        search: this.busqueda().trim() || undefined,
      };
    },
  );

  private readonly rawRutinas: Signal<Rutina[]> = computed<Rutina[]>(() => {
    const raw = this.routinesQuery.value();
    if (!raw) return [];

    return raw.map((r) => ({
      ...mapConvexBase(r),
      nombre: r.nombre,
      descripcion: r.descripcion,
      autor: r.autorId,
      visibilidad: r.visibilidad,
      clinicId: r.clinicId,
    }));
  });

  // Caso server-side: la búsqueda viaja en el query Convex; el factory
  // sólo aporta paginación y signals base. No se pasa `searchPredicate`.
  private readonly _list: FilteredList<Rutina> = createFilteredList<Rutina>({
    source: this.rawRutinas,
  });

  readonly busqueda: WritableSignal<string> = this._list.busqueda;
  readonly page: WritableSignal<number> = this._list.page;
  readonly pageSize: WritableSignal<number> = this._list.pageSize;
  readonly total: Signal<number> = this._list.total;
  readonly totalPages: Signal<number> = this._list.totalPages;

  readonly rutinasRes = {
    value: this._list.items,
    isLoading: this.routinesQuery.isLoading,
    error: this.routinesQuery.error,
    reload: () => {
      // No-op: la suscripción de Convex se actualiza sola.
    },
  };

  readonly rutinas = this._list.items;
  readonly isLoading = computed(() => this.routinesQuery.isLoading());

  setBusqueda(v: string) {
    this._list.setBusqueda(v);
  }

  setFiltroVisibilidad(v: FiltroVisibilidad) {
    this.filtroVisibilidad.set(v);
    this._list.resetPage();
  }

  goToPage(p: number) {
    this._list.goToPage(p);
  }

  reload() {
    // No-op
  }

  // ========= CRUD Methods =========

  async getRutinaById(id: string): Promise<GetRutinaResult> {
    try {
      const raw = await this.convex.query(api.routines.queries.getById, {
        routineId: id as Id<'routines'>,
      });
      if (!raw) return { status: 'error' };
      return { status: 'ok', rutina: this.mapConvexToRutinaCompleta(raw) };
    } catch (error) {
      const code = (error as { data?: { code?: string } } | null)?.data?.code;
      if (code === 'NO_ACCESO') {
        return { status: 'no-acceso' };
      }
      this.logger.error('Error al obtener rutina:', error);
      return { status: 'error' };
    }
  }

  async createRutina(
    payload: CreateRutinaPayload,
  ): Promise<GuardarRutinaResult> {
    try {
      const ejercicios = payload.ejercicios.map((item, idx) => ({
        exerciseId: item.ejercicio as Id<'exercises'>,
        sort: item.sort ?? idx + 1,
        tipo: item.tipo,
        series: item.series,
        repeticiones: item.repeticiones,
        duracionSeg: item.duracionSeg,
        descansoSeg: item.descansoSeg,
        diasSemana: item.diasSemana,
        instruccionesPaciente: item.instruccionesPaciente,
        notasFisio: item.notasFisio,
      }));

      const visibilidad = payload.visibilidad as 'privado' | 'clinica';
      // Aislamiento por clínica (Bloque E): si la rutina es "de clínica",
      // enviamos `clinicId` de la clínica activa; el backend valida que
      // esa clínica tenga suscripción activa antes de aceptar la creación.
      const clinicId =
        visibilidad === 'clinica'
          ? this.clinicaActiva.selectedClinicaId()
          : null;

      if (visibilidad === 'clinica' && !clinicId) {
        this.logger.error(
          'Error al crear rutina: visibilidad "clinica" sin clínica activa seleccionada',
        );
        return {
          status: 'fallo',
          error: errorRutinaLocal(
            'Falta la clínica de destino',
            'Para compartir una rutina con la clínica necesitas tener una clínica activa seleccionada. Elige una y vuelve a guardar.',
          ),
        };
      }

      const id = await this.convex.mutation(api.routines.mutations.create, {
        nombre: payload.nombre,
        descripcion: payload.descripcion,
        visibilidad,
        clinicId: (clinicId ?? undefined) as never,
        ejercicios,
      });

      return { status: 'ok', id: id as string };
    } catch (error) {
      this.logger.error('Error al crear rutina:', error);
      return { status: 'fallo', error: describirErrorRutina(error) };
    }
  }

  async updateRutina(
    id: string,
    payload: Partial<{
      nombre: string;
      descripcion: string;
      visibilidad: VisibilidadRutina;
    }>,
  ): Promise<GuardarRutinaResult> {
    try {
      await this.convex.mutation(api.routines.mutations.update, {
        routineId: id as Id<'routines'>,
        nombre: payload.nombre,
        descripcion: payload.descripcion,
        visibilidad: payload.visibilidad as 'privado' | 'clinica' | undefined,
        clinicId: this.clinicIdParaVisibilidad(payload.visibilidad) as never,
      });
      return { status: 'ok', id };
    } catch (error) {
      this.logger.error('Error al actualizar rutina:', error);
      return { status: 'fallo', error: describirErrorRutina(error) };
    }
  }

  /**
   * Al hacer una rutina visible para la clínica, la clínica destino es la
   * activa (mismo criterio que `createRutina`). Si se omite, el backend
   * conserva la clínica actual de la rutina o exige una (CLINIC_ID_REQUIRED).
   */
  private clinicIdParaVisibilidad(
    visibilidad: VisibilidadRutina | undefined,
  ): string | undefined {
    if (visibilidad !== 'clinica') return undefined;
    return this.clinicaActiva.selectedClinicaId() ?? undefined;
  }

  /**
   * Reemplaza nombre, descripción y ejercicios de una rutina existente.
   *
   * `clinicIdActual` es la clínica que la rutina YA tiene. Solo se manda
   * `clinicId` al backend cuando la rutina pasa de privada a compartida: si se
   * mandase siempre la clínica activa, abrir por URL una rutina de otra
   * clínica y guardarla la movería de clínica sin avisar. Omitido, el backend
   * conserva la clínica actual de la rutina.
   */
  async updateRutinaCompleta(
    id: string,
    payload: Omit<CreateRutinaPayload, 'autor'>,
    clinicIdActual?: string,
  ): Promise<GuardarRutinaResult> {
    try {
      const ejercicios = payload.ejercicios.map((item, idx) => ({
        exerciseId: item.ejercicio as Id<'exercises'>,
        sort: item.sort ?? idx + 1,
        tipo: item.tipo,
        series: item.series,
        repeticiones: item.repeticiones,
        duracionSeg: item.duracionSeg,
        descansoSeg: item.descansoSeg,
        diasSemana: item.diasSemana,
        instruccionesPaciente: item.instruccionesPaciente,
        notasFisio: item.notasFisio,
      }));

      const clinicId =
        payload.visibilidad === 'clinica' && !clinicIdActual
          ? this.clinicIdParaVisibilidad(payload.visibilidad)
          : undefined;

      await this.convex.mutation(api.routines.mutations.update, {
        routineId: id as Id<'routines'>,
        nombre: payload.nombre,
        descripcion: payload.descripcion,
        visibilidad: payload.visibilidad as 'privado' | 'clinica',
        clinicId: clinicId as never,
        ejercicios,
      });
      return { status: 'ok', id };
    } catch (error) {
      this.logger.error('Error al actualizar rutina completa:', error);
      return { status: 'fallo', error: describirErrorRutina(error) };
    }
  }

  async deleteRutina(id: string): Promise<GuardarRutinaResult> {
    try {
      await this.convex.mutation(api.routines.mutations.remove, {
        routineId: id as Id<'routines'>,
      });
      return { status: 'ok', id };
    } catch (error) {
      this.logger.error('Error al eliminar rutina:', error);
      return { status: 'fallo', error: describirErrorRutina(error) };
    }
  }

  async duplicarRutina(
    id: string,
    nuevoNombre: string,
  ): Promise<GuardarRutinaResult> {
    try {
      const newId = await this.convex.mutation(
        api.routines.mutations.duplicate,
        {
          routineId: id as Id<'routines'>,
          nuevoNombre,
        },
      );
      return { status: 'ok', id: newId as string };
    } catch (error) {
      this.logger.error('Error al duplicar rutina:', error);
      return { status: 'fallo', error: describirErrorRutina(error) };
    }
  }

  private mapConvexToRutinaCompleta(raw: RutinaConvex): RutinaCompleta {
    const autor = raw.autor;

    return {
      ...mapConvexBase(raw),
      nombre: raw.nombre,
      descripcion: raw.descripcion,
      visibilidad: raw.visibilidad,
      clinicId: raw.clinicId,
      autor: autor
        ? {
            id: mapId(autor),
            first_name: autor.firstName ?? '',
            last_name: autor.lastName ?? '',
            email: autor.email ?? '',
            email_verified: false,
            avatar: autor.avatar ?? null,
            detalle: null,
            clinicas: [],
            esFisio: true,
            esPaciente: false,
          }
        : ({} as Usuario),
      ejercicios: (raw.ejercicios || []).map((re) =>
        this.mapConvexToEjercicioRutina(re, raw._id),
      ),
    };
  }

  private mapConvexToEjercicioRutina(
    re: RutinaConvex['ejercicios'][number],
    rutinaId: string,
  ): EjercicioRutina {
    const ej = re.ejercicio;
    return {
      id: mapId(re),
      sort: re.sort ?? 0,
      rutinaId,
      ejercicio: ej
        ? ({
            id: mapId(ej),
            nombre: ej.nombreEjercicio ?? '',
            descripcion: ej.descripcion ?? '',
            portada: ej.portada ?? '',
            video: ej.video ?? '',
            tipo: ej.tipo,
            seriesDefecto: ej.seriesDefecto,
            repeticionesDefecto: ej.repeticionesDefecto,
            duracionDefectoSeg: ej.duracionDefectoSeg,
            categoria: ej.categorias ?? [],
          } as Ejercicio)
        : ({} as Ejercicio),
      tipo: re.tipo ?? re.ejercicio?.tipo,
      series: re.series,
      repeticiones: re.repeticiones,
      duracionSeg: re.duracionSeg,
      descansoSeg: re.descansoSeg,
      diasSemana: re.diasSemana,
      instruccionesPaciente: re.instruccionesPaciente,
      notasFisio: re.notasFisio,
    };
  }

  getAssetUrl(id?: string, width = 200, height = 200) {
    return id
      ? assetUrl(id, { width, height, fit: 'cover', format: 'webp' })
      : '';
  }
}
