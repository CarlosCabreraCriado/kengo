import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import {
  EnvironmentInjector,
  createEnvironmentInjector,
  runInInjectionContext,
  signal,
} from '@angular/core';

import { CONVEX_CLIENT, ConvexService } from './convex.service';
import { api } from '../../../../../../convex/_generated/api';

describe('ConvexService — watchQuery', () => {
  let bajas: Mock[];
  let clientFake: {
    subscribeToConnectionState: Mock;
    onUpdate: Mock;
    setAuth: Mock;
  };
  let service: ConvexService;

  beforeEach(() => {
    bajas = [];
    clientFake = {
      subscribeToConnectionState: vi.fn().mockReturnValue(() => undefined),
      onUpdate: vi.fn().mockImplementation(() => {
        const baja = vi.fn();
        bajas.push(baja);
        return baja;
      }),
      setAuth: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: CONVEX_CLIENT, useValue: clientFake }],
    });
    service = TestBed.inject(ConvexService);
  });

  /** Contexto de inyección propio, como el de un componente que se destruye. */
  function contextoHijo(): EnvironmentInjector {
    return createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  }

  it('se da de baja al destruir el contexto que la creó', () => {
    const hijo = contextoHijo();
    runInInjectionContext(hijo, () =>
      service.watchQuery(api.users.queries.me, () => ({}), {
        requireAuth: false,
      }),
    );
    TestBed.tick();
    expect(clientFake.onUpdate).toHaveBeenCalledTimes(1);
    expect(bajas[0]).not.toHaveBeenCalled();

    hijo.destroy();

    expect(bajas[0]).toHaveBeenCalledTimes(1);
  });

  it('se da de baja al destruir el injector pasado en options', () => {
    const hijo = contextoHijo();
    service.watchQuery(api.users.queries.me, () => ({}), {
      requireAuth: false,
      injector: hijo,
    });
    TestBed.tick();

    hijo.destroy();

    expect(bajas[0]).toHaveBeenCalledTimes(1);
  });

  it('cambia de suscripción al cambiar los args sin dejar la anterior viva', () => {
    const hijo = contextoHijo();
    const args = signal<{ x: number }>({ x: 1 });
    runInInjectionContext(hijo, () =>
      service.watchQuery(
        api.users.queries.me,
        () => args() as unknown as Record<string, never>,
        { requireAuth: false },
      ),
    );
    TestBed.tick();
    args.set({ x: 2 });
    TestBed.tick();

    expect(clientFake.onUpdate).toHaveBeenCalledTimes(2);
    expect(bajas[0]).toHaveBeenCalledTimes(1);
    expect(bajas[1]).not.toHaveBeenCalled();

    hijo.destroy();
    expect(bajas[1]).toHaveBeenCalledTimes(1);
  });

  it('cancela de inmediato las suscripciones autenticadas al cerrar sesión', async () => {
    await service.setAuth(() => Promise.resolve({ ok: true, token: 't' }));
    const hijo = contextoHijo();
    runInInjectionContext(hijo, () => {
      service.watchQuery(api.users.queries.me, () => ({}));
      service.watchQuery(api.users.queries.me, () => ({}), {
        requireAuth: false,
      });
    });
    TestBed.tick();
    expect(clientFake.onUpdate).toHaveBeenCalledTimes(2);

    service.clearAuth();

    // Sin esperar al siguiente flush de effects.
    expect(bajas[0]).toHaveBeenCalledTimes(1);
    expect(bajas[1]).not.toHaveBeenCalled();

    hijo.destroy();
    expect(bajas[0]).toHaveBeenCalledTimes(1);
    expect(bajas[1]).toHaveBeenCalledTimes(1);
  });

  it('mientras no hay token sigue cargando, y con «skip» no', async () => {
    // Con el usuario en caché la pantalla se monta antes de que haya sesión.
    const usuario = signal<string | null>('u1');
    const r = TestBed.runInInjectionContext(() =>
      service.watchQuery(api.users.queries.getById, () =>
        usuario() ? { userId: usuario() as never } : 'skip',
      ),
    );
    TestBed.tick();
    expect(clientFake.onUpdate).not.toHaveBeenCalled();
    expect(r.isLoading()).toBe(true);

    await service.setAuth(() => Promise.resolve({ ok: true, token: 't' }));
    TestBed.tick();
    const [, , alLlegar] = clientFake.onUpdate.mock.lastCall!;
    alLlegar({ _id: 'u1' });
    expect(r.isLoading()).toBe(false);

    // Cierre de sesión: no hay nada que pedir.
    service.clearAuth();
    usuario.set(null);
    TestBed.tick();
    expect(r.isLoading()).toBe(false);
    expect(r.value()).toBeUndefined();
  });

  it('no vuelve a suscribirse si los args son otro objeto con el mismo contenido', () => {
    // El usuario llega dos veces al arrancar: de la caché local y del servidor.
    const usuario = signal({ id: 'u1' });
    const r = TestBed.runInInjectionContext(() =>
      service.watchQuery(
        api.users.queries.getById,
        () => ({ userId: usuario().id as never }),
        { requireAuth: false },
      ),
    );
    TestBed.tick();
    const [, , alLlegar] = clientFake.onUpdate.mock.lastCall!;
    alLlegar({ _id: 'u1' });

    usuario.set({ id: 'u1' });
    TestBed.tick();

    expect(clientFake.onUpdate).toHaveBeenCalledTimes(1);
    expect(bajas[0]).not.toHaveBeenCalled();
    expect(r.value()).toStrictEqual({ _id: 'u1' });
  });

  it('al cambiar de identidad vacía los datos y se suscribe de nuevo, con los mismos args', async () => {
    const tokenDe = (token: string) => () =>
      Promise.resolve({ ok: true as const, token });
    await service.setAuth(tokenDe('tecnico'));
    const r = TestBed.runInInjectionContext(() =>
      service.watchQuery(api.clinics.queries.myClinicsList, () => ({})),
    );
    TestBed.tick();
    const [, , alLlegar] = clientFake.onUpdate.mock.lastCall!;
    alLlegar([{ _id: 'clinica-del-tecnico' }]);
    expect(r.value()).toBeDefined();

    // Impersonar: `isAuthenticated` sigue a true todo el rato.
    await service.setAuth(tokenDe('impersonado'));
    TestBed.tick();

    expect(bajas[0]).toHaveBeenCalledTimes(1);
    expect(clientFake.onUpdate).toHaveBeenCalledTimes(2);
    expect(r.value()).toBeUndefined();
  });
});

