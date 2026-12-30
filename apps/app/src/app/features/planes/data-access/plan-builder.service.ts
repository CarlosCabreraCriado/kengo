//
// planes/builder/plan-builder.service.ts
import {
  Injectable,
  signal,
  computed,
  inject,
  Injector,
  effect,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { SessionService } from '../../../core/auth/services/session.service';
import { ClinicaActivaService } from '../../../core/auth/services/clinica-activa.service';
import { SessionResettable } from '../../../core/auth/session-resettable';
import { AsignacionesService } from '../../pacientes/data-access/asignaciones.service';
import {
  RutinasService,
  type GuardarRutinaResult,
} from '../../rutinas/data-access/rutinas.service';
import { errorRutinaLocal } from '../../rutinas/data-access/rutina-error';
import { PlanesService } from './planes.service';
import { ConvexService } from '../../../core/convex/convex.service';
import { LoggerService } from '../../../core/services/logger.service';
import { api } from '../../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../../convex/_generated/dataModel';
import { getDeviceTz, getTodayYmd } from '../../../shared/utils/date-tz.util';
import {
  DiaSemana,
  Usuario,
  ID,
  Ejercicio,
  EjercicioPlan,
  PlanCompleto,
  CreateRutinaPayload,
} from '../../../../types/global';
import { DESCANSO_DEFECTO_SEG } from '@kengo/shared-models';
import {
  AddEjercicioBehavior,
  AddEjercicioOptions,
  BuilderItemsState,
} from './internal/builder-items-state';
import {
  BuilderPersistence,
  PersistedEnvelope,
} from './internal/builder-persistence';
import { CarritoPointers } from './internal/carrito-pointers';

interface PersistedStateV1 extends PersistedEnvelope {
  v: 1;
  paciente: Usuario | null;
  fisioId: string;
  /** Clínica activa al guardar. Va también en la clave: el borrador no cruza clínicas. */
  clinicId?: string | null;
  titulo: string;
  descripcion: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  items: EjercicioPlan[];
  drawerOpen: boolean;
}

const PLAN_STORAGE_PREFIX = 'kengo:plan_builder:v1:';
const SCHEMA_VERSION = 1;
const DEFAULT_TTL_DAYS = 1;

/**
 * Contexto que identifica un borrador en localStorage. La clínica forma parte
 * de la clave para que el carrito de un paciente quede "aparcado" en su
 * clínica al cambiar de clínica activa y nunca se restaure en otra.
 */
interface PlanDraftKey {
  fisioId: string;
  clinicId: string | null;
  pacienteId: string;
}

/** Resultado de `PlanBuilderService.loadFromPlan`. */
export interface LoadFromPlanResult {
  /** Ejercicios que han entrado en el carrito. */
  cargados: number;
  /** Ejercicios del plan origen que ya no existen en el catálogo. */
  omitidos: number;
}

@Injectable({ providedIn: 'root' })
export class PlanBuilderService implements SessionResettable {
  private convex = inject(ConvexService);
  private sessionService = inject(SessionService);
  private clinicaActiva = inject(ClinicaActivaService);
  private asignacionesService = inject(AsignacionesService);
  private rutinasService = inject(RutinasService);
  private planesService = inject(PlanesService);
  private router = inject(Router);
  private injector = inject(Injector);
  private logger = inject(LoggerService);

  private readonly itemsState = new BuilderItemsState();

  private readonly planPersistence = new BuilderPersistence<
    PersistedStateV1,
    PlanDraftKey
  >({
    schemaVersion: SCHEMA_VERSION,
    ttlDays: DEFAULT_TTL_DAYS,
    makeKey: ({ fisioId, clinicId, pacienteId }) =>
      `${PLAN_STORAGE_PREFIX}f=${fisioId}:c=${clinicId ?? '-'}:p=${pacienteId}`,
  });

  // --- Modo edicion ---
  readonly planId = signal<string | null>(null);
  readonly isEditMode = computed(() => this.planId() !== null);

  /** Devuelve true si el plan ya está cargado en memoria para este planId */
  isAlreadyLoadedForEdit(planId: string): boolean {
    return this.planId() === planId && this.items().length > 0;
  }

  // --- Versionado ---
  readonly hasActivity = signal<boolean>(false);
  readonly currentVersion = signal<number>(1);

  readonly paciente = signal<Usuario | null>(null);

  readonly fisioId = computed(() => {
    if (!this.sessionService.enModoFisio()) return null;
    return this.sessionService.usuario()?.id || null;
  });

  readonly items = this.itemsState.items;
  readonly idsEnCarrito = this.itemsState.idsEnCarrito;
  readonly titulo = signal<string>('');
  readonly descripcion = signal<string>('');
  readonly fechaInicio = signal<string | null>(null);
  readonly fechaFin = signal<string | null>(null);

  readonly totalItems = computed(() => this.items().length);
  readonly isReadyToConfigure = computed(() => this.items().length > 0);
  readonly canSubmit = computed(
    () => !!this.paciente() && !!this.fisioId() && this.items().length > 0,
  );

  // --- Dirty tracking (edit mode) ---
  private readonly originalSnapshot = signal<string | null>(null);

  readonly isDirty = computed(() => {
    const snap = this.originalSnapshot();
    if (snap === null) return false; // no snapshot = no edit mode or not loaded yet
    return snap !== this.captureSnapshot();
  });

  readonly drawerOpen = this.itemsState.drawerOpen;
  private saveTimer: ReturnType<typeof setTimeout> | undefined; // debounce: simple setTimeout
  private lastUserIdSeen: string | null = null;
  /** `undefined` = el effect aún no ha corrido (primer valor, no es un cambio). */
  private lastClinicIdSeen: string | null | undefined = undefined;

  constructor() {
    // Auto-guardar con debounce cuando cambie algo relevante
    effect(
      () => {
        const p = this.paciente();
        const f = this.fisioId();
        // Tracking de signals que disparan el save
        this.titulo();
        this.descripcion();
        this.fechaInicio();
        this.fechaFin();
        this.items();

        if (!p || !f) return;
        this.scheduleSave(350);
      },
      { injector: this.injector },
    );

    // Defensa en profundidad: si el usuario autenticado cambia a otro
    // distinto (sin haber pasado por logout explícito), descartar el
    // estado del usuario anterior. Cubre rehidrataciones de sesión o
    // logins consecutivos sin pasar por SessionService.limpiar().
    effect(
      () => {
        const currentUserId = this.sessionService.usuario()?.id ?? null;
        const previousId = this.lastUserIdSeen;
        this.lastUserIdSeen = currentUserId;
        if (previousId && currentUserId && previousId !== currentUserId) {
          this.resetSessionState();
        }
      },
      { injector: this.injector },
    );

    // Aislamiento multiclínica: el carrito pertenece a la clínica activa.
    // Al cambiarla se aparca el borrador bajo la clínica anterior y se
    // vacía el carrito en memoria, para que un paciente de otra clínica no
    // siga visible ni acabe en un plan de la clínica equivocada.
    effect(
      () => {
        const clinicId = this.clinicaActiva.selectedClinicaId();
        const previous = this.lastClinicIdSeen;
        this.lastClinicIdSeen = clinicId;
        if (previous === undefined || previous === clinicId) return;
        untracked(() => this.onClinicaActivaChanged(previous));
      },
      { injector: this.injector },
    );
  }

  private onClinicaActivaChanged(previousClinicId: string | null): void {
    // Flush síncrono del autosave pendiente con el contexto ANTERIOR. Se usa
    // el id del usuario y no `fisioId()`: el cambio de clínica puede pasar
    // el modo a paciente en el mismo tick y dejar `fisioId()` a null.
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
      const userId = this.sessionService.usuario()?.id;
      if (userId) {
        this.saveToStorage({ fisioId: userId, clinicId: previousClinicId });
      }
    }
    // Sin puntero, una recarga no reabre la pestaña con el paciente de la
    // otra clínica (además la clave del borrador ya no coincidiría).
    CarritoPointers.set({ pacienteId: null });
    // Solo memoria: el borrador queda aparcado bajo la clínica anterior.
    this.resetAll();
  }

  /** Clave del borrador de `pacienteId`; por defecto, contexto actual. */
  private draftKey(
    pacienteId: string,
    ctx?: { fisioId?: string | null; clinicId?: string | null },
  ): PlanDraftKey | null {
    const fisioId = ctx?.fisioId !== undefined ? ctx.fisioId : this.fisioId();
    if (!fisioId) return null;
    const clinicId =
      ctx?.clinicId !== undefined
        ? ctx.clinicId
        : this.clinicaActiva.selectedClinicaId();
    return { fisioId, clinicId, pacienteId };
  }

  private scheduleSave(ms: number) {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveToStorage(), ms);
  }

  private makePersisted(key: PlanDraftKey): PersistedStateV1 | null {
    const p = this.paciente();
    if (!p) return null;

    const envelope = this.planPersistence.buildEnvelope();
    return {
      v: SCHEMA_VERSION,
      updatedAt: envelope.updatedAt,
      expiresAt: envelope.expiresAt,
      paciente: p,
      fisioId: key.fisioId,
      clinicId: key.clinicId,
      titulo: this.titulo(),
      descripcion: this.descripcion(),
      fechaInicio: this.fechaInicio(),
      fechaFin: this.fechaFin(),
      drawerOpen: this.drawerOpen(),
      items: this.items(),
    };
  }

  private saveToStorage(ctx?: { fisioId: string; clinicId: string | null }) {
    const p = this.paciente();
    if (!p) return;
    const key = this.draftKey(p.id, ctx);
    if (!key) return;

    // Si el carrito quedó vacío, purgar el borrador en lugar de persistir
    // un snapshot vacío. Sin esto, un ejercicio eliminado "reaparece" en
    // el próximo restore porque el último estado no-vacío sigue en storage.
    if (this.items().length === 0) {
      this.planPersistence.clear(key);
      return;
    }

    const snap = this.makePersisted(key);
    if (!snap) return;
    this.planPersistence.save(snap, key);
  }

  async tryRestoreFor(pacienteId: string, fisioId?: string) {
    const f = fisioId || this.fisioId();
    if (!f) return;

    // Rechaza restauraciones cuyo fisioId no coincida con el usuario
    // autenticado actual: bloquea fugas de datos entre sesiones distintas
    // en el mismo navegador (logout incompleto, storage manipulado, etc.).
    const currentUserId = this.sessionService.usuario()?.id;
    if (!currentUserId || currentUserId !== f) return;

    // La clave incluye la clínica activa: un borrador aparcado en otra
    // clínica no se encuentra aquí.
    const key = this.draftKey(pacienteId, { fisioId: f });
    if (!key) return;
    const persisted = this.planPersistence.read(key);
    if (!persisted) return;

    // rehidrata cabecera
    this.paciente.set(persisted.paciente);
    this.titulo.set(persisted.titulo);
    this.descripcion.set(persisted.descripcion);
    this.fechaInicio.set(persisted.fechaInicio);
    this.fechaFin.set(persisted.fechaFin);
    this.itemsState.closeDrawer();

    // rehidrata ejercicios: fetch por ids y fusiona con la dosificación guardada
    const items: EjercicioPlan[] = persisted.items
      .filter((x): x is EjercicioPlan => !!x)
      .sort((a, b) => a.sort - b.sort);

    this.itemsState.setItems(items);
  }

  /** Borra el borrador de `pacienteId` en el contexto actual (fisio + clínica activa). */
  private removeFromStorage(pacienteId: string) {
    const key = this.draftKey(pacienteId);
    if (key) this.planPersistence.clear(key);
  }

  openDrawer() {
    this.itemsState.openDrawer();
  }
  closeDrawer() {
    this.itemsState.closeDrawer();
  }
  toggleDrawer() {
    this.itemsState.toggleDrawer();
  }

  async ensurePacienteLoaded(id: string) {
    if (this.paciente()?.id === id) return;
    const p = await this.getPacienteById(id);
    this.paciente.set(p);
  }

  async getPacienteById(id: string): Promise<Usuario | null> {
    const data = await this.convex.query(api.users.queries.getById, {
      userId: id as Id<'users'>,
    });
    if (!data) return null;
    return this.sessionService.transformarUsuarioConvex(data);
  }

  prepareForPaciente(p: Usuario | null) {
    if (!p) {
      this.clear();
      this.paciente.set(null);
    } else {
      this.paciente.set(p);
      this.tryRestoreFor(p.id);
      CarritoPointers.set({ pacienteId: p.id });
    }
  }

  navigateAndOpenDrawer() {
    if (!this.paciente()) {
      this.router.navigate(['/mis-pacientes']);
      this.closeDrawer();
    } else {
      this.router.navigate(['/ejercicios']);
      this.openDrawer();
    }
  }

  /** Añade al carrito; devuelve `false` si el ejercicio ya estaba. */
  addEjercicio(
    e: Ejercicio,
    options?: AddEjercicioOptions,
    behavior?: AddEjercicioBehavior,
  ): boolean {
    return this.itemsState.add(e, options, behavior);
  }

  removeEjercicio(ejercicioId: string) {
    this.itemsState.remove(ejercicioId);
  }

  clear() {
    // Cancelar cualquier escritura pendiente: si no, un timer programado
    // antes del clear podría volver a persistir estado obsoleto.
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }

    // Limpiar Storage:
    const f = this.fisioId(),
      p = this.paciente();
    if (f && p) this.removeFromStorage(p.id);

    this.itemsState.clear();
    this.titulo.set('');
    this.descripcion.set('');
    this.fechaInicio.set(null);
    this.fechaFin.set(null);
  }

  reorder(fromIndex: number, toIndex: number) {
    this.itemsState.reorder(fromIndex, toIndex);
  }

  updateItem(idx: number, patch: Partial<EjercicioPlan>) {
    this.itemsState.updateItem(idx, patch);
  }

  async submitPlan(): Promise<string | null> {
    if (!this.canSubmit()) throw new Error('Faltan datos');
    const planId = await this.createPlanDeep({
      paciente: this.paciente()!.id,
      fisio: this.fisioId()!,
      titulo: this.titulo() || 'Plan sin título',
      descripcion: this.descripcion() || '',
      fechaInicio: this.fechaInicio(),
      fechaFin: this.fechaFin(),
      items: this.items().map((i, index) => ({
        ejercicio: i.ejercicio.id,
        sort: index + 1,
        tipo: i.tipo,
        series: i.series,
        repeticiones: i.repeticiones,
        duracionSeg: i.duracionSeg,
        descansoSeg: i.descansoSeg,
        diasSemana: i.diasSemana,
        instruccionesPaciente: i.instruccionesPaciente,
        notasFisio: i.notasFisio,
      })),
    });

    // Auto-asignar fisio responsable si el paciente no tiene uno, contra la
    // clínica activa (única fuente de contexto multiclinica).
    const f = this.fisioId();
    const p = this.paciente();
    if (planId && f && p) {
      const clinicaId = this.clinicaActiva.selectedClinicaId();
      if (clinicaId) {
        this.asignacionesService.autoAsignar(p.id, f, String(clinicaId));
      }
    }

    // limpiar storage del plan creado
    if (f && p) this.removeFromStorage(p.id);

    return planId;
  }

  async createPlanDeep(payload: {
    paciente: ID;
    fisio: string;
    titulo: string;
    descripcion?: string;
    fechaInicio?: string | null;
    fechaFin?: string | null;
    items: {
      ejercicio: string;
      sort: number;
      tipo?: 'repeticiones' | 'duracion';
      series?: number;
      repeticiones?: number;
      duracionSeg?: number;
      descansoSeg?: number;
      diasSemana?: DiaSemana[];
      instruccionesPaciente?: string;
      notasFisio?: string;
      media_personalizada?: string | null;
    }[];
  }): Promise<string | null> {
    try {
      const pacienteConvexId = this.resolvePatientConvexId(
        payload.paciente as string,
      );
      if (!pacienteConvexId) {
        this.logger.error('No se pudo resolver el Convex ID del paciente');
        return null;
      }

      const clinicaActivaId = this.clinicaActiva.selectedClinicaId();
      if (!clinicaActivaId) {
        throw new Error(
          'No hay clínica activa. Selecciona una clínica antes de crear el plan.',
        );
      }
      const planId = await this.convex.mutation(api.plans.mutations.create, {
        titulo: payload.titulo,
        descripcion: payload.descripcion ?? '',
        pacienteId: pacienteConvexId as Id<'users'>,
        clinicId: clinicaActivaId as Id<'clinics'>,
        fechaInicio: payload.fechaInicio ?? undefined,
        fechaFin: payload.fechaFin ?? undefined,
        ejercicios: payload.items.map((item) => ({
          exerciseId: item.ejercicio as Id<'exercises'>,
          sort: item.sort,
          tipo: item.tipo,
          series: item.series,
          repeticiones: item.repeticiones,
          duracionSeg: item.duracionSeg,
          descansoSeg: item.descansoSeg,
          diasSemana: item.diasSemana,
          instruccionesPaciente: item.instruccionesPaciente,
          notasFisio: item.notasFisio,
        })),
      });

      return planId as string;
    } catch (error) {
      // Se loguea aquí y se relanza: quien llama necesita el error para poder
      // distinguir un fallo genérico de uno que otra capa ya ha atendido (el
      // gate de suscripción abre su propio diálogo). Devolver `null` borraba
      // el motivo y forzaba un toast genérico encima de ese diálogo.
      this.logger.error('Error al crear plan:', error);
      throw error;
    }
  }

  // ============================================
  // DIRTY TRACKING
  // ============================================

  private captureSnapshot(): string {
    return JSON.stringify({
      titulo: this.titulo(),
      descripcion: this.descripcion(),
      fechaInicio: this.fechaInicio(),
      fechaFin: this.fechaFin(),
      items: this.items().map((i) => ({
        ejercicio: i.ejercicio.id,
        tipo: i.tipo,
        series: i.series,
        repeticiones: i.repeticiones,
        duracionSeg: i.duracionSeg,
        descansoSeg: i.descansoSeg,
        diasSemana: i.diasSemana,
        instruccionesPaciente: i.instruccionesPaciente,
        notasFisio: i.notasFisio,
        sort: i.sort,
      })),
    });
  }

  markAsSaved() {
    this.originalSnapshot.set(this.captureSnapshot());
  }

  // ============================================
  // MODO EDICION
  // ============================================

  setPlanId(id: string | null) {
    this.planId.set(id);
  }

  /**
   * Cargar un plan existente para editar
   */
  async loadPlanForEdit(planId: string): Promise<boolean> {
    try {
      const plan = await this.planesService.getPlanById(planId);
      if (!plan) return false;

      // Un plan 'modificado' es una versión histórica inmutable: no debe
      // abrirse en el builder. El guard de ruta y el redirect del detalle
      // ya cubren la entrada habitual; este check es defensa en profundidad.
      if (plan.estado === 'modificado') return false;

      // Cargar paciente
      if (plan.paciente && typeof plan.paciente === 'object') {
        this.paciente.set(plan.paciente as Usuario);
      }

      // Cargar metadatos
      this.planId.set(planId);
      this.titulo.set(plan.titulo || '');
      this.descripcion.set(plan.descripcion || '');
      this.fechaInicio.set(
        plan.fechaInicio ? plan.fechaInicio.split('T')[0] : null,
      );
      this.fechaFin.set(plan.fechaFin ? plan.fechaFin.split('T')[0] : null);

      // Cargar ejercicios
      this.itemsState.setItems(
        (plan.items || []).sort((a, b) => a.sort - b.sort),
      );

      // Versionado: guardar versión y comprobar actividad
      this.currentVersion.set(plan.version ?? 1);
      await this.checkPlanHasActivity(planId);

      // Capture snapshot for dirty tracking
      this.originalSnapshot.set(this.captureSnapshot());

      return true;
    } catch (error) {
      this.logger.error('Error al cargar plan para editar:', error);
      return false;
    }
  }

  /**
   * Guarda la edición de un plan. El servidor decide si se guarda en el mismo
   * plan o crea una versión nueva (cuando la edición cambiaría días ya
   * contados o los ejercicios de un plan con historial): devuelve el id del
   * plan vigente, que difiere del editado si se versionó.
   */
  async updatePlan(): Promise<string | null> {
    const id = this.planId();
    if (!id || !this.canSubmit())
      throw new Error('Faltan datos para actualizar');

    try {
      const planIdVigente = await this.convex.mutation(
        api.plans.mutations.update,
        {
          planId: id as Id<'plans'>,
          titulo: this.titulo() || 'Plan sin título',
          descripcion: this.descripcion() || '',
          fechaInicio: this.fechaInicio() ?? undefined,
          fechaFin: this.fechaFin() ?? undefined,
          ejercicios: this.items().map((item, i) => ({
            exerciseId: this.resolveExerciseIdFromItem(item),
            sort: i + 1,
            tipo: item.tipo,
            series: item.series,
            repeticiones: item.repeticiones,
            duracionSeg: item.duracionSeg,
            descansoSeg: item.descansoSeg,
            diasSemana: item.diasSemana,
            instruccionesPaciente: item.instruccionesPaciente,
            notasFisio: item.notasFisio,
          })),
        },
      );

      // Limpiar storage
      const f = this.fisioId(),
        p = this.paciente();
      if (f && p) this.removeFromStorage(p.id);

      // Un backend anterior a la decisión en servidor devolvía siempre el
      // mismo id (o nada): se cae al editado.
      return (planIdVigente as string | null | undefined) ?? id;
    } catch (error) {
      // Relanza: ver el motivo en `createPlanDeep`.
      this.logger.error('Error al actualizar plan:', error);
      throw error;
    }
  }

  // ============================================
  // VERSIONADO DE PLANES
  // ============================================

  /**
   * Comprobar si un plan tiene registros de actividad del paciente
   */
  async checkPlanHasActivity(planId: string): Promise<boolean> {
    try {
      const hasData = await this.convex.query(
        api.plans.queries.checkPlanHasActivity,
        { planId: planId as Id<'plans'> },
      );

      this.hasActivity.set(hasData);
      return hasData;
    } catch (error) {
      this.logger.error('Error al verificar actividad del plan:', error);
      this.hasActivity.set(false);
      return false;
    }
  }

  /**
   * Crear nueva versión del plan: archiva el anterior y crea uno nuevo
   */
  async versionPlan(): Promise<string | null> {
    const oldPlanId = this.planId();
    if (!oldPlanId || !this.canSubmit()) {
      throw new Error('Faltan datos para versionar');
    }

    try {
      // La nueva versión rige desde HOY: solo se envía `fechaInicio` si el
      // fisio eligió explícitamente una fecha futura. Enviar la fechaInicio
      // heredada del plan viejo (comportamiento anterior) backdateaba la
      // versión nueva y reescribía la historia de días pasados; el backend
      // además clampa cualquier fecha pasada a hoy (`computeVersionDates`).
      const hoy = getTodayYmd(getDeviceTz());
      const fechaInicioForm = this.fechaInicio();
      const fechaInicioExplicita =
        fechaInicioForm && fechaInicioForm > hoy ? fechaInicioForm : undefined;

      const newPlanId = await this.convex.mutation(
        api.plans.mutations.version,
        {
          oldPlanId: oldPlanId as Id<'plans'>,
          titulo: this.titulo() || 'Plan sin título',
          descripcion: this.descripcion() || '',
          fechaInicio: fechaInicioExplicita,
          fechaFin: this.fechaFin() ?? undefined,
          ejercicios: this.items().map((item, index) => ({
            exerciseId: this.resolveExerciseIdFromItem(item),
            sort: index + 1,
            tipo: item.tipo,
            series: item.series,
            repeticiones: item.repeticiones,
            duracionSeg: item.duracionSeg,
            descansoSeg: item.descansoSeg,
            diasSemana: item.diasSemana,
            instruccionesPaciente: item.instruccionesPaciente,
            notasFisio: item.notasFisio,
          })),
        },
      );

      // Limpiar storage
      const f = this.fisioId(),
        p = this.paciente();
      if (f && p) this.removeFromStorage(p.id);

      return newPlanId as string;
    } catch (error) {
      // Relanza: ver el motivo en `createPlanDeep`.
      this.logger.error('Error al versionar plan:', error);
      throw error;
    }
  }

  // ============================================
  // RUTINAS (Plantillas)
  // ============================================

  /**
   * Cargar ejercicios desde una rutina
   */
  async loadFromRutina(rutinaId: string): Promise<boolean> {
    try {
      const res = await this.rutinasService.getRutinaById(rutinaId);
      if (res.status !== 'ok') return false;
      const rutina = res.rutina;

      // Convertir ejercicios de rutina a ejercicios de plan
      const items: EjercicioPlan[] = rutina.ejercicios.map((e, idx) => ({
        sort: idx + 1,
        ejercicio: e.ejercicio,
        tipo: e.tipo ?? e.ejercicio.tipo,
        series: e.series ?? 3,
        repeticiones: e.repeticiones ?? 12,
        duracionSeg: e.duracionSeg,
        descansoSeg: e.descansoSeg ?? DESCANSO_DEFECTO_SEG,
        diasSemana: e.diasSemana ?? ['L', 'X', 'V'],
        instruccionesPaciente: e.instruccionesPaciente,
        notasFisio: e.notasFisio,
      }));

      this.itemsState.setItems(items);

      // Opcional: usar nombre de rutina como base para titulo
      if (!this.titulo()) {
        this.titulo.set(rutina.nombre);
      }

      return true;
    } catch (error) {
      this.logger.error('Error al cargar rutina:', error);
      return false;
    }
  }

  // ============================================
  // COPIAR PLAN
  // ============================================

  /**
   * Carga los ejercicios de un plan existente en el carrito como base de un
   * plan NUEVO para `paciente` (el mismo del plan u otro).
   *
   * No es un duplicado en servidor: descarta los ids y las fechas del plan
   * origen, sale del modo edición y reemplaza el carrito (misma semántica que
   * `loadFromRutina`). Título y descripción se dejan vacíos para que el builder
   * los autogenere. Si tras filtrar no queda ningún ejercicio válido no toca
   * el estado. Quien llama decide si abre el drawer o navega.
   */
  loadFromPlan(plan: PlanCompleto, paciente: Usuario): LoadFromPlanResult {
    const origen = [...(plan.items ?? [])].sort((a, b) => a.sort - b.sort);
    const vistos = new Set<string>();
    const items: EjercicioPlan[] = [];
    let omitidos = 0;

    for (const item of origen) {
      const ejercicio = item.ejercicio;
      // `mapConvexToEjercicioPlan` deja un "fantasma" sin nombre cuando el
      // ejercicio fue borrado del catálogo: no puede volver a asignarse.
      if (!ejercicio?.id || !ejercicio.nombre?.trim()) {
        omitidos++;
        continue;
      }
      // Misma deduplicación que `BuilderItemsState.add`.
      if (vistos.has(ejercicio.id)) continue;
      vistos.add(ejercicio.id);

      const tipo = item.tipo ?? ejercicio.tipo ?? 'repeticiones';
      const esDuracion = tipo === 'duracion';
      // Objeto nuevo, sin spread: así no se cuelan `id`, `planId`,
      // `planItemId` ni `dateCreated` del plan origen.
      items.push({
        sort: items.length + 1,
        ejercicio,
        tipo,
        series: item.series ?? 3,
        repeticiones: esDuracion ? undefined : (item.repeticiones ?? 12),
        duracionSeg: esDuracion
          ? (item.duracionSeg ?? ejercicio.duracionDefectoSeg ?? 30)
          : undefined,
        descansoSeg: item.descansoSeg ?? DESCANSO_DEFECTO_SEG,
        diasSemana: item.diasSemana?.length
          ? [...item.diasSemana]
          : ['L', 'X', 'V'],
        instruccionesPaciente: item.instruccionesPaciente,
        notasFisio: item.notasFisio,
      });
    }

    if (items.length === 0) return { cargados: 0, omitidos };

    // Cancelar cualquier escritura pendiente del estado anterior.
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }

    // Salir del modo edición: la copia es un plan nuevo, no una versión.
    this.planId.set(null);
    this.originalSnapshot.set(null);
    this.hasActivity.set(false);
    this.currentVersion.set(1);

    // `CarritoPointers.read()` exige ambas claves; sin `fisioId` la pestaña
    // del carrito no se restauraría tras recargar.
    this.paciente.set(paciente);
    const fisioId = this.fisioId();
    CarritoPointers.set({
      pacienteId: paciente.id,
      ...(fisioId ? { fisioId } : {}),
    });

    this.itemsState.setItems(items);
    this.titulo.set('');
    this.descripcion.set('');
    this.fechaInicio.set(null);
    this.fechaFin.set(null);

    return { cargados: items.length, omitidos };
  }

  /**
   * Ejercicios que perdería el fisio si se reemplaza el carrito de
   * `pacienteId`: los que hay en memoria si es el paciente activo, o los del
   * borrador persistido en localStorage si es otro.
   */
  countItemsFor(pacienteId: string): number {
    if (this.paciente()?.id === pacienteId) return this.items().length;
    const key = this.draftKey(pacienteId);
    if (!key) return 0;
    return this.planPersistence.read(key)?.items.length ?? 0;
  }

  /**
   * Guardar la configuracion actual como rutina.
   *
   * Devuelve el mismo `GuardarRutinaResult` que `RutinaBuilderService.save`
   * para que quien llame pueda tratar ambos caminos igual y conserve el motivo
   * del fallo. Antes degradaba a `string | null` y se perdía.
   */
  async saveAsRutina(
    nombre: string,
    descripcion: string,
    visibilidad: 'privado' | 'clinica',
  ): Promise<GuardarRutinaResult> {
    const fisio = this.fisioId();
    if (!fisio || this.items().length === 0) {
      return {
        status: 'fallo',
        error: errorRutinaLocal(
          'No hay nada que guardar',
          'Añade al menos un ejercicio al plan antes de guardarlo como rutina.',
        ),
      };
    }

    const payload: CreateRutinaPayload = {
      nombre,
      descripcion,
      autor: fisio,
      visibilidad,
      ejercicios: this.items().map((item, idx) => ({
        ejercicio: item.ejercicio.id,
        sort: idx + 1,
        tipo: item.tipo,
        series: item.series,
        repeticiones: item.repeticiones,
        duracionSeg: item.duracionSeg,
        descansoSeg: item.descansoSeg,
        diasSemana: item.diasSemana,
        instruccionesPaciente: item.instruccionesPaciente,
        notasFisio: item.notasFisio,
      })),
    };

    return this.rutinasService.createRutina(payload);
  }

  /**
   * Reset completo del estado (para nuevo plan)
   */
  resetForNewPlan() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    this.planId.set(null);
    this.itemsState.clear();
    this.titulo.set('');
    this.descripcion.set('');
    this.fechaInicio.set(null);
    this.fechaFin.set(null);
    this.originalSnapshot.set(null);
    this.hasActivity.set(false);
    this.currentVersion.set(1);
    // Mantener paciente si existe
  }

  /**
   * Desasigna el carrito ("Eliminar asignación"): borra el borrador
   * persistido del paciente en la clínica activa, los punteros y todo el
   * estado en memoria. Sin el borrado del storage, el siguiente "Nuevo plan"
   * de ese paciente restauraba los ejercicios y el título heredados (p. ej.
   * de una rutina cargada antes).
   */
  discardCarrito() {
    // `clear()` cancela el autosave pendiente y purga el borrador mientras
    // `paciente` sigue fijado; `resetAll()` ya no podría (lo pone a null).
    this.clear();
    CarritoPointers.clear();
    this.resetAll();
  }

  /**
   * Reset completo incluyendo paciente
   */
  resetAll() {
    this.resetForNewPlan();
    this.paciente.set(null);
    this.closeDrawer();
    this.originalSnapshot.set(null);
  }

  /**
   * Invocado por `SessionService.limpiar()` al cerrar sesión y por el
   * effect reactivo si el usuario autenticado cambia. Cancela escrituras
   * pendientes, purga TODAS las entradas en localStorage del builder
   * (independientemente del fisio) y blanquea signals.
   */
  resetSessionState(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    this.purgeAllPlanBuilderStorage();
    this.resetAll();
  }

  private purgeAllPlanBuilderStorage(): void {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(PLAN_STORAGE_PREFIX)) keysToRemove.push(k);
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {
      // localStorage puede fallar en modo privado; ignorar.
    }
  }

  // ============================================
  // HELPERS DE RESOLUCIÓN DE IDs
  // ============================================

  private resolveExerciseIdFromItem(item: EjercicioPlan): Id<'exercises'> {
    return item.ejercicio.id as Id<'exercises'>;
  }

  private resolvePatientConvexId(patientId: string): string | undefined {
    const currentUser = this.sessionService.usuario();
    // Si es el usuario actual
    if (currentUser?.id === patientId && currentUser.convexId) {
      return currentUser.convexId;
    }
    // Si el paciente signal tiene convexId
    const pac = this.paciente();
    if (pac?.id === patientId && pac.convexId) {
      return pac.convexId;
    }
    // Si parece un Convex ID (formato largo)
    if (patientId.length > 20) return patientId;
    return undefined;
  }
}
