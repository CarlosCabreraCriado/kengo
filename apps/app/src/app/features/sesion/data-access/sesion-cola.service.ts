import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { ConvexService } from '../../../core/convex/convex.service';
import { SessionService } from '../../../core/auth/services/session.service';
import { NetworkService } from '../../../core/services/network.service';
import { LoggerService } from '../../../core/services/logger.service';
import { api } from '../../../../../../../convex/_generated/api';
import { Id } from '../../../../../../../convex/_generated/dataModel';

/** Payload de `executions.mutations.create` tal y como se encola. */
export interface CrearPayload {
  planExerciseId: Id<'planExercises'>;
  fechaHora: string;
  fecha: string;
  completado: boolean;
  repeticionesRealizadas?: number;
  duracionRealSeg?: number;
  dolorEscala?: number;
  notaPaciente?: string;
  /** Instante real del ejercicio (D6). Se fija al hacerlo y nunca se recalcula. */
  realizadoEn: number;
}

export interface FeedbackEntrada {
  executionId: Id<'exerciseExecutions'>;
  dolorEscala?: number;
  notaPaciente?: string;
}

interface OperacionBase {
  id: string;
  userId: string;
}

export type OperacionCola = OperacionBase &
  (
    | { tipo: 'crear'; payload: CrearPayload }
    | { tipo: 'feedback'; entrada: FeedbackEntrada }
    | {
        tipo: 'completar';
        /** Ausente si la sesión no llegó a crearse en remoto (sin red). */
        sessionId?: Id<'sessions'>;
        /** Fecha del dispositivo al terminar: localiza la sesión si falta el id. */
        fecha: string;
        clinicId?: Id<'clinics'>;
        fechaFin: string;
        observacionesGenerales?: string;
      }
  );

/** Distribución de `Omit` sobre la unión (el `Omit` nativo la aplana). */
type SinIdentidad<T> = T extends OperacionBase
  ? Omit<T, 'id' | 'userId'>
  : never;

type Resultado = 'ok' | 'reintentar' | 'descartar';

export const SESION_COLA_STORAGE_KEY = 'kengo:sesion_cola:v1';
/** Sin red, el cliente de Convex deja la mutation en espera en vez de fallar. */
export const SESION_COLA_TIMEOUT_MS = 10_000;

class TimeoutCola extends Error {
  constructor() {
    super('timeout de la cola de sesión');
  }
}

/** Errores del servidor que no se arreglan reintentando. */
const PERMANENTE =
  /REGISTRO_CADUCADO|no encontrad|No tienes acceso|unauthorized|no pertenece/i;

/**
 * Cola persistente de lo que la sesión de ejercicios envía al servidor
 * (plan `prelanzamiento`, S06): crear ejecución → feedback → completar
 * sesión, en orden y una operación cada vez.
 *
 * - Sobrevive al cierre de la app (`localStorage`, que en Capacitor vive en el
 *   WebView y persiste igual que el hint de la sesión y la clínica activa).
 * - Se drena al arrancar con sesión, al volver la red, al volver a primer
 *   plano y con `reintentar()`.
 * - Cada operación es idempotente en servidor (`create` deduplica por
 *   identidad del ejercicio en la sesión; feedback y cierre son patches), así
 *   que un reintento de algo que sí llegó no duplica nada.
 * - Lo que el servidor rechaza de forma permanente (más de 48 h, recurso
 *   inexistente o ajeno) se descarta y se cuenta en `descartados`.
 */
@Injectable({ providedIn: 'root' })
export class SesionColaService {
  private readonly convex = inject(ConvexService);
  private readonly sessionService = inject(SessionService);
  private readonly network = inject(NetworkService);
  private readonly logger = inject(LoggerService);
  private readonly document = inject(DOCUMENT);

  private readonly cola = signal<OperacionCola[]>(this.cargar());
  private readonly _descartados = signal(0);
  private drenando: Promise<boolean> | null = null;
  private readonly alCrearListeners = new Set<
    (planExerciseId: string, executionId: string) => void
  >();

  private readonly userId = computed(
    () => this.sessionService.usuario()?.id ?? null,
  );

  /** Operaciones pendientes del usuario actual. */
  readonly pendientes = computed(() => {
    const userId = this.userId();
    return userId ? this.cola().filter((o) => o.userId === userId).length : 0;
  });

