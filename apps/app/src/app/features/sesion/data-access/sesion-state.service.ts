import { Injectable, computed, inject, signal, effect } from '@angular/core';
import { assetUrl, videoUrl } from '../../../core/utils/asset-url';
import { SessionService } from '../../../core/auth/services/session.service';
import { ClinicaActivaService } from '../../../core/auth/services/clinica-activa.service';
import { PlanesService } from '../../planes/data-access/planes.service';
import { ConvexService } from '../../../core/convex/convex.service';
import { LoggerService } from '../../../core/services/logger.service';
import { api } from '../../../../../../../convex/_generated/api';
import { Id } from '../../../../../../../convex/_generated/dataModel';
import { SesionPersistenceService } from './sesion-persistence.service';
import { SesionTemporizadorService } from './sesion-temporizador.service';
import { CrearPayload, SesionColaService } from './sesion-cola.service';
import {
  getDeviceTz,
  getDiaSemanaHoy,
  getTodayYmd,
} from '../../../shared/utils/date-tz.util';
import {
  ConvexExecutionRecord,
  mapConvexToRegistro,
} from '../../../shared/utils/convex-mappers';

import {
  PlanCompleto,
  EjercicioPlan,
  EstadoPantalla,
  RegistroEjercicio,
  FeedbackEjercicio,
  EjercicioSesionMultiPlan,
  ConfigSesionMultiPlan,
} from '../../../../types/global';
import { DESCANSO_DEFECTO_SEG } from '@kengo/shared-models';

/** Forma del execution expandido devuelto por
 *  `sessions.queries.getByPacienteAndDateWithExecutions`. */
interface ExecutionRehidratable {
  _id: Id<'exerciseExecutions'>;
  fechaHora: string;
  completado: boolean;
  repeticionesRealizadas?: number;
  duracionRealSeg?: number;
  dolorEscala?: number;
  esfuerzoEscala?: number;
  notaPaciente?: string;
  planExercise?: { _id: Id<'planExercises'> } | null;
}

/** Forma de cada sesión devuelta por la query de rehidratación. */
interface SesionRehidratable {
  _id: Id<'sessions'>;
  fecha: string;
  fechaInicio: string;
  fechaFin?: string;
  estado: 'en_curso' | 'completada' | 'completada_parcial';
  executions: ExecutionRehidratable[];
}

@Injectable({ providedIn: 'root' })
export class SesionStateService {
  private convex = inject(ConvexService);
  private sessionService = inject(SessionService);
  private clinicaActiva = inject(ClinicaActivaService);
  private planesService = inject(PlanesService);
  private persistencia = inject(SesionPersistenceService);
  private temporizador = inject(SesionTemporizadorService);
  private logger = inject(LoggerService);
  /**
   * Cola persistente de envíos (crear → feedback → completar). Sobrevive al
   * cierre de la app y se drena sola al volver la red; el estado en pantalla
   * de este servicio nunca la limpia.
   */
  private cola = inject(SesionColaService);

  // ========= Estado de la sesión =========

  readonly planActivo = signal<PlanCompleto | null>(null);
  readonly ejercicioActualIndex = signal<number>(0);
  readonly serieActual = signal<number>(1);
  readonly estadoPantalla = signal<EstadoPantalla>('resumen');
  readonly registrosSesion = signal<RegistroEjercicio[]>([]);
  readonly tiempoInicioSesion = signal<Date | null>(null);
  readonly feedbackActual = signal<FeedbackEjercicio | null>(null);
  readonly sesionActualId = signal<string | null>(null);

  // Estado del temporizador (proxies del SesionTemporizadorService)
  readonly tiempoRestante = this.temporizador.tiempoRestante;
  readonly temporizadorActivo = this.temporizador.temporizadorActivo;
  readonly descansoEntreEjercicios = this.temporizador.descansoEntreEjercicios;

