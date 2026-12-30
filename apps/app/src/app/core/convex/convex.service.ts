import {
  Injectable,
  signal,
  inject,
  effect,
  untracked,
  DestroyRef,
  InjectionToken,
  Injector,
  computed,
  type Signal,
  type WritableSignal,
} from '@angular/core';
import { ConvexClient } from 'convex/browser';
import type { PaginationStatus } from 'convex/browser';
import type {
  FunctionReference,
  FunctionArgs,
  FunctionReturnType,
  PaginationOptions,
  PaginationResult,
} from 'convex/server';
import { convexToJson, type Value } from 'convex/values';
import { environment } from '../../../environments/environment';
import type { ConvexTokenResult } from '../auth/services/better-auth.service';
import { SubscriptionGateService } from '../billing/subscription-gate.service';

export interface ConvexQueryResult<T> {
  readonly value: Signal<T | undefined>;
  readonly isLoading: Signal<boolean>;
  readonly error: Signal<Error | null>;
}

/** Query pública cuyo último argumento es `paginationOpts`. */
export type PaginatedQueryReference = FunctionReference<
  'query',
  'public',
  { paginationOpts: PaginationOptions },
  PaginationResult<unknown>
>;
/** Args de una query paginada sin `paginationOpts` (los pone el cliente). */
export type PaginatedQueryArgs<Query extends PaginatedQueryReference> = Omit<
  FunctionArgs<Query>,
  'paginationOpts'
>;
export type PaginatedQueryItem<Query extends PaginatedQueryReference> =
  FunctionReturnType<Query>['page'][number];

/** Lo que entrega `onPaginatedUpdate_experimental` (no se exporta en `convex/browser`). */
interface PaginatedQueryResult<T> {
  results: T[];
  status: PaginationStatus;
  loadMore: (numItems: number) => boolean;
}

export interface ConvexPaginatedQueryResult<T> {
  /** Todas las páginas cargadas, en el orden de la query. */
  readonly results: Signal<T[]>;
  readonly status: Signal<PaginationStatus>;
  readonly isLoading: Signal<boolean>;
  readonly error: Signal<Error | null>;
  /** Pide `numItems` más. `false` si ya está cargando o no hay más. */
  loadMore(numItems: number): boolean;
}

export type ConvexTokenError = 'timeout' | 'network' | 'server-error';

/**
 * Error tipado lanzado por `query`/`mutation`/`action` cuando el cliente no
 * está autenticado y la llamada lo requería. Los callers pueden distinguirlo
 * de errores de servidor sin parsear strings.
 *
 *     try { await convex.query(...) }
 *     catch (err) {
 *       if (err instanceof NotAuthenticatedError) { ... }
 *     }
 */
export class NotAuthenticatedError extends Error {
  constructor(message = 'Cliente no autenticado para llamar a Convex') {
    super(message);
    this.name = 'NotAuthenticatedError';
  }
}

/**
 * Cliente de Convex que usa `ConvexService`. Es un token para que los specs
 * puedan sustituirlo por uno falso sin abrir un WebSocket real.
 */
export const CONVEX_CLIENT = new InjectionToken<ConvexClient>('CONVEX_CLIENT', {
  providedIn: 'root',
  factory: () => new ConvexClient(environment.CONVEX_URL),
});

/**
 * Mismos argumentos por contenido. Los `argsFn` devuelven un objeto nuevo cada
 * vez que cambia un signal que leen, aunque el resultado sea idéntico.
 */
function mismosArgs(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === 'skip' || b === 'skip') return false;
  return (
    JSON.stringify(convexToJson(a as Value)) ===
    JSON.stringify(convexToJson(b as Value))
  );
}

// Timeout por defecto al esperar a que el cliente reciba token. Coincide con
// el timeout de `getConvexToken` para que ambos caduquen juntos y el caller
// reciba un único error.
const WAIT_FOR_AUTH_DEFAULT_MS = 8000;

@Injectable({ providedIn: 'root' })
export class ConvexService {
  private client = inject(CONVEX_CLIENT);
  private destroyRef = inject(DestroyRef);
  private injector = inject(Injector);

