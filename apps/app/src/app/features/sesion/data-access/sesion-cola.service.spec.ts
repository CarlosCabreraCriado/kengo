import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ConvexError } from 'convex/values';
import { FunctionReference, getFunctionName } from 'convex/server';

import {
  CrearPayload,
  SESION_COLA_STORAGE_KEY,
  SESION_COLA_TIMEOUT_MS,
  SesionColaService,
} from './sesion-cola.service';
import { ConvexService } from '../../../core/convex/convex.service';
import { SessionService } from '../../../core/auth/services/session.service';
import { NetworkService } from '../../../core/services/network.service';
import { LoggerService } from '../../../core/services/logger.service';
import { Id } from '../../../../../../../convex/_generated/dataModel';

const USER = 'user-1';
const PE1 = 'pe1' as Id<'planExercises'>;
const PE2 = 'pe2' as Id<'planExercises'>;

function payload(pe: Id<'planExercises'>, realizadoEn = 1_000): CrearPayload {
  return {
    planExerciseId: pe,
    fechaHora: new Date(realizadoEn).toISOString(),
    fecha: '2026-12-14',
    completado: true,
    realizadoEn,
  };
}

/** Nombre corto de la mutation de una llamada. */
function nombre(ref: unknown): string {
  const n = getFunctionName(ref as FunctionReference<'mutation'>);
  if (n === 'executions/mutations:create') return 'create';
  if (n === 'executions/mutations:applyFeedbackBatch') return 'feedback';
  if (n === 'sessions/mutations:complete') return 'complete';
  return n;
}