  // ========= Estado Multi-Plan =========
  readonly modoMultiPlan = signal<boolean>(false);
  readonly configSesion = signal<ConfigSesionMultiPlan | null>(null);
  readonly ejerciciosMultiPlan = signal<EjercicioSesionMultiPlan[]>([]);

  /**
   * La sesión en curso es "extra": el paciente eligió hacer ejercicios no
   * programados hoy (día de descanso). Solo afecta al copy de la UI — el
   * backend infiere los extras por su cuenta y no cuentan para la
   * completitud del día.
   */
  readonly sesionEsExtra = signal<boolean>(false);

  // ========= Computed =========

  readonly tituloSesion = computed(() => {
    if (this.modoMultiPlan()) {
      return this.configSesion()?.titulo ?? 'Tu sesión';
    }
    return this.planActivo()?.titulo ?? 'Tu sesión';
  });

  readonly ejerciciosList = computed<EjercicioPlan[]>(() => {
    if (this.modoMultiPlan()) {
      return this.ejerciciosMultiPlan();
    }
    const items = this.planActivo()?.items ?? [];
    return items.map((item) => ({
      ...item,
      planItemId: item.planItemId ?? item.id ?? String(item.sort),
    }));
  });

  readonly ejercicioActual = computed<EjercicioPlan | null>(() => {
    const lista = this.ejerciciosList();
    const idx = this.ejercicioActualIndex();
    return lista[idx] ?? null;
  });

  readonly totalEjercicios = computed(() => this.ejerciciosList().length);

  readonly totalSeries = computed(() => this.ejercicioActual()?.series ?? 1);

  readonly progresoEjercicio = computed(() => {
    const serie = this.serieActual();
    const total = this.totalSeries();
    return total > 0 ? ((serie - 1) / total) * 100 : 0;
  });

  readonly progresoSesion = computed(() => {
    const total = this.totalEjercicios();
    const completados = this.ejercicioActualIndex();
    return total > 0 ? (completados / total) * 100 : 0;
  });

  readonly esUltimaSerie = computed(
    () => this.serieActual() >= this.totalSeries(),
  );

  readonly esUltimoEjercicio = computed(() => {
    const total = this.totalEjercicios();
    return this.ejercicioActualIndex() >= total - 1;
  });

  readonly proximoEjercicio = computed<EjercicioPlan | null>(() => {
    const lista = this.ejerciciosList();
    const idx = this.ejercicioActualIndex();
    return lista[idx + 1] ?? null;
  });

  readonly esTipoTemporizador = computed(() => {
    const ej = this.ejercicioActual();
    return ej?.duracionSeg !== undefined && ej.duracionSeg > 0;
  });

  readonly tiempoTranscurrido = computed(() => {
    const inicio = this.tiempoInicioSesion();
    if (!inicio) return 0;
    return Math.floor((Date.now() - inicio.getTime()) / 1000);
  });

  readonly usuarioId = computed(
    () => this.sessionService.usuario()?.id ?? null,
  );

  constructor() {
    // Cada ejecución creada en servidor (ahora o en un reintento) actualiza
    // su registro local con el `executionId`.
    this.cola.alCrear((planExerciseId, executionId) => {
      this.registrosSesion.update((regs) =>
        regs.map((r) =>
          r.planItemId === planExerciseId ||
          this.tryResolvePlanExerciseId(r.planItemId) === planExerciseId
            ? { ...r, executionId }
            : r,
        ),
      );
    });

    // Auto-guardar el hint de UI mientras la sesión está activa.
    effect(() => {
      const sessionId = this.sesionActualId();
      const estado = this.estadoPantalla();
      if (sessionId && estado !== 'resumen' && estado !== 'feedback-final') {
        this.guardarHintUI();
      }
    });
  }

  // ========= Métodos principales =========