  // Espejo de `ConnectionState.isWebSocketConnected` del cliente Convex.
  // Antes solo pasaba a true en el primer onUpdate y nunca volvía a false,
  // así que la app no podía distinguir "WebSocket caído" de "sin datos".
  // Consumidores: OfflineBannerComponent (estado "Reconectando…").
  readonly isConnected = signal(false);
  // true una vez el WebSocket ha llegado a "ready" al menos una vez: evita
  // avisar de desconexión durante el arranque.
  readonly hasEverConnected = signal(false);

  // Espejo reactivo del estado de auth en el cliente Convex. setAuth lo pone a
  // true solo tras un token válido; clearAuth a false. watchQuery lo lee
  // dentro de su effect para pausar automáticamente cualquier suscripción
  // autenticada cuando el usuario hace logout o el token falla, sin que cada
  // servicio tenga que recordar añadir un guard manual.
  private _isAuthenticated = signal(false);
  readonly isAuthenticated = this._isAuthenticated.asReadonly();

  /**
   * Cambia con cada `setAuth`, es decir, con cada identidad. Al empezar o
   * terminar una impersonación `isAuthenticated` no se mueve y muchas queries
   * no llevan el usuario en sus args: sin esto seguirían enseñando los datos
   * de la identidad anterior.
   */
  private readonly identidad = signal(0);

  // Funciones de baja de las `watchQuery` autenticadas vivas.
  private readonly bajasAutenticadas = new Set<() => void>();

  // Refleja el último error recuperable al obtener token (timeout/network/5xx).
  // null cuando la auth está OK o cuando el fallo es por sesión real inválida.
  private _tokenError = signal<ConvexTokenError | null>(null);
  readonly tokenError = this._tokenError.asReadonly();

  constructor() {
    const unsubscribeState = this.client.subscribeToConnectionState((state) => {
      this.isConnected.set(state.isWebSocketConnected);
      if (state.hasEverConnected) this.hasEverConnected.set(true);
    });
    this.destroyRef.onDestroy(unsubscribeState);
  }

  /**
   * Configura el proveedor de token para Convex. Dispara una primera
   * resolución para que `isAuthenticated`/`tokenError` reflejen el estado real
   * antes de que las queries empiecen a engancharse. Devuelve el primer
   * resultado para que el caller pueda reaccionar (ej. mostrar pantalla de
   * error si fue 504).
   */
  async setAuth(
    tokenFn: () => Promise<ConvexTokenResult>,
  ): Promise<ConvexTokenResult> {
    const firstResult = await tokenFn();
    this.applyAuthResult(firstResult);
    this.identidad.update((n) => n + 1);

    // El primer resultado se cachea para que el cliente Convex no haga otro
    // fetch redundante en cuanto se le pase el callback. En llamadas
    // posteriores (refresh del JWT cuando caduca), reintentamos con backoff
    // para tragar fallos cortos de red antes de propagar tokenError al UI.
    let firstConsumed = false;
    this.client.setAuth(async () => {
      if (!firstConsumed) {
        firstConsumed = true;
        return firstResult.ok ? firstResult.token : null;
      }
      const result = await this.refreshTokenWithRetry(tokenFn);
      this.applyAuthResult(result);
      return result.ok ? result.token : null;
    });

    return firstResult;
  }

  /**
   * Limpia la autenticación pasando un token nulo.
   */
  clearAuth(): void {
    // Baja inmediata de las suscripciones autenticadas: el effect de cada
    // `watchQuery` también lo haría al ver `isAuthenticated` a false, pero solo
    // en el siguiente flush de effects.
    for (const darDeBaja of this.bajasAutenticadas) darDeBaja();
    this.client.setAuth(async () => null);
    this._isAuthenticated.set(false);
    this._tokenError.set(null);
  }

  /**
   * Resetea el error de token. Lo usa el flujo de "Reintentar" antes de
   * disparar de nuevo `setAuth`, para que el overlay desaparezca aunque la
   * resolución se demore o falle de nuevo (el UI vuelve a poder reaccionar
   * limpio).
   */
  resetTokenError(): void {
    this._tokenError.set(null);
  }