describe('ConvexService — watchPaginatedQuery', () => {
  let clientFake: {
    subscribeToConnectionState: Mock;
    onPaginatedUpdate_experimental: Mock;
    setAuth: Mock;
  };
  let emitir: (r: unknown) => void;
  let baja: Mock;
  let service: ConvexService;

  beforeEach(() => {
    baja = vi.fn();
    clientFake = {
      subscribeToConnectionState: vi.fn().mockReturnValue(() => undefined),
      onPaginatedUpdate_experimental: vi
        .fn()
        .mockImplementation(
          (_q: unknown, _a: unknown, _o: unknown, cb: (r: unknown) => void) => {
            emitir = cb;
            return baja;
          },
        ),
      setAuth: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: CONVEX_CLIENT, useValue: clientFake }],
    });
    service = TestBed.inject(ConvexService);
  });

  it('pide una sola página inicial y expone resultados, estado y loadMore', () => {
    const hijo = createEnvironmentInjector(
      [],
      TestBed.inject(EnvironmentInjector),
    );
    const r = runInInjectionContext(hijo, () =>
      service.watchPaginatedQuery(
        api.conversations.queries.listMessagesPaginated,
        () => ({ conversationId: 'c1' as never }),
        { initialNumItems: 50, requireAuth: false },
      ),
    );
    TestBed.tick();

    expect(clientFake.onPaginatedUpdate_experimental).toHaveBeenCalledTimes(1);
    const [, args, opts] =
      clientFake.onPaginatedUpdate_experimental.mock.lastCall!;
    expect(args).toStrictEqual({ conversationId: 'c1' });
    expect(opts).toStrictEqual({ initialNumItems: 50 });
    expect(r.status()).toBe('LoadingFirstPage');
    expect(r.loadMore(50)).toBe(false);

    const loadMore = vi.fn().mockReturnValue(true);
    emitir({
      results: [{ _id: 'm2' }, { _id: 'm1' }],
      status: 'CanLoadMore',
      loadMore,
    });

    expect(r.results().length).toBe(2);
    expect(r.status()).toBe('CanLoadMore');
    expect(r.isLoading()).toBe(false);
    expect(r.loadMore(50)).toBe(true);
    expect(loadMore).toHaveBeenCalledExactlyOnceWith(50);

    hijo.destroy();
    expect(baja).toHaveBeenCalledTimes(1);
  });
});