  /**
   * Cargar el plan activo del paciente actual. Con varios planes activos la
   * elección es determinista: solo planes vigentes hoy, ordenados por mayor
   * `version` y `fechaInicio` más reciente (antes se cogía el primero que
   * devolviera el listado, con resultados arbitrarios).
   */
  async cargarPlanPaciente(): Promise<PlanCompleto | null> {
    const userId = this.usuarioId();
    if (!userId) return null;

    try {
      const hoy = getTodayYmd(getDeviceTz());
      const planes = (await this.planesService.getPlanesByPaciente(userId))
        .filter(
          (p) =>
            p.estado === 'activo' &&
            (!p.fechaInicio || p.fechaInicio <= hoy) &&
            (!p.fechaFin || p.fechaFin >= hoy),
        )
        .sort(
          (a, b) =>
            (b.version ?? 1) - (a.version ?? 1) ||
            (b.fechaInicio ?? '').localeCompare(a.fechaInicio ?? ''),
        );
      const planActivo = planes[0];

      if (!planActivo) return null;

      const planCompleto = await this.planesService.getPlanById(planActivo.id);
      if (planCompleto) {
        this.planActivo.set(planCompleto);
      }

      return planCompleto;
    } catch (error) {
      this.logger.error('Error al cargar plan del paciente:', error);
      return null;
    }
  }

  /**
   * Iniciar una sesión con un plan específico. Convex es la primera fuente
   * de reanudación: si existe sesión `en_curso` para hoy, se rehidratan los
   * registros desde sus executions y se aplica el hint de UI (si coincide).
   *
   * Si hoy no hay ejercicios programados del plan, devuelve `'descanso'` y
   * NO carga ejercicios (antes hacía fallback silencioso a TODO el plan, lo
   * que permitía completar "la sesión" con ejercicios de otros días). El
   * caller puede relanzar con `{ extra: true }` si el paciente elige
   * explícitamente hacer ejercicios extra.
   */
  async iniciarSesion(
    planId?: string,
    opts?: { extra?: boolean },
  ): Promise<'ok' | 'descanso' | 'error'> {
    try {
      const userId = this.usuarioId();
      if (!userId) return 'error';

      // Cargar plan (planId de la ruta o plan activo del paciente)
      let plan: PlanCompleto | null = null;
      if (planId) {
        plan = await this.planesService.getPlanById(planId);
      } else {
        plan = await this.cargarPlanPaciente();
      }

      if (!plan || !plan.items?.length) {
        return 'error';
      }

      const ejerciciosHoy = this.filtrarEjerciciosHoy(plan.items);
      if (ejerciciosHoy.length === 0 && !opts?.extra) {
        // Día de descanso para este plan: mostrar pantalla de descanso.
        // planActivo se setea (con items vacíos) para que la página salga
        // del estado de carga y pueda ofrecer "hacer ejercicios extra".
        this.planActivo.set({ ...plan, items: [] });
        this.sesionEsExtra.set(false);
        this.estadoPantalla.set('resumen');
        return 'descanso';
      }

      const esExtra = ejerciciosHoy.length === 0;
      const items = esExtra ? plan.items : ejerciciosHoy;
      this.sesionEsExtra.set(esExtra);

      this.planActivo.set({ ...plan, items });

      // Consultar sesión Convex de hoy
      const session = await this.consultarSesionHoy();

      if (!session || session.estado !== 'en_curso') {
        // Sin sesión `en_curso`: arrancar limpio. Si existe una sesión
        // `completada`/`completada_parcial`, `comenzarSesion` la reabrirá
        // (openOrResume) cuando el usuario pulse "comenzar".
        this.ejercicioActualIndex.set(0);
        this.serieActual.set(1);
        this.estadoPantalla.set('resumen');
        this.registrosSesion.set([]);
        this.tiempoInicioSesion.set(null);
        this.sesionActualId.set(null);
        this.persistencia.limpiar();
        return 'ok';
      }

      // Sesión en curso: rehidratar
      this.sesionActualId.set(session._id);
      this.tiempoInicioSesion.set(
        session.fechaInicio ? new Date(session.fechaInicio) : null,
      );

      const registros = this.executionsToRegistros(session.executions ?? []);
      this.registrosSesion.set(registros);

      // Calcular el primer ejercicio sin execution completada como fallback
      const completedPlanExerciseIds = new Set(
        (session.executions ?? [])
          .filter((e) => e.completado)
          .map((e) => e.planExercise?._id)
          .filter((id): id is Id<'planExercises'> => !!id),
      );
      const firstUncompletedIdx = items.findIndex((item) => {
        const id = this.tryResolvePlanExerciseId(item);
        return !id || !completedPlanExerciseIds.has(id as Id<'planExercises'>);
      });
      const fallbackIdx =
        firstUncompletedIdx === -1
          ? Math.max(0, items.length - 1)
          : firstUncompletedIdx;

      // Aplicar hint si coincide con esta sesión
      const hint = this.persistencia.restaurarHint(session._id);
      if (hint) {
        this.ejercicioActualIndex.set(hint.ejercicioIndex);
        this.serieActual.set(hint.serieActual);
        this.estadoPantalla.set(hint.estadoPantalla);
      } else {
        this.ejercicioActualIndex.set(fallbackIdx);
        this.serieActual.set(1);
        this.estadoPantalla.set('resumen');
      }

      return 'ok';
    } catch (error) {
      this.logger.error('Error al iniciar sesión:', error);
      return 'error';
    }
  }