  private async refreshTokenWithRetry(
    tokenFn: () => Promise<ConvexTokenResult>,
  ): Promise<ConvexTokenResult> {
    // Reintentos con backoff: 0 ms (primer intento), 500 ms, 1500 ms. Solo
    // se reintentan fallos recuperables (timeout/network/server-error). Si la
    // sesión es realmente inválida (unauthorized/no-session) salimos
    // inmediatamente para no enmascarar el problema real.
    const delays = [0, 500, 1500];
    let lastResult: ConvexTokenResult = { ok: false, reason: 'network' };
    for (const delay of delays) {
      if (delay > 0) {
        await new Promise<void>((res) => setTimeout(res, delay));
      }
      const result = await tokenFn();
      if (result.ok) return result;
      if (result.reason === 'unauthorized' || result.reason === 'no-session') {
        return result;
      }
      lastResult = result;
    }
    return lastResult;
  }

  private applyAuthResult(result: ConvexTokenResult): void {
    if (result.ok) {
      this._isAuthenticated.set(true);
      this._tokenError.set(null);
      return;
    }
    this._isAuthenticated.set(false);
    if (
      result.reason === 'timeout' ||
      result.reason === 'network' ||
      result.reason === 'server-error'
    ) {
      this._tokenError.set(result.reason);
    } else {
      this._tokenError.set(null);
    }
  }

  /**
   * Crea una suscripción reactiva a un query de Convex.
   * Se re-suscribe automáticamente cuando cambia el contenido de los args que
   * devuelve argsFn (que cambien sus señales sin cambiar los args no cuenta).
   * Pasar 'skip' como retorno de argsFn para pausar la suscripción.
   *
   * **Auth gate**: por defecto la suscripción se pausa automáticamente cuando
   * `isAuthenticated()` es false (logout o sesión sin restaurar). Esto evita
   * que cualquier query autenticada se dispare con token nulo y reciba un
   * error "No autenticado" en consola. Cuando el usuario vuelve a iniciar
   * sesión la suscripción se reactiva sin recarga. Pasar
   * `{ requireAuth: false }` en options para queries explícitamente públicas.
   * Mientras espera a la sesión, `isLoading` es true; con 'skip', false.
   *
   * Si se invoca fuera de un constructor o injection context,
   * pasar { injector } en options.
   */
  watchQuery<Query extends FunctionReference<'query'>>(
    query: Query,
    argsFn: () => FunctionArgs<Query> | 'skip',
    options?: { injector?: Injector; requireAuth?: boolean },
  ): ConvexQueryResult<FunctionReturnType<Query>> {
    return this.watch<FunctionArgs<Query>, FunctionReturnType<Query>>(
      argsFn,
      (args, onValue, onError) =>
        this.client.onUpdate(query, args, onValue, onError),
      options,
    );
  }

  /**
   * Suscripción reactiva a una query paginada (`paginationOpts` en sus args,
   * `PaginationResult` como respuesta). Pide `initialNumItems` y acumula las
   * páginas que se vayan pidiendo con `loadMore`; todas siguen siendo
   * reactivas. `argsFn` devuelve los args SIN `paginationOpts`; al cambiar,
   * la paginación vuelve a empezar desde la primera página.
   *
   * Usa `onPaginatedUpdate_experimental` del cliente de Convex, que gestiona
   * el troceo y la unión de páginas como `usePaginatedQuery` de React. Mismo
   * auth gate y mismo ciclo de vida que `watchQuery`.
   */
  watchPaginatedQuery<Query extends PaginatedQueryReference>(
    query: Query,
    argsFn: () => PaginatedQueryArgs<Query> | 'skip',
    options: {
      initialNumItems: number;
      injector?: Injector;
      requireAuth?: boolean;
    },
  ): ConvexPaginatedQueryResult<PaginatedQueryItem<Query>> {
    let loadMoreActual: ((numItems: number) => boolean) | null = null;
    const base = this.watch<
      PaginatedQueryArgs<Query>,
      PaginatedQueryResult<PaginatedQueryItem<Query>>
    >(
      argsFn,
      (args, onValue, onError) => {
        loadMoreActual = null;
        return this.client.onPaginatedUpdate_experimental(
          query,
          args as FunctionArgs<Query>,
          { initialNumItems: options.initialNumItems },
          (result) => {
            const r = result as unknown as PaginatedQueryResult<
              PaginatedQueryItem<Query>
            >;
            loadMoreActual = r.loadMore;
            onValue(r);
          },
          onError,
        );
      },
      options,
    );

    const results = computed(() => base.value()?.results ?? []);
    const status = computed<PaginationStatus>(
      () => base.value()?.status ?? 'LoadingFirstPage',
    );
    return {
      results,
      status,
      isLoading: base.isLoading,
      error: base.error,
      loadMore: (numItems: number) => loadMoreActual?.(numItems) ?? false,
    };
  }

