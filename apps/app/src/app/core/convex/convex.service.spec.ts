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
