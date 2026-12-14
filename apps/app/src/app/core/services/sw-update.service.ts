import { DestroyRef, Injectable, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs/operators';

import { ToastService } from '../../shared/services/toast/toast.service';
import { LoggerService } from './logger.service';

/**
 * Avisa en la web de que hay una versión nueva descargada por el service
 * worker y recarga al aceptarla.
 *
 * Sin esto, el SW sirve la versión cacheada hasta que se cierran todas las
 * pestañas, y un usuario que deja la app abierta se queda en la versión vieja
 * (con funciones de Convex que ya han cambiado de firma).
 *
 * Inerte en nativo y en desarrollo: ahí el SW está desactivado
 * (`provideServiceWorker` en `app.config.ts`) y `isEnabled` es `false`.
 */
@Injectable({ providedIn: 'root' })
export class SwUpdateService {
  private readonly swUpdate = inject(SwUpdate);
  private readonly toast = inject(ToastService);
  private readonly logger = inject(LoggerService);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  init(): void {
    if (!this.swUpdate.isEnabled) return;

    this.swUpdate.versionUpdates
      .pipe(
        filter((e): e is VersionReadyEvent => e.type === 'VERSION_READY'),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.avisarVersionNueva());

    // El SW no puede servir la versión cacheada (p. ej. se borró un chunk del
    // servidor tras un deploy): la única salida es recargar.
    this.swUpdate.unrecoverable
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((e) => {
        this.logger.error('[sw-update] Estado irrecuperable:', e.reason);
        this.document.location.reload();
      });
  }

  private avisarVersionNueva(): void {
    // Si llega otra versión antes de recargar, ToastService deduplica el
    // aviso idéntico y la recarga activa la última.
    this.toast.info('Hay una versión nueva de Kengo.', {
      duration: 0,
      action: {
        label: 'Actualizar',
        callback: () => void this.actualizar(),
      },
    });
  }

  private async actualizar(): Promise<void> {
    try {
      await this.swUpdate.activateUpdate();
    } catch (e) {
      this.logger.warn('[sw-update] activateUpdate falló; se recarga igual', e);
    }
    this.document.location.reload();
  }
}