  /**
   * Núcleo común de `watchQuery`/`watchPaginatedQuery`: re-suscribe al
   * cambiar los args o el estado de auth y da de baja al destruir el contexto
   * de quien llama.
   */
  private watch<Args, Value>(
    argsFn: () => Args | 'skip',
    subscribe: (
      args: Args,
      onValue: (v: Value) => void,
      onError: (e: Error) => void,
    ) => () => void,
    options?: { injector?: Injector; requireAuth?: boolean },
  ): ConvexQueryResult<Value> {
    const value: WritableSignal<Value | undefined> = signal(undefined);
    const isLoading = signal(true);
    const error = signal<Error | null>(null);

    const requireAuth = options?.requireAuth !== false;
    let currentUnsubscribe: (() => void) | null = null;
    const darDeBaja = (): void => {
      currentUnsubscribe?.();
      currentUnsubscribe = null;
    };
    if (requireAuth) this.bajasAutenticadas.add(darDeBaja);

    // Al arrancar, el usuario llega dos veces (caché local y servidor): sin
    // comparar por contenido, cada query se pedía dos veces y se vaciaba entre
    // medias.
    const args = computed<Args | 'skip'>(argsFn, { equal: mismosArgs });

    const effectRef = effect(
      (onCleanup) => {
        // Lectura reactiva: cuando el estado de auth cambia el effect re-corre
        // y desuscribe (logout) o re-suscribe (login) automáticamente.
        const authed = requireAuth ? this._isAuthenticated() : true;
        if (requireAuth) this.identidad();
        const currentArgs = args();

        untracked(() => {
          // Limpiar suscripción anterior
          darDeBaja();

          if (currentArgs === 'skip') {
            isLoading.set(false);
            value.set(undefined);
            return;
          }

          // Hay algo que pedir, pero el token aún no ha llegado: con el usuario
          // en caché la pantalla se monta antes. Darlo por cargado enseñaba
          // "sin plan" o ceros hasta que empezaba la petición.
          if (!authed) {
            isLoading.set(true);
            value.set(undefined);
            return;
          }

          // M-10: al cambiar de args (p.ej. cambio de clínica activa) reseteamos
          // el valor para no mostrar durante la re-suscripción los datos de la
          // clínica/suscripción anterior (flash de estado ajeno).
          value.set(undefined);
          isLoading.set(true);

          currentUnsubscribe = subscribe(
            currentArgs,
            (result: Value) => {
              value.set(result);
              isLoading.set(false);
              error.set(null);
            },
            // M-9: propagar el error de la query. Antes no se pasaba callback y
            // la señal `error` nunca se poblaba → spinner infinito y la rama de
            // error de los componentes quedaba muerta.
            (err: Error) => {
              error.set(err);
              isLoading.set(false);
            },
          );
        });

        // Se ejecuta antes de cada re-ejecución y al destruir el effect, que
        // Angular ata al contexto de quien llama (o a `options.injector`).
        onCleanup(darDeBaja);
      },
      { injector: options?.injector },
    );

    // La baja va al `DestroyRef` del contexto de quien llama: el del propio
    // servicio es raíz y no se destruye nunca, así que un componente que se
    // destruía dejaba su suscripción de Convex viva.
    const destroyRef =
      options?.injector?.get(DestroyRef, null) ??
      inject(DestroyRef, { optional: true }) ??
      this.destroyRef;
    destroyRef.onDestroy(() => {
      darDeBaja();
      this.bajasAutenticadas.delete(darDeBaja);
      effectRef.destroy();
    });

    return {
      value: value.asReadonly(),
      isLoading: isLoading.asReadonly(),
      error: error.asReadonly(),
    };
  }