  /**
   * Iniciar una sesion con ejercicios de multiples planes. Si existe una
   * sesión Convex `en_curso` para hoy, rehidrata `registrosSesion`,
   * `sesionActualId` y avanza al primer ejercicio no completado (matching
   * por `EjercicioSesionMultiPlan.planItemId === execution.planExercise._id`).
   * Aplica el hint de UI guardado si coincide con la sesión rehidratada.
   */
  async iniciarSesionMultiPlan(
    config: ConfigSesionMultiPlan,
  ): Promise<boolean> {
    try {
      this.resetearEstado();

      this.modoMultiPlan.set(true);
      this.configSesion.set(config);
      this.ejerciciosMultiPlan.set(config.ejercicios);
      // Ejercicios de una fecha no programada ejecutados hoy = sesión extra
      // (solo copy; el backend clasifica los extras por su cuenta).
      this.sesionEsExtra.set(!config.esFechaProgramada);

      const session = await this.consultarSesionHoy();

      if (!session || session.estado !== 'en_curso') {
        // Sin sesión `en_curso`: arrancar limpio. Si hay una sesión
        // `completada`/`completada_parcial`, `comenzarSesion` la reabrirá
        // (openOrResume) cuando el usuario pulse "comenzar".
        this.ejercicioActualIndex.set(0);
        this.serieActual.set(1);
        this.estadoPantalla.set('resumen');
        this.registrosSesion.set([]);
        this.tiempoInicioSesion.set(null);
        this.sesionActualId.set(null);
        this.persistencia.limpiar();
        return true;
      }

      // Sesión en curso: rehidratar
      this.sesionActualId.set(session._id);
      this.tiempoInicioSesion.set(
        session.fechaInicio ? new Date(session.fechaInicio) : null,
      );
      this.registrosSesion.set(
        this.executionsToRegistros(session.executions ?? []),
      );

      const completedPlanExerciseIds = new Set(
        (session.executions ?? [])
          .filter((e) => e.completado)
          .map((e) => e.planExercise?._id)
          .filter((id): id is Id<'planExercises'> => !!id),
      );
      const firstUncompletedIdx = config.ejercicios.findIndex(
        (ej) =>
          !completedPlanExerciseIds.has(ej.planItemId as Id<'planExercises'>),
      );
      const fallbackIdx =
        firstUncompletedIdx === -1
          ? Math.max(0, config.ejercicios.length - 1)
          : firstUncompletedIdx;

      const hint = this.persistencia.restaurarHint(session._id);
      if (hint) {
        this.ejercicioActualIndex.set(hint.ejercicioIndex);
        this.serieActual.set(hint.serieActual);
        this.estadoPantalla.set(hint.estadoPantalla);
      } else {
        this.ejercicioActualIndex.set(fallbackIdx);
        this.serieActual.set(1);
        this.estadoPantalla.set('resumen');
      }

      return true;
    } catch (error) {
      this.logger.error('Error al iniciar sesion multi-plan:', error);
      return false;
    }
  }

