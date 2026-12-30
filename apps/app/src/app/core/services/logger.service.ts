import { Injectable, isDevMode } from '@angular/core';
import { anotarBreadcrumb, capturarError } from '../telemetry/sentry';

/**
 * Wrapper sobre `console.*` con guard de `isDevMode()`.
 *
 * En producción todas las llamadas son no-op: evita pagar la serialización
 * de objetos a DevTools cuando un usuario abre la consola. En dev mantiene
 * el comportamiento original 1:1 (mismos args, misma signatura por nivel).
 *
 * Uso:
 *   private logger = inject(LoggerService);
 *   this.logger.error('[MiServicio] Error al cargar:', err);
 *
 * Telemetría: `error` se envía a Sentry y `warn` queda como breadcrumb del
 * siguiente evento, también en producción. Sin DSN (web o build sin
 * configurar) es un no-op. Ver `core/telemetry/sentry.ts`.
 */
@Injectable({ providedIn: 'root' })
export class LoggerService {
  private readonly enabled = isDevMode();

  log(...args: unknown[]): void {
    if (this.enabled) console.log(...args);
  }

  warn(...args: unknown[]): void {
    if (this.enabled) console.warn(...args);
    const mensaje = args.find((a): a is string => typeof a === 'string');
    if (mensaje) anotarBreadcrumb(mensaje);
  }

  error(...args: unknown[]): void {
    if (this.enabled) console.error(...args);
    const mensaje = args.find((a): a is string => typeof a === 'string');
    capturarError(
      args.find((a) => a instanceof Error),
      mensaje,
    );
  }

  info(...args: unknown[]): void {
    if (this.enabled) console.info(...args);
  }

  debug(...args: unknown[]): void {
    if (this.enabled) console.debug(...args);
  }
}
