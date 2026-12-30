import { Injectable, inject } from '@angular/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Device } from '@capacitor/device';
import { ToastService } from '../../shared/services/toast';
import { environment as env } from '../../../environments/environment';
import { LoggerService } from './logger.service';
import { PlatformService } from './platform.service';
import { parseChromiumVersion } from '../utils/chromium-version';

export { parseChromiumVersion };

/**
 * Por debajo de esta versión de Chromium la app funciona, pero se ve peor:
 * Tailwind v4 usa `oklch()` y `color-mix()`, que llegan en Chromium 111, para
 * la paleta y los colores con opacidad. Por debajo de 99 ni siquiera arranca:
 * lo corta el script de `index.html`.
 */
export const CHROMIUM_RECOMENDADO = 111;

const CLAVE_AVISO = 'kengo:webview-aviso-mostrado';

export interface DiagnosticoDispositivo {
  appVersion: string;
  appBuild: string | null;
  fabricante: string | null;
  modelo: string | null;
  sistema: string | null;
  chromium: number | null;
  userAgent: string;
}

/**
 * Compatibilidad de la WebView y datos de diagnóstico para soporte.
 *
 * Nace de un caso de una clínica con un Huawei sin servicios de Google: su
 * WebView iba varias versiones de Chromium por detrás y la app no hacía
 * scroll. Este servicio avisa al usuario cuando su WebView es antigua y
 * reúne los datos que soporte necesita (modelo, sistema, Chromium) para que
 * se puedan copiar desde el perfil.
 */
@Injectable({ providedIn: 'root' })
export class WebviewCompatService {
  private readonly platform = inject(PlatformService);
  private readonly toast = inject(ToastService);
  private readonly logger = inject(LoggerService);

  readonly chromium = parseChromiumVersion(navigator.userAgent);

  /**
   * Avisa, una vez por sesión de la app, si la WebView de Android es más
   * antigua de lo recomendado. No bloquea nada: el usuario puede seguir.
   */
  avisarSiDesactualizada(): void {
    if (!this.platform.isAndroid()) return;
    if (this.chromium === null || this.chromium >= CHROMIUM_RECOMENDADO) return;

    try {
      if (sessionStorage.getItem(CLAVE_AVISO)) return;
      sessionStorage.setItem(CLAVE_AVISO, '1');
    } catch {
      // Sin sessionStorage avisamos igualmente; como mucho, una vez por arranque.
    }

    this.logger.warn(
      `[WebView] Chromium ${this.chromium} < ${CHROMIUM_RECOMENDADO}`,
    );
    this.toast.warning(
      'El navegador del sistema de tu móvil está desactualizado y la app puede verse mal. ' +
        'Actualiza «WebView» desde AppGallery (Huawei) o Google Play.',
      { duration: 10000 },
    );
  }

  async diagnostico(): Promise<DiagnosticoDispositivo> {
    const base: DiagnosticoDispositivo = {
      appVersion: env.APP_VERSION,
      appBuild: null,
      fabricante: null,
      modelo: null,
      sistema: null,
      chromium: this.chromium,
      userAgent: navigator.userAgent,
    };
    if (!this.platform.isNative()) return base;

    try {
      const [app, device] = await Promise.all([
        CapacitorApp.getInfo(),
        Device.getInfo(),
      ]);
      return {
        ...base,
        appVersion: app.version,
        appBuild: app.build,
        fabricante: device.manufacturer,
        modelo: device.model,
        sistema: `${device.operatingSystem} ${device.osVersion}`,
      };
    } catch (err) {
      this.logger.warn('[WebView] No se pudo leer el diagnóstico nativo:', err);
      return base;
    }
  }

  /** Texto plano para pegar en un mensaje a soporte. */
  formatear(d: DiagnosticoDispositivo): string {
    return [
      `Kengo ${d.appVersion}${d.appBuild ? ` (${d.appBuild})` : ''}`,
      d.fabricante || d.modelo
        ? `Dispositivo: ${[d.fabricante, d.modelo].filter(Boolean).join(' ')}`
        : null,
      d.sistema ? `Sistema: ${d.sistema}` : null,
      `Chromium: ${d.chromium ?? 'desconocido'}`,
      `UA: ${d.userAgent}`,
    ]
      .filter(Boolean)
      .join('\n');
  }
}