  /**
   * Comenzar la sesión (desde resumen a primer ejercicio)
   */
  async comenzarSesion(): Promise<void> {
    const ahora = new Date();
    this.tiempoInicioSesion.set(ahora);
    this.estadoPantalla.set('ejercicio');
    this.serieActual.set(1);

    // openOrResume es idempotente: si ya tenemos sessionId (rehidratado en
    // `iniciarSesion`), devolverá el mismo id. Si la sesión estaba cerrada,
    // la reabre.
    await this.crearSesionRemota(ahora);

    this.guardarHintUI();
  }

  /**
   * Completar la serie actual
   */
  completarSerie(): void {
    const ejercicio = this.ejercicioActual();
    if (!ejercicio) return;

    const serieActual = this.serieActual();
    const totalSeries = this.totalSeries();
    const descanso = ejercicio.descansoSeg ?? DESCANSO_DEFECTO_SEG;

    if (serieActual < totalSeries) {
      // Hay más series: ir a descanso entre series
      this.serieActual.update((s) => s + 1);
      this.temporizador.iniciarDescanso(descanso, false);
      this.estadoPantalla.set('descanso');
    } else {
      // Última serie del ejercicio: encolar la execution (fire-and-forget) y
      // descanso antes del siguiente. El envío NO bloquea la UX: si no llega,
      // queda en la cola persistente y se reintenta sola.
      void this.registrarEjercicioCompletado();

      if (this.esUltimoEjercicio()) {
        this.avanzarEjercicio();
      } else {
        this.temporizador.iniciarDescanso(descanso, true);
        this.estadoPantalla.set('descanso');
      }
    }

    this.guardarHintUI();
  }

  /**
   * Saltar el descanso y continuar
   */
  saltarDescanso(): void {
    const eraEntreEjercicios = this.temporizador.descansoEntreEjercicios();
    this.temporizador.detener();

    if (eraEntreEjercicios) {
      this.temporizador.descansoEntreEjercicios.set(false);
      this.avanzarEjercicio();
    } else {
      this.estadoPantalla.set('ejercicio');
    }
    this.guardarHintUI();
  }

  /**
   * Añadir tiempo al descanso
   */
  agregarTiempoDescanso(segundos = 15): void {
    this.temporizador.agregarTiempo(segundos);
  }

  /**
   * Cuando termina el descanso automáticamente
   */
  finalizarDescanso(): void {
    if (this.temporizador.descansoEntreEjercicios()) {
      this.temporizador.descansoEntreEjercicios.set(false);
      this.avanzarEjercicio();
    } else {
      this.estadoPantalla.set('ejercicio');
    }
    this.guardarHintUI();
  }

