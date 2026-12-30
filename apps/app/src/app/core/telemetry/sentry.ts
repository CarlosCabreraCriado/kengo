import { ErrorHandler, Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import type { Breadcrumb, Event } from '@sentry/capacitor';
import { environment as env } from '../../../environments/environment';
import { parseChromiumVersion } from '../utils/chromium-version';

/**
 * Telemetría de fallos con Sentry (región UE), solo en las apps nativas.
 *
 * Nace de un caso de Android (Huawei) en el que la app se cerraba y no
 * teníamos forma de saber por qué. `@sentry/capacitor` cubre a la vez:
 * - errores JS/Angular;
 * - fallos nativos Java/NDK y ANR, con el SDK de Android que enlaza el plugin.
 *   Funciona también en móviles sin servicios de Google, al contrario que
 *   Crashlytics.
 * - las caídas de la WebView que gestiona MainActivity.
 *
 * Privacidad (datos de salud):
 * - sin PII por defecto;
 * - sin Session Replay ni trazas;
 * - sin query strings en URLs (los enlaces mágicos llevan el token en `?t=`);
 * - sin breadcrumbs de consola.
 *
 * Sentry figura como encargado del tratamiento en la política de privacidad
 * (`@kengo/legal`).
 *
 * El SDK se carga con import dinámico para que el bundle web no pague su peso.
 * Sin `SENTRY_DSN` (por defecto) todo esto es un no-op.
 */
type SentryCapacitor = typeof import('@sentry/capacitor');

let sentry: SentryCapacitor | null = null;

export async function initSentry(): Promise<void> {
  if (!env.SENTRY_DSN || !Capacitor.isNativePlatform()) return;
  try {
    const [cap, ng] = await Promise.all([
      import('@sentry/capacitor'),
      import('@sentry/angular'),
    ]);
    cap.init(
      {
        dsn: env.SENTRY_DSN,
        release: `kengo-app@${env.APP_VERSION}`,
        environment: env.production ? 'production' : 'development',
        sendDefaultPii: false,
        initialScope: {
          tags: {
            'webview.chromium': String(
              parseChromiumVersion(navigator.userAgent) ?? 'n/a',
            ),
          },
        },
        beforeSend: limpiarEvento,
        beforeBreadcrumb: limpiarBreadcrumb,
      },
      ng.init,
    );
    sentry = cap;
  } catch {
    // La telemetría nunca debe impedir que arranque la app.
  }
}

export function capturarError(err: unknown, mensaje?: string): void {
  if (!sentry) return;
  if (err instanceof Error) {
    sentry.captureException(err, mensaje ? { extra: { mensaje } } : undefined);
  } else if (mensaje) {
    sentry.captureMessage(mensaje, 'error');
  }
}

export function anotarBreadcrumb(mensaje: string): void {
  sentry?.addBreadcrumb({
    category: 'app',
    level: 'warning',
    message: mensaje,
  });
}

/** ErrorHandler global: manda a Sentry y mantiene el log por consola de Angular. */
@Injectable()
export class SentryErrorHandler extends ErrorHandler {
  override handleError(error: unknown): void {
    capturarError(error);
    super.handleError(error);
  }
}

export function sinQuery(url: string | undefined): string | undefined {
  if (!url) return url;
  const i = url.search(/[?#]/);
  return i === -1 ? url : url.slice(0, i);
}

function limpiarEvento<T extends Event>(event: T): T {
  if (event.request) {
    event.request = { url: sinQuery(event.request.url) };
  }
  delete event.user;
  return event;
}

function limpiarBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category === 'console') return null;
  if (crumb.data) {
    for (const k of ['url', 'from', 'to']) {
      const v = crumb.data[k];
      if (typeof v === 'string') crumb.data[k] = sinQuery(v);
    }
  }
  return crumb;
}
