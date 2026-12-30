import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  type WritableSignal,
} from '@angular/core';
import { rawAssetUrl, videoUrl } from '../../../core/utils/asset-url';

import { Observable, from, of } from 'rxjs';
import { map } from 'rxjs/operators';
import type { FunctionReturnType } from 'convex/server';
import { ConvexService } from '../../../core/convex/convex.service';
import { SessionService } from '../../../core/auth/services/session.service';
import { LoggerService } from '../../../core/services/logger.service';
import { mapId } from '../../../shared/utils/convex-mappers';
import { api } from '../../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../../convex/_generated/dataModel';

import { Ejercicio, Categoria } from '../../../../types/global';

type EjercicioConvex = FunctionReturnType<
  typeof api.exercises.queries.listExercisesPage
>['ejercicios'][number];

export type OrdenEjercicios = 'nombre' | '-nombre';

@Injectable({ providedIn: 'root' })
export class EjerciciosService {
  private convex = inject(ConvexService);
  private sessionService = inject(SessionService);
  private logger = inject(LoggerService);

  // --- Filtros: son los argumentos de la petición ---
  readonly busqueda = signal('');
  readonly idsCategoriasSeleccionadas: WritableSignal<string[]> = signal([]);
  readonly sort = signal<OrdenEjercicios>('nombre');
  readonly pageSize = signal(24);

  // --- Favoritos (Convex IDs) ---
  readonly idsFavoritos: WritableSignal<Set<string>> = signal(new Set());
  readonly soloFavoritos: WritableSignal<boolean> = signal(false);
  readonly favoritoEnProceso: WritableSignal<string | null> = signal(null);

  // Suscripción a favoritos via Convex (devuelve Convex exercise IDs)
  private readonly favoritesQuery = this.convex.watchQuery(
    api.exercises.queries.listFavorites,
    () => {
      if (!this.sessionService.usuario()?.id) return 'skip' as const;
      return {};
    },
  );

  constructor() {
    effect(() => {
      const convexFavIds = this.favoritesQuery.value();
      if (!convexFavIds) return;
      this.idsFavoritos.set(new Set(convexFavIds));
    });
  }

  // ========= Convex: Suscripción a categorías =========
  private readonly categoriesQuery = this.convex.watchQuery(
    api.exercises.queries.listCategories,
    () => {
      if (!this.sessionService.usuario()?.id) return 'skip' as const;
      return {};
    },
  );

  readonly categoriasRes = {
    value: computed(() => {
      const raw = this.categoriesQuery.value();
      if (!raw) return [] as Categoria[];
      return raw.map((c: { _id: string; nombreCategoria: string }) => ({
        id: mapId(c),
        nombre: c.nombreCategoria,
      }));
    }),
    isLoading: this.categoriesQuery.isLoading,
    error: this.categoriesQuery.error,
    reload: () => {
      // No-op: la suscripción de Convex se actualiza sola.
    },
  };

  // ========= Convex: página visible del catálogo =========
  // El servidor filtra, ordena y pagina (D9 del plan `rendimiento`): cada
  // cambio de filtro o de página es una petición nueva de unos 13 KB. Solo se
  // mantiene suscrita mientras la lista está montada (`usarCatalogo`); al salir
  // se conserva un margen para que volver del detalle sea inmediato.
  private static readonly MARGEN_BAJA_MS = 60_000;
  private readonly pantallasCatalogo = signal(0);

  private readonly paginaPedida = signal(1);

  private readonly paginaQuery = this.convex.watchQuery(
    api.exercises.queries.listExercisesPage,
    () => {
      if (!this.sessionService.usuario()?.id) return 'skip' as const;
      if (this.pantallasCatalogo() === 0) return 'skip' as const;
      return {
        search: this.busqueda() || undefined,
        categoryIds: this.idsCategoriasSeleccionadas() as Id<'categories'>[],
        soloFavoritos: this.soloFavoritos(),
        sort: this.sort(),
        page: this.paginaPedida(),
        pageSize: this.pageSize(),
      };
    },
  );

  /**
   * Mantiene suscrita la página visible mientras viva el componente que llama
   * (en su contexto de inyección o pasando su `DestroyRef`).
   */
  usarCatalogo(destroyRef: DestroyRef = inject(DestroyRef)): void {
    this.pantallasCatalogo.update((n) => n + 1);
    destroyRef.onDestroy(() => {
      setTimeout(
        () => this.pantallasCatalogo.update((n) => Math.max(0, n - 1)),
        EjerciciosService.MARGEN_BAJA_MS,
      );
    });
  }

  readonly ejercicios = computed<Ejercicio[]>(() =>
    (this.paginaQuery.value()?.ejercicios ?? []).map((e) =>
      this.mapConvexToEjercicio(e),
    ),
  );

