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
  let bajas: jasmine.Spy[];
  let clientFake: {
    subscribeToConnectionState: jasmine.Spy;
    onUpdate: jasmine.Spy;
    setAuth: jasmine.Spy;
  };
  let service: ConvexService;

  beforeEach(() => {
    bajas = [];
    clientFake = {
      subscribeToConnectionState: jasmine
        .createSpy('subscribeToConnectionState')
        .and.returnValue(() => undefined),
      onUpdate: jasmine.createSpy('onUpdate').and.callFake(() => {
        const baja = jasmine.createSpy(`baja${bajas.length}`);
        bajas.push(baja);
        return baja;
      }),
      setAuth: jasmine.createSpy('setAuth'),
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
});

describe('ConvexService — watchPaginatedQuery', () => {
  let clientFake: {
    subscribeToConnectionState: jasmine.Spy;
    onPaginatedUpdate_experimental: jasmine.Spy;
    setAuth: jasmine.Spy;
  };
  let emitir: (r: unknown) => void;
  let baja: jasmine.Spy;
  let service: ConvexService;

  beforeEach(() => {
    baja = jasmine.createSpy('baja');
    clientFake = {
      subscribeToConnectionState: jasmine
        .createSpy('subscribeToConnectionState')
        .and.returnValue(() => undefined),
      onPaginatedUpdate_experimental: jasmine
        .createSpy('onPaginatedUpdate_experimental')
        .and.callFake(
          (_q: unknown, _a: unknown, _o: unknown, cb: (r: unknown) => void) => {
            emitir = cb;
            return baja;
          },
        ),
      setAuth: jasmine.createSpy('setAuth'),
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
      clientFake.onPaginatedUpdate_experimental.calls.mostRecent().args;
    expect(args).toEqual({ conversationId: 'c1' });
    expect(opts).toEqual({ initialNumItems: 50 });
    expect(r.status()).toBe('LoadingFirstPage');
    expect(r.loadMore(50)).toBeFalse();

    const loadMore = jasmine.createSpy('loadMore').and.returnValue(true);
    emitir({
      results: [{ _id: 'm2' }, { _id: 'm1' }],
      status: 'CanLoadMore',
      loadMore,
    });

    expect(r.results().length).toBe(2);
    expect(r.status()).toBe('CanLoadMore');
    expect(r.isLoading()).toBeFalse();
    expect(r.loadMore(50)).toBeTrue();
    expect(loadMore).toHaveBeenCalledOnceWith(50);

    hijo.destroy();
    expect(baja).toHaveBeenCalledTimes(1);
  });
});
