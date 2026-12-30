import { inject, Injectable, signal } from '@angular/core';
import { api } from '../../../../../../convex/_generated/api';
import { getDeviceTz } from '../../shared/utils/date-tz.util';
import { ConvexService } from '../convex/convex.service';
import { LoggerService } from './logger.service';

/**
 * Zona horaria del dispositivo del usuario.
 *
 * El "día" de un paciente (sessions, executions, rollups, racha) se define
 * por su TZ IANA persistida en `users.timezone` (backend). Este servicio:
 *  - Detecta la TZ del dispositivo (`Intl.resolvedOptions().timeZone`).
 *  - La sincroniza al backend (`users.syncTimezone`) al cargar el usuario y en
 *    cada resume nativo, solo si difiere de la guardada (viajes, ajustes).
 *
 * El backend deriva la fecha de cada escritura por su cuenta con la TZ
 * persistida — la sincronización solo mantiene ese dato fresco.
 */
@Injectable({ providedIn: 'root' })
export class TimezoneService {
  private readonly convex = inject(ConvexService);
  private readonly logger = inject(LoggerService);

  private readonly _deviceTz = signal<string>(getDeviceTz());
  /** TZ IANA del dispositivo, validada; fallback `Europe/Madrid`. */
  readonly deviceTz = this._deviceTz.asReadonly();

  /** TZ que consta en el backend para el usuario actual (evita re-syncs). */
  private lastSyncedTz: string | null = null;

  /** Re-detecta la TZ: puede haber cambiado con la app en background. */
  detectar(): string {
    const tz = getDeviceTz();
    this._deviceTz.set(tz);
    return tz;
  }

  /**
   * Re-detecta la TZ y la sincroniza al backend si es distinta de la guardada.
   * `guardada` es la que trae el usuario recién cargado (`null` si no tiene);
   * sin ella se compara con la última conocida. Best-effort: nunca lanza (no
   * debe romper el arranque ni el resume).
   *
   * No llamar durante una impersonación: guardaría la TZ del técnico en la
   * cuenta del usuario, y de ella depende su "día".
   */
  async syncWithBackend(guardada?: string | null): Promise<void> {
    if (guardada !== undefined) this.lastSyncedTz = guardada;
    const tz = this.detectar();
    if (tz === this.lastSyncedTz) return;

    try {
      const result = await this.convex.mutation(
        api.users.mutations.syncTimezone,
        { timezone: tz },
      );
      if (result?.accepted) {
        this.lastSyncedTz = tz;
      } else {
        this.logger.warn(`[Timezone] backend rechazó la TZ: ${tz}`);
      }
    } catch (err) {
      this.logger.warn('[Timezone] sync falló (se reintentará):', err);
    }
  }
}