  /**
   * Espera a que `isAuthenticated()` pase a true. Resuelve `true` cuando llegue,
   * o `false` si no llega antes de `timeoutMs`. Idempotente: si ya está
   * autenticado, resuelve inmediatamente.
   *
   * Se usa como gate antes de `query`/`mutation`/`action` para evitar que
   * llamadas autenticadas se disparen con token nulo durante un arranque en
   * curso o un refresh en flight. Implementado con `effect` reactivo + timer
   * para limpiarse correctamente en cualquier resolución.
   */
  async waitForAuth(
    timeoutMs: number = WAIT_FOR_AUTH_DEFAULT_MS,
  ): Promise<boolean> {
    if (this._isAuthenticated()) return true;

    return new Promise<boolean>((resolve) => {
      let resolved = false;
      let effectRef: { destroy: () => void } | null = null;

      const timer = setTimeout(() => {
        if (resolved) return;
        resolved = true;
        effectRef?.destroy();
        resolve(false);
      }, timeoutMs);

      effectRef = effect(
        () => {
          if (!this._isAuthenticated()) return;
          if (resolved) return;
          resolved = true;
          clearTimeout(timer);
          // Destrucción diferida: si lo destruimos sincronamente dentro del
          // primer run del propio effect, Angular se queja del ciclo.
          queueMicrotask(() => effectRef?.destroy());
          resolve(true);
        },
        { injector: this.injector },
      );
    });
  }

  /**
   * Ejecuta una mutation de Convex.
   *
   * Por defecto requiere autenticación y espera hasta `timeoutMs` (8 s) a que
   * el cliente esté autenticado antes de disparar la llamada. Si tras el
   * timeout sigue sin auth, lanza `NotAuthenticatedError`. Para mutations
   * explícitamente públicas (registro, recuperación de password), pasar
   * `{ requireAuth: false }`.
   */
  async mutation<Mutation extends FunctionReference<'mutation'>>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>,
    options?: { requireAuth?: boolean; timeoutMs?: number },
  ): Promise<FunctionReturnType<Mutation>> {
    await this.ensureAuthForCall(options);
    try {
      return await this.client.mutation(mutation, args);
    } catch (err) {
      this.maybeHandleSubscriptionGate(err);
      throw err;
    }
  }

  /**
   * Ejecuta una action de Convex (side-effects como email, PDF). Mismo gate
   * que `mutation`. Para actions públicas (`auth.actions.register`,
   * `auth.actions.requestPasswordReset`) pasar `{ requireAuth: false }`.
   */
  async action<Action extends FunctionReference<'action'>>(
    action: Action,
    args: FunctionArgs<Action>,
    options?: { requireAuth?: boolean; timeoutMs?: number },
  ): Promise<FunctionReturnType<Action>> {
    await this.ensureAuthForCall(options);
    try {
      return await this.client.action(action, args);
    } catch (err) {
      this.maybeHandleSubscriptionGate(err);
      throw err;
    }
  }

  /**
   * Query one-shot (sin suscripción, para datos que no necesitan tiempo real).
   * Mismo gate que `mutation`/`action`.
   */
  async query<Query extends FunctionReference<'query'>>(
    query: Query,
    args: FunctionArgs<Query>,
    options?: { requireAuth?: boolean; timeoutMs?: number },
  ): Promise<FunctionReturnType<Query>> {
    await this.ensureAuthForCall(options);
    return this.client.query(query, args);
  }

  private async ensureAuthForCall(options?: {
    requireAuth?: boolean;
    timeoutMs?: number;
  }): Promise<void> {
    const requireAuth = options?.requireAuth !== false;
    if (!requireAuth) return;
    const ok = await this.waitForAuth(options?.timeoutMs);
    if (!ok) throw new NotAuthenticatedError();
  }

  // Resolución lazy del gate para evitar referencias circulares en arranque y
  // permitir que el service sea opcional en tests/setups sin Router/Dialog.
  private maybeHandleSubscriptionGate(err: unknown): void {
    try {
      const gate = this.injector.get(SubscriptionGateService);
      gate.handle(err);
    } catch {
      // Si el inyector no resuelve el gate (entorno de tests, arranque),
      // ignoramos silenciosamente — el caller seguirá viendo el throw.
    }
  }
}
