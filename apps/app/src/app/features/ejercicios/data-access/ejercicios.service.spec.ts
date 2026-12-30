import { WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { EjerciciosService } from './ejercicios.service';
import { ConvexService } from '../../../core/convex/convex.service';
import { SessionService } from '../../../core/auth/services/session.service';

const PAGINA = 'exercises/queries:listExercisesPage';

const pagina = (nombre: string, total: number) => ({
  ejercicios: [
    { _id: nombre, nombreEjercicio: nombre, tipo: 'repeticiones' as const },
  ],
  total,
});

describe('EjerciciosService — catálogo por páginas', () => {
  let service: EjerciciosService;
  let argsPagina: () => unknown;
  let respuesta: WritableSignal<unknown>;
  let cargando: WritableSignal<boolean>;
  let error: WritableSignal<Error | null>;

  beforeEach(() => {
    respuesta = signal(undefined);
    cargando = signal(false);
    error = signal(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SessionService,
          useValue: { usuario: signal({ id: 'u1' }) },
        },
        {
          provide: ConvexService,
          useValue: {
            watchQuery: (
              query: FunctionReference<'query'>,
              argsFn: () => unknown,
            ) => {
              if (getFunctionName(query) !== PAGINA) {
                return {
                  value: signal(undefined),
                  isLoading: signal(false),
                  error: signal(null),
                };
              }
              argsPagina = argsFn;
              return { value: respuesta, isLoading: cargando, error };
            },
          },
        },
      ],
    });
    service = TestBed.inject(EjerciciosService);
  });

  const usar = () => {
    const bajas: (() => void)[] = [];
    service.usarCatalogo({
      onDestroy: (f: () => void) => bajas.push(f),
    } as never);
    return () => bajas.forEach((f) => f());
  };

  it('solo pide datos con la lista montada, y un minuto más', () => {
    vi.useFakeTimers();
    expect(argsPagina()).toBe('skip');
    // Aún no ha pedido nada: no puede pasar por una lista vacía.
    expect(service.listaEjerciciosRes.isLoading()).toBe(true);

    const salir = usar();
    expect(argsPagina()).toStrictEqual({
      search: undefined,
      categoryIds: [],
      soloFavoritos: false,
      sort: 'nombre',
      page: 1,
      pageSize: 24,
    });

    salir();
    vi.advanceTimersByTime(59_000);
    expect(argsPagina()).not.toBe('skip');
    vi.advanceTimersByTime(1_000);
    expect(argsPagina()).toBe('skip');
  });

  it('los filtros viajan en la petición y vuelven a la primera página', () => {
    usar();
    respuesta.set(pagina('a', 100));
    const cambios: [() => void, object][] = [
      [() => service.setBusqueda(' plancha '), { search: 'plancha' }],
      [
        () => service.setCategorias(['c1', 'c2']),
        { categoryIds: ['c1', 'c2'] },
      ],
      [() => service.toggleSoloFavoritos(), { soloFavoritos: true }],
      [() => service.setSort('-nombre'), { sort: '-nombre' }],
      [() => service.setPageSize(48), { pageSize: 48 }],
      [
        () => service.clearFilters(),
        { search: undefined, categoryIds: [], soloFavoritos: false },
      ],
    ];
    for (const [cambiar, esperado] of cambios) {
      service.goToPage(3);
      expect(argsPagina()).toMatchObject({ page: 3 });
      cambiar();
      expect(argsPagina()).toMatchObject({ ...esperado, page: 1 });
    }
  });

  it('mientras llega otra página conserva el total', () => {
    usar();
    respuesta.set(pagina('a', 50));
    expect(service.totalPages()).toBe(3);

    service.goToPage(2);
    respuesta.set(undefined);
    cargando.set(true);
    expect(service.listaEjerciciosRes.isLoading()).toBe(true);
    expect(service.ejercicios()).toEqual([]);
    expect(service.total()).toBe(50);
    expect(service.page()).toBe(2);

    // La lista ha encogido: el servidor manda la última que existe.
    respuesta.set(pagina('b', 10));
    cargando.set(false);
    expect(service.listaEjerciciosRes.isLoading()).toBe(false);
    expect(service.page()).toBe(1);
    expect(service.findInCacheById('b')?.nombre).toBe('b');
  });

  it('no sale del rango de páginas ni se queda cargando si falla', () => {
    usar();
    respuesta.set(pagina('a', 50));
    service.goToPage(9);
    expect(argsPagina()).toMatchObject({ page: 3 });
    service.goToPage(0);
    expect(argsPagina()).toMatchObject({ page: 1 });

    respuesta.set(undefined);
    error.set(new Error('red'));
    expect(service.listaEjerciciosRes.isLoading()).toBe(false);
  });
});