  /**
   * Encola la execution al completar el ejercicio y drena la cola: con red
   * llega al instante; sin ella queda persistida y se reintenta sola.
   * `realizadoEn` se fija aquí y viaja en la cola, nunca se recalcula (D6).
   */
  async registrarEjercicioCompletado(): Promise<void> {
    const ejercicio = this.ejercicioActual();
    const userId = this.usuarioId();
    if (!ejercicio?.id || !userId) return;

    const planItemId = this.modoMultiPlan()
      ? (ejercicio as EjercicioSesionMultiPlan).planItemId
      : ejercicio.id;

    const ahora = new Date();
    const fechaHora = ahora.toISOString();
    // Solo telemetría: el backend deriva la fecha con la TZ persistida del
    // paciente (`derivePatientFecha`) a partir de `realizadoEn`.
    const fecha = getTodayYmd(getDeviceTz());

    let planExerciseId: Id<'planExercises'>;
    try {
      planExerciseId = this.resolvePlanExerciseId(
        planItemId,
      ) as Id<'planExercises'>;
    } catch (error) {
      this.logger.error('No se pudo resolver planExerciseId:', error);
      return;
    }

    const payload: CrearPayload = {
      planExerciseId,
      fechaHora,
      fecha,
      completado: true,
      repeticionesRealizadas: ejercicio.repeticiones,
      duracionRealSeg: ejercicio.duracionSeg,
      realizadoEn: ahora.getTime(),
    };

    // El registro local se crea ya (sin executionId): la UI no espera a la
    // red. `alCrear` le pone el id cuando el servidor responde.
    this.upsertRegistroLocal({
      planItemId,
      pacienteId: userId,
      fechaHora,
      completado: true,
      repeticionesRealizadas: ejercicio.repeticiones,
      duracionRealSeg: ejercicio.duracionSeg,
    });

    this.cola.encolarCrear(userId, payload);
    await this.cola.drenar();
  }

  /**
   * Inserta o actualiza el registro local por `planItemId`: al repetir un
   * ejercicio (o rehidratar y volver a completarlo) el backend devuelve la
   * misma execution, así que en cliente tampoco debe duplicarse la fila.
   */
  private upsertRegistroLocal(registro: RegistroEjercicio): void {
    this.registrosSesion.update((regs) => {
      const idx = regs.findIndex(
        (r) =>
          r.planItemId === registro.planItemId ||
          (!!registro.executionId && r.executionId === registro.executionId),
      );
      if (idx === -1) return [...regs, registro];
      const next = regs.slice();
      next[idx] = { ...next[idx], ...registro };
      return next;
    });
  }

  /**
   * Aplicar feedback final de todos los ejercicios y cerrar la sesión. Todo
   * pasa por la cola persistente (crear → feedback → completar): lo que no
   * llegue se queda en ella y se reintenta, nunca se descarta en silencio.
   * El hint solo se limpia con la cola vacía.
   *
   * Devuelve true si todo llegó al servidor y false si quedan envíos
   * pendientes (la UI avisa al paciente).
   */
  async aplicarFeedbackFinal(data: {
    feedbacks: { planItemId: string; dolor: number; nota?: string }[];
    observacionesGenerales?: string;
  }): Promise<boolean> {
    const userId = this.usuarioId();

    // Reflejar el feedback en cliente para que la UI quede consistente
    // antes del round-trip a Convex.
    this.registrosSesion.update((regs) =>
      regs.map((reg) => {
        const feedback = data.feedbacks.find(
          (f) => f.planItemId === reg.planItemId,
        );
        if (feedback) {
          return {
            ...reg,
            dolorEscala: feedback.dolor,
            notaPaciente: feedback.nota,
          };
        }
        return reg;
      }),
    );

    if (!userId) return this.cola.pendientes() === 0;

    for (const reg of this.registrosSesion()) {
      const feedback = data.feedbacks.find(
        (f) => f.planItemId === reg.planItemId,
      );
      if (!feedback) continue;
      const planExerciseId = this.tryResolvePlanExerciseId(reg.planItemId);
      if (!planExerciseId) continue;
      this.cola.encolarFeedback(userId, planExerciseId, reg.executionId, {
        dolorEscala: feedback.dolor,
        notaPaciente: feedback.nota,
      });
    }

    const clinicId = this.clinicaActiva.selectedClinicaId();
    this.cola.encolarCompletar(userId, {
      sessionId: (this.sesionActualId() ?? undefined) as
        | Id<'sessions'>
        | undefined,
      fecha: getTodayYmd(getDeviceTz()),
      clinicId: (clinicId ?? undefined) as Id<'clinics'> | undefined,
      fechaFin: new Date().toISOString(),
      observacionesGenerales: data.observacionesGenerales || undefined,
    });

    const todoEnviado = await this.cola.drenar();
    if (todoEnviado) this.persistencia.limpiar();
    return todoEnviado;
  }