  /** Registros que el servidor rechazó y se descartaron en esta ejecución de la app. */
  readonly descartados = this._descartados.asReadonly();

  constructor() {
    // Drenar al haber sesión y red. Los cambios de la cola no disparan el
    // efecto (untracked): quien encola drena él mismo.
    effect(() => {
      const userId = this.userId();
      const online = this.network.online();
      if (!userId || !online) return;
      untracked(() => {
        if (this.pendientes() > 0) void this.drenar();
      });
    });

    // Volver a primer plano (nativo y web): la red puede haber vuelto sin
    // evento de conectividad.
    const onVisible = () => {
      if (
        this.document.visibilityState === 'visible' &&
        this.pendientes() > 0
      ) {
        void this.drenar();
      }
    };
    this.document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() =>
      this.document.removeEventListener('visibilitychange', onVisible),
    );
  }

  /** Suscribe un callback a cada ejecución creada en servidor. */
  alCrear(fn: (planExerciseId: string, executionId: string) => void): void {
    this.alCrearListeners.add(fn);
  }

  /**
   * Encola la creación de una ejecución. Si ya hay una del mismo ejercicio
   * pendiente, la sustituye en su sitio conservando el feedback fusionado.
   */
  encolarCrear(userId: string, payload: CrearPayload): void {
    this.cola.update((cola) => {
      const idx = cola.findIndex(
        (o) =>
          o.userId === userId &&
          o.tipo === 'crear' &&
          o.payload.planExerciseId === payload.planExerciseId,
      );
      if (idx === -1) {
        return [...cola, this.nueva(userId, { tipo: 'crear', payload })];
      }
      const previa = cola[idx] as Extract<OperacionCola, { tipo: 'crear' }>;
      const next = cola.slice();
      next[idx] = {
        ...previa,
        payload: {
          ...payload,
          dolorEscala: payload.dolorEscala ?? previa.payload.dolorEscala,
          notaPaciente: payload.notaPaciente ?? previa.payload.notaPaciente,
        },
      };
      return next;
    });
    this.guardar();
  }

  /**
   * Encola el feedback de un ejercicio. Si su creación sigue en la cola, el
   * feedback se fusiona en ella (`create` acepta dolor y nota), así no hace
   * falta esperar al `executionId`. Si no, va por id con `applyFeedbackBatch`.
   * Devuelve false si no hay a qué aplicarlo.
   */
  encolarFeedback(
    userId: string,
    planExerciseId: string,
    executionId: string | undefined,
    feedback: { dolorEscala?: number; notaPaciente?: string },
  ): boolean {
    const idx = this.cola().findIndex(
      (o) =>
        o.userId === userId &&
        o.tipo === 'crear' &&
        o.payload.planExerciseId === planExerciseId,
    );
    if (idx !== -1) {
      this.cola.update((cola) => {
        const op = cola[idx] as Extract<OperacionCola, { tipo: 'crear' }>;
        const next = cola.slice();
        next[idx] = { ...op, payload: { ...op.payload, ...feedback } };
        return next;
      });
      this.guardar();
      return true;
    }
    if (!executionId) return false;
    this.encolar(userId, {
      tipo: 'feedback',
      entrada: {
        executionId: executionId as Id<'exerciseExecutions'>,
        ...feedback,
      },
    });
    return true;
  }

  encolarCompletar(
    userId: string,
    datos: Omit<
      Extract<OperacionCola, { tipo: 'completar' }>,
      'id' | 'userId' | 'tipo'
    >,
  ): void {
    this.encolar(userId, { tipo: 'completar', ...datos });
  }

  /** Reintento manual (botón «Reintentar»). */
  reintentar(): Promise<boolean> {
    return this.drenar();
  }

  /** El paciente ya vio el aviso de registros descartados. */
  olvidarDescartados(): void {
    this._descartados.set(0);
  }

  /**
   * Envía la cola del usuario actual en orden. Se detiene en la primera
   * operación que no llega (red, timeout) para no adelantar un feedback o un
   * cierre a su creación. Devuelve true si la cola del usuario queda vacía.
   * Las llamadas concurrentes comparten el mismo drenado.
   */
  drenar(): Promise<boolean> {
    if (!this.drenando) {
      this.drenando = this.procesar().finally(() => {
        this.drenando = null;
      });
    }
    return this.drenando;
  }

  private async procesar(): Promise<boolean> {
    const userId = this.userId();
    if (!userId) return this.pendientes() === 0;

    for (;;) {
      const op = this.cola().find((o) => o.userId === userId);
      if (!op) return true;

      const resultado = await this.ejecutar(op);
      if (resultado === 'reintentar') return false;
      if (resultado === 'descartar') this._descartados.update((n) => n + 1);
      // Por identidad del objeto: si mientras viajaba se le fusionó feedback
      // (`encolarFeedback` sustituye el objeto), la versión nueva se queda y
      // se reenvía; `create` es idempotente y aplicará el feedback.
      this.cola.update((cola) => cola.filter((o) => o !== op));
      this.guardar();
    }
  }

  private async ejecutar(op: OperacionCola): Promise<Resultado> {
    try {
      switch (op.tipo) {
        case 'crear': {
          const executionId = await this.conTimeout(
            this.convex.mutation(api.executions.mutations.create, op.payload),
          );
          for (const fn of this.alCrearListeners) {
            fn(op.payload.planExerciseId, executionId as string);
          }
          return 'ok';
        }
        case 'feedback':
          await this.conTimeout(
            this.convex.mutation(api.executions.mutations.applyFeedbackBatch, {
              entradas: [op.entrada],
            }),
          );
          return 'ok';
        case 'completar': {
          const sessionId =
            op.sessionId ?? (await this.buscarSesion(op.fecha, op.clinicId));
          // Sin sesión remota no hay nada que cerrar: el cron nocturno la
          // cerrará si llega a existir.
          if (!sessionId) return 'ok';
          await this.conTimeout(
            this.convex.mutation(api.sessions.mutations.complete, {
              sessionId,
              fechaFin: op.fechaFin,
              observacionesGenerales: op.observacionesGenerales,
            }),
          );
          return 'ok';
        }
      }
    } catch (error) {
      if (esPermanente(error)) {
        this.logger.warn('[SesionCola] operación descartada:', op.tipo, error);
        return 'descartar';
      }
      this.logger.warn(
        '[SesionCola] operación pendiente de reintento:',
        op.tipo,
        error,
      );
      return 'reintentar';
    }
  }

  private async buscarSesion(
    fecha: string,
    clinicId?: Id<'clinics'>,
  ): Promise<Id<'sessions'> | null> {
    const sesiones = (await this.conTimeout(
      this.convex.query(
        api.sessions.queries.getByPacienteAndDateWithExecutions,
        {
          fecha,
          ...(clinicId ? { clinicId } : {}),
        },
      ),
    )) as { _id: Id<'sessions'> }[] | undefined;
    return sesiones?.[0]?._id ?? null;
  }

  private conTimeout<R>(p: Promise<R>): Promise<R> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limite = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new TimeoutCola()),
        SESION_COLA_TIMEOUT_MS,
      );
    });
    return Promise.race([p, limite]).finally(() => clearTimeout(timer));
  }

  private encolar(userId: string, op: SinIdentidad<OperacionCola>): void {
    this.cola.update((cola) => [...cola, this.nueva(userId, op)]);
    this.guardar();
  }

  private nueva(
    userId: string,
    op: SinIdentidad<OperacionCola>,
  ): OperacionCola {
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return { ...op, id, userId } as OperacionCola;
  }

  private cargar(): OperacionCola[] {
    try {
      const raw = localStorage.getItem(SESION_COLA_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as OperacionCola[]) : [];
    } catch {
      return [];
    }
  }

  private guardar(): void {
    try {
      localStorage.setItem(
        SESION_COLA_STORAGE_KEY,
        JSON.stringify(this.cola()),
      );
    } catch (error) {
      this.logger.error('[SesionCola] no se pudo persistir la cola:', error);
    }
  }
}

function esPermanente(error: unknown): boolean {
  if (error instanceof TimeoutCola) return false;
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  if (code) return code === 'REGISTRO_CADUCADO';
  const msg = error instanceof Error ? error.message : String(error);
  return PERMANENTE.test(msg);
}