  /** Mientras llega una página nueva conserva el último total conocido. */
  readonly total = linkedSignal<number | undefined, number>({
    source: () => this.paginaQuery.value()?.total,
    computation: (total, previo) => total ?? previo?.value ?? 0,
  }).asReadonly();
  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.total() / this.pageSize())),
  );
  /** Si la lista encoge, el servidor devuelve la última página que exista. */
  readonly page = computed(() =>
    Math.min(this.paginaPedida(), this.totalPages()),
  );

  readonly hasActiveFilters = computed(
    () =>
      !!this.busqueda() ||
      this.idsCategoriasSeleccionadas().length > 0 ||
      this.soloFavoritos(),
  );

  readonly listaEjerciciosRes = {
    value: this.ejercicios,
    // Sin datos ni error también es cargar: la petición aún no ha salido.
    isLoading: computed(
      () =>
        this.paginaQuery.isLoading() ||
        (!this.paginaQuery.value() && !this.paginaQuery.error()),
    ),
    error: this.paginaQuery.error,
  };

  // ========= Detalle =========
  /** Solo lo encuentra si está en la página cargada. */
  findInCacheById(id: string): Ejercicio | undefined {
    return this.ejercicios().find((e) => e.id === id);
  }

  getEjercicioById$(id: string): Observable<Ejercicio> {
    const cached = this.findInCacheById(id);
    if (cached) return of(cached);

    return from(
      this.convex.query(api.exercises.queries.getExerciseById, {
        exerciseId: id as Id<'exercises'>,
      }),
    ).pipe(
      map((raw) => {
        if (!raw) throw new Error('Ejercicio no encontrado');
        return this.mapConvexToEjercicio(raw);
      }),
    );
  }

  reloadEjercicios() {
    // No-op: la suscripción de Convex se actualiza sola.
  }

  reloadCategorias() {
    // No-op: la suscripción de Convex se actualiza sola.
  }

  // ========= Acciones (mutadores de filtro) =========
  // Todos vuelven a la primera página: la actual puede no existir ya.
  setBusqueda(v: string) {
    this.busqueda.set(v.trim());
    this.paginaPedida.set(1);
  }

  setCategorias(ids: string[]) {
    this.idsCategoriasSeleccionadas.set(ids);
    this.paginaPedida.set(1);
  }

  clearFilters() {
    this.busqueda.set('');
    this.idsCategoriasSeleccionadas.set([]);
    this.soloFavoritos.set(false);
    this.paginaPedida.set(1);
  }

  setSort(s: OrdenEjercicios) {
    this.sort.set(s);
    this.paginaPedida.set(1);
  }

  setPageSize(n: number) {
    this.pageSize.set(n);
    this.paginaPedida.set(1);
  }

  goToPage(p: number) {
    this.paginaPedida.set(Math.min(Math.max(1, p), this.totalPages()));
  }

  // ========= Helper de assets (Cloudflare R2 vía assetUrl) =========
  getAssetUrl(id?: string) {
    return id ? `${rawAssetUrl(id)}` : '';
  }

  getVideoUrl(id?: string) {
    return id ? videoUrl(id) : '';
  }

  // ========= Favoritos (Convex) =========

  cargarFavoritos(): void {
    // No-op: los favoritos se cargan automáticamente vía watchQuery.
  }

  async toggleFavorito(idEjercicio: string): Promise<void> {
    this.favoritoEnProceso.set(idEjercicio);

    const esFavorito = this.idsFavoritos().has(idEjercicio);
    const nuevoSet = new Set(this.idsFavoritos());
    if (esFavorito) {
      nuevoSet.delete(idEjercicio);
    } else {
      nuevoSet.add(idEjercicio);
    }
    this.idsFavoritos.set(nuevoSet);

    try {
      await this.convex.mutation(api.exercises.mutations.toggleFavorite, {
        exerciseId: idEjercicio as Id<'exercises'>,
      });
    } catch (error) {
      this.logger.error('Error toggling favorito:', error);
      const revertSet = new Set(this.idsFavoritos());
      if (esFavorito) {
        revertSet.add(idEjercicio);
      } else {
        revertSet.delete(idEjercicio);
      }
      this.idsFavoritos.set(revertSet);
    } finally {
      this.favoritoEnProceso.set(null);
    }
  }

  esFavorito(idEjercicio: string): boolean {
    return this.idsFavoritos().has(idEjercicio);
  }

  toggleSoloFavoritos(): void {
    this.soloFavoritos.update((v) => !v);
    this.paginaPedida.set(1);
  }

  // ========= Mapper Convex → Ejercicio (dominio Angular) =========
  private mapConvexToEjercicio(raw: EjercicioConvex): Ejercicio {
    return {
      id: mapId(raw),
      nombre: raw.nombreEjercicio ?? '',
      descripcion: raw.descripcion ?? '',
      tipo: raw.tipo,
      seriesDefecto: raw.seriesDefecto,
      repeticionesDefecto: raw.repeticionesDefecto,
      duracionDefectoSeg: raw.duracionDefectoSeg,
      video: raw.video ?? '',
      portada: raw.portada ?? '',
      categoria: raw.categorias ?? [],
    };
  }
}