describe('SesionColaService', () => {
  let mutation: Mock;
  let query: Mock;
  let online: ReturnType<typeof signal<boolean>>;
  let usuario: ReturnType<typeof signal<{ id: string } | null>>;

  function crear(): SesionColaService {
    TestBed.configureTestingModule({
      providers: [
        { provide: ConvexService, useValue: { mutation, query } },
        { provide: SessionService, useValue: { usuario } },
        { provide: NetworkService, useValue: { online } },
        {
          provide: LoggerService,
          useValue: {
            warn: vi.fn(),
            error: vi.fn(),
          },
        },
      ],
    });
    return TestBed.inject(SesionColaService);
  }

  function persistida(): { tipo: string }[] {
    return JSON.parse(localStorage.getItem(SESION_COLA_STORAGE_KEY) ?? '[]');
  }

  beforeEach(() => {
    localStorage.removeItem(SESION_COLA_STORAGE_KEY);
    mutation = vi.fn();
    query = vi.fn().mockResolvedValue([]);
    // Sin red al arrancar: el efecto no drena solo y el test decide cuándo.
    online = signal(false);
    usuario = signal<{ id: string } | null>({ id: USER });
  });

  afterEach(() => localStorage.removeItem(SESION_COLA_STORAGE_KEY));

  it('un envío fallido queda en la cola persistida', async () => {
    mutation.mockRejectedValue(new Error('WebSocket closed'));
    const cola = crear();

    cola.encolarCrear(USER, payload(PE1));
    expect(await cola.drenar()).toBe(false);

    expect(cola.pendientes()).toBe(1);
    expect(persistida().map((o) => o.tipo)).toStrictEqual(['crear']);
  });

  it('una mutation que no responde (sin red) vence el timeout y sigue en cola', async () => {
    vi.useFakeTimers();
    mutation.mockReturnValue(new Promise(() => undefined));
    const cola = crear();
    cola.encolarCrear(USER, payload(PE1));

    let resultado: boolean | undefined;
    void cola.drenar().then((r) => (resultado = r));
    await vi.advanceTimersByTimeAsync(SESION_COLA_TIMEOUT_MS);

    expect(resultado).toBe(false);
    expect(cola.pendientes()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sobrevive a cerrar y reabrir la app: se rehidrata desde localStorage y se drena', async () => {
    mutation.mockRejectedValue(new Error('red'));
    const primera = crear();
    primera.encolarCrear(USER, payload(PE1, 5_000));
    await primera.drenar();

    // «Reabrir la app»: inyector nuevo, mismo localStorage.
    TestBed.resetTestingModule();
    mutation = vi.fn().mockResolvedValue('exec-1');
    const segunda = crear();
    expect(segunda.pendientes()).toBe(1);

    expect(await segunda.drenar()).toBe(true);
    // `realizadoEn` viaja intacto: nunca se recalcula al reintentar.
    expect(mutation.mock.lastCall![1].realizadoEn).toBe(5_000);
    expect(persistida()).toStrictEqual([]);
  });

  it('drena en orden crear → feedback → completar y se para en el primer fallo', async () => {
    const llamadas: string[] = [];
    let fallarFeedback = true;
    mutation.mockImplementation(async (ref: unknown) => {
      const n = nombre(ref);
      llamadas.push(n);
      if (n === 'feedback' && fallarFeedback) throw new Error('red');
      return n === 'create' ? 'exec-1' : null;
    });
    const cola = crear();

    cola.encolarCrear(USER, payload(PE2));
    cola.encolarFeedback(USER, PE1, 'exec-0', { dolorEscala: 3 });
    cola.encolarCompletar(USER, {
      sessionId: 's1' as Id<'sessions'>,
      fecha: '2026-12-14',
      fechaFin: 'x',
    });

    expect(await cola.drenar()).toBe(false);
    // El completar no se adelanta al feedback que falló.
    expect(llamadas).toStrictEqual(['create', 'feedback']);
    expect(persistida().map((o) => o.tipo)).toStrictEqual([
      'feedback',
      'completar',
    ]);

    fallarFeedback = false;
    expect(await cola.drenar()).toBe(true);
    expect(llamadas).toStrictEqual([
      'create',
      'feedback',
      'feedback',
      'complete',
    ]);
  });

  it('el feedback de un ejercicio aún sin crear se fusiona en su creación', async () => {
    mutation.mockRejectedValue(new Error('red'));
    const cola = crear();
    cola.encolarCrear(USER, payload(PE1));
    await cola.drenar();

    expect(
      cola.encolarFeedback(USER, PE1, undefined, {
        dolorEscala: 7,
        notaPaciente: 'duele',
      }),
    ).toBe(true);
    expect(cola.pendientes()).toBe(1);

    mutation.mockResolvedValue('exec-1');
    const creadas: string[] = [];
    cola.alCrear((pe, id) => creadas.push(`${pe}:${id}`));
    expect(await cola.drenar()).toBe(true);

    const enviado = mutation.mock.lastCall![1] as CrearPayload;
    expect(enviado.dolorEscala).toBe(7);
    expect(enviado.notaPaciente).toBe('duele');
    expect(creadas).toStrictEqual(['pe1:exec-1']);
  });

  it('el feedback fusionado mientras la creación viajaba no se pierde', async () => {
    let resolver!: (id: string) => void;
    mutation
      .mockReturnValueOnce(new Promise<string>((r) => (resolver = r)))
      .mockResolvedValueOnce('exec-1');
    const cola = crear();
    cola.encolarCrear(USER, payload(PE1));

    const drenado = cola.drenar();
    await Promise.resolve();
    cola.encolarFeedback(USER, PE1, undefined, { dolorEscala: 4 });
    resolver('exec-1');

    expect(await drenado).toBe(true);
    // Se reenvía la versión con feedback (create es idempotente en servidor).
    expect(mutation).toHaveBeenCalledTimes(2);
    expect((mutation.mock.lastCall![1] as CrearPayload).dolorEscala).toBe(4);
  });

  it('reencolar el mismo ejercicio no duplica la operación', () => {
    const cola = crear();
    cola.encolarCrear(USER, payload(PE1, 1_000));
    cola.encolarCrear(USER, payload(PE1, 2_000));
    expect(cola.pendientes()).toBe(1);
  });

  it('descarta lo que el servidor rechaza por antigüedad y lo cuenta', async () => {
    mutation.mockImplementation(async (_ref: unknown, args: CrearPayload) => {
      if (args.planExerciseId === PE1) {
        throw new ConvexError({ code: 'REGISTRO_CADUCADO', message: '48 h' });
      }
      return 'exec-2';
    });
    const cola = crear();
    cola.encolarCrear(USER, payload(PE1));
    cola.encolarCrear(USER, payload(PE2));

    expect(await cola.drenar()).toBe(true);
    expect(cola.descartados()).toBe(1);
    expect(cola.pendientes()).toBe(0);

    cola.olvidarDescartados();
    expect(cola.descartados()).toBe(0);
  });

  it('completar sin sessionId localiza la sesión por fecha y clínica', async () => {
    mutation.mockResolvedValue(null);
    query.mockResolvedValue([{ _id: 's-hoy' }]);
    const cola = crear();
    cola.encolarCompletar(USER, {
      fecha: '2026-12-14',
      clinicId: 'c1' as Id<'clinics'>,
      fechaFin: 'x',
      observacionesGenerales: 'bien',
    });

    expect(await cola.drenar()).toBe(true);
    expect(query.mock.lastCall![1]).toStrictEqual({
      fecha: '2026-12-14',
      clinicId: 'c1',
    });
    expect(mutation.mock.lastCall![1]).toEqual(
      expect.objectContaining({
        sessionId: 's-hoy',
        observacionesGenerales: 'bien',
      }),
    );
  });

  it('solo drena las operaciones del usuario actual', async () => {
    mutation.mockResolvedValue('exec');
    const cola = crear();
    cola.encolarCrear('otro', payload(PE1));
    cola.encolarCrear(USER, payload(PE2));

    expect(await cola.drenar()).toBe(true);
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(persistida().length).toBe(1);
  });

  it('drena sola al volver la red', async () => {
    mutation.mockResolvedValue('exec');
    const cola = crear();
    cola.encolarCrear(USER, payload(PE1));

    online.set(true);
    TestBed.tick();
    await cola.drenar();

    expect(mutation).toHaveBeenCalled();
    expect(cola.pendientes()).toBe(0);
  });
});