  /**
   * Avanzar al siguiente ejercicio
   */
  avanzarEjercicio(): void {
    if (this.esUltimoEjercicio()) {
      this.estadoPantalla.set('feedback-final');
    } else {
      this.ejercicioActualIndex.update((i) => i + 1);
      this.serieActual.set(1);
      this.estadoPantalla.set('ejercicio');
    }

    this.guardarHintUI();
  }

  /**
   * Pausar la sesión y volver al resumen
   */
  pausarSesion(): void {
    this.guardarHintUI();
    this.estadoPantalla.set('resumen');
  }

  /**
   * Finalizar la sesión sin pasar por feedback (e.g. usuario abandona).
   * Lanza un drenado sin esperarlo: la cola es persistente y se reintenta
   * sola, así que salir de la pantalla no pierde nada ni bloquea al paciente.
   */
  async finalizarSesion(): Promise<boolean> {
    try {
      void this.cola.drenar();
      if (this.cola.pendientes() === 0) this.persistencia.limpiar();
      this.resetearEstado();
      return true;
    } catch (error) {
      this.logger.error('Error al finalizar sesión:', error);
      return false;
    }
  }

  /**
   * Resetear el estado en pantalla. No toca la cola persistente de envíos.
   */
  resetearEstado(): void {
    this.planActivo.set(null);
    this.modoMultiPlan.set(false);
    this.configSesion.set(null);
    this.ejerciciosMultiPlan.set([]);
    this.ejercicioActualIndex.set(0);
    this.serieActual.set(1);
    this.estadoPantalla.set('resumen');
    this.registrosSesion.set([]);
    this.tiempoInicioSesion.set(null);
    this.feedbackActual.set(null);
    this.temporizador.reset();
    this.sesionActualId.set(null);
    this.sesionEsExtra.set(false);
  }

  // ========= Hint de UI (delegado a SesionPersistenceService) =========

  private guardarHintUI(): void {
    const sessionId = this.sesionActualId();
    if (!sessionId) return;

    this.persistencia.guardarHint({
      sessionId,
      ejercicioIndex: this.ejercicioActualIndex(),
      serieActual: this.serieActual(),
      estadoPantalla: this.estadoPantalla(),
      timestamp: new Date().toISOString(),
    });
  }

  // ========= Persistencia remota (Convex) =========

  /**
   * Crear o reanudar la sesión remota al comenzar.
   * `sessions.mutations.create` (alias de `openOrResume`) es idempotente:
   * devuelve la misma `sessionId` para el mismo paciente y día.
   */
  private async crearSesionRemota(fechaInicio: Date): Promise<string | null> {
    try {
      const clinicaActivaId = this.clinicaActiva.selectedClinicaId();
      const sessionId = await this.convex.mutation(
        api.sessions.mutations.create,
        {
          fechaInicio: fechaInicio.toISOString(),
          clinicId: (clinicaActivaId ?? undefined) as never,
        },
      );

      if (sessionId) {
        this.sesionActualId.set(sessionId as string);
      }
      return sessionId as string;
    } catch (error) {
      this.logger.error('Error al crear sesión:', error);
      return null;
    }
  }

  /**
   * Consultar la sesión del paciente autenticado para hoy (en su TZ).
   * Devuelve la primera (BN1: 1 sesión por paciente y día) o null.
   */
  private async consultarSesionHoy(): Promise<SesionRehidratable | null> {
    try {
      const fecha = getTodayYmd(getDeviceTz());
      const clinicId = this.clinicaActiva.selectedClinicaId();
      const sessions = await this.convex.query(
        api.sessions.queries.getByPacienteAndDateWithExecutions,
        {
          fecha,
          ...(clinicId ? { clinicId: clinicId as Id<'clinics'> } : {}),
        },
      );
      const list = sessions as SesionRehidratable[] | undefined;
      return list?.[0] ?? null;
    } catch (error) {
      this.logger.error('Error al consultar sesión de hoy:', error);
      return null;
    }
  }

  /**
   * Obtener registros del paciente de hoy (consumido por la feature
   * `actividad`). Lee de `exerciseExecutions` directamente.
   */
  async obtenerRegistrosHoy(pacienteId: string): Promise<RegistroEjercicio[]> {
    const hoy = getTodayYmd(getDeviceTz());

    try {
      const convexUserId = this.resolveUserConvexId(pacienteId);
      const raw = await this.convex.query(
        api.executions.queries.listByPacienteAndDate,
        {
          pacienteId: convexUserId as Id<'users'>,
          fecha: hoy,
        },
      );

      const list = (raw as ConvexExecutionRecord[] | undefined) ?? [];
      return list.map((r) => mapConvexToRegistro(r));
    } catch (error) {
      this.logger.error('Error al obtener registros de hoy:', error);
      return [];
    }
  }

  // ========= Helpers =========

  private filtrarEjerciciosHoy(items: EjercicioPlan[]): EjercicioPlan[] {
    const hoy = getDiaSemanaHoy(getDeviceTz());

    return items.filter((item) => {
      if (!item.diasSemana || item.diasSemana.length === 0) {
        return true;
      }
      return item.diasSemana.includes(hoy);
    });
  }

  /**
   * Convierte el array de `executions` que devuelve
   * `sessions.queries.getByPacienteAndDateWithExecutions` (con
   * `planExercise` expandido) en `RegistroEjercicio[]` con `executionId`.
   */
  private executionsToRegistros(
    executions: ExecutionRehidratable[],
  ): RegistroEjercicio[] {
    const userId = this.usuarioId() ?? '';
    return executions.map((e) => ({
      executionId: e._id,
      planItemId: e.planExercise?._id ?? '',
      pacienteId: userId,
      fechaHora: e.fechaHora,
      completado: e.completado,
      repeticionesRealizadas: e.repeticionesRealizadas,
      duracionRealSeg: e.duracionRealSeg,
      dolorEscala: e.dolorEscala,
      esfuerzoEscala: e.esfuerzoEscala,
      notaPaciente: e.notaPaciente,
    }));
  }

  private resolvePlanExerciseId(planItem: unknown): string {
    if (typeof planItem === 'string' && planItem.length > 20) return planItem;
    if (typeof planItem === 'object' && planItem !== null) {
      const convexId = (planItem as { _convexId?: unknown })._convexId;
      if (typeof convexId === 'string') return convexId;
    }
    if (typeof planItem === 'number' || typeof planItem === 'string') {
      const items = this.planActivo()?.items ?? [];
      const found = items.find((i) => {
        const candidate = i as EjercicioPlan & { _convexId?: string };
        return candidate.id === planItem || candidate._convexId === planItem;
      });
      const candidateConvexId = (found as { _convexId?: string } | undefined)
        ?._convexId;
      if (candidateConvexId) return candidateConvexId;
    }
    throw new Error(`No se pudo resolver planExerciseId: ${String(planItem)}`);
  }

  /**
   * Variante no-throw del resolver, usada en bucles donde no queremos que
   * un item sin `_convexId` rompa la rehidratación.
   */
  private tryResolvePlanExerciseId(planItem: unknown): string | null {
    try {
      return this.resolvePlanExerciseId(planItem);
    } catch {
      return null;
    }
  }

  private resolveUserConvexId(userId: string): string | undefined {
    const currentUser = this.sessionService.usuario();
    if (currentUser?.id === userId && currentUser.convexId) {
      return currentUser.convexId;
    }
    if (userId.length > 20) return userId;
    return undefined;
  }

  // ========= Helper de assets =========
  getAssetUrl(id?: string, width = 400, height = 300) {
    return id
      ? assetUrl(id, { width, height, fit: 'cover', format: 'webp' })
      : '';
  }

  getVideoUrl(id?: string) {
    return id ? videoUrl(id) : '';
  }
}
