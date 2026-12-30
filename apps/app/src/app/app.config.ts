import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  isDevMode,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import {
  provideRouter,
  RouteReuseStrategy,
  withPreloading,
} from '@angular/router';
import { routes } from './app.routes';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { provideHttpClient, withFetch } from '@angular/common/http';
import { provideServiceWorker } from '@angular/service-worker';
import { IMAGE_LOADER } from '@angular/common';
import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';

// Core imports
import { CustomRouteReuseStrategy, provideConvex } from './core';
import { SessionPreloadStrategy } from './core/config/session-preload.strategy';
import { isCapacitorNativePlatform } from './core/services/platform.service';
import { kengoImageLoader } from './core/utils/image-loader';
import { SESSION_RESETTABLES } from './core/auth/session-resettable';
import { AssetHostService } from './core/services/asset-host.service';
import { SwUpdateService } from './core/services/sw-update.service';
import { BadgeSyncService } from './core/services/badge-sync.service';
import { PushNotificationService } from './core/services/push-notification.service';
import { MensajesService } from './features/mensajes/data-access/mensajes.service';
import { PlanBuilderService } from './features/planes/data-access/plan-builder.service';
import { RutinaBuilderService } from './features/rutinas/data-access/rutina-builder.service';
import { ToastService } from './shared/services/toast/toast.service';
import { SentryErrorHandler } from './core/telemetry/sentry';

export const appConfig: ApplicationConfig = {
  providers: [
    // Agrupa en un solo ciclo de detección los eventos que llegan en el mismo
    // frame (p. ej. el click y el touchend de un mismo gesto en móvil).
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withPreloading(SessionPreloadStrategy)),
    provideHttpClient(withFetch()),
    provideAnimationsAsync(), // Still needed for CDK animations
    // Errores no capturados → Sentry (no-op sin DSN). Ver core/telemetry/sentry.ts.
    { provide: ErrorHandler, useClass: SentryErrorHandler },
    { provide: RouteReuseStrategy, useClass: CustomRouteReuseStrategy },
    { provide: IMAGE_LOADER, useValue: kengoImageLoader },
    // Diálogos sin la API Popover del navegador: pintados en el «top layer»
    // taparían los toasts y connection-error, que se apilan con --z-toast y
    // --z-critical (styles.css).
    { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
    // Sonda no bloqueante del host de assets: conmuta a media.kengoapp.com
    // cuando el operador bloquea Cloudflare (partidos de LaLiga).
    provideAppInitializer(() => inject(AssetHostService).init()),
    ...provideConvex(),
    provideServiceWorker('ngsw-worker.js', {
      // Deshabilitado en native: el SW interfiere con WKWebView (capacitor://) y
      // el bridge nativo. La caché en native la gestiona el packager.
      enabled: !isDevMode() && !isCapacitorNativePlatform(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    // Aviso «Hay una versión nueva» en la web (inerte en nativo y en dev).
    provideAppInitializer(() => inject(SwUpdateService).init()),
    // Servicios singleton que mantienen estado de sesión y deben purgarse
    // al hacer logout (SessionService.limpiar() recorre el multi-provide).
    {
      provide: SESSION_RESETTABLES,
      useExisting: PlanBuilderService,
      multi: true,
    },
    {
      provide: SESSION_RESETTABLES,
      useExisting: RutinaBuilderService,
      multi: true,
    },
    // Los toasts pendientes del usuario anterior no deben sobrevivir al logout.
    { provide: SESSION_RESETTABLES, useExisting: ToastService, multi: true },
    // La conversación seleccionada y la búsqueda no deben sobrevivir al
    // logout: alimentan el effect de markAsRead del chat.
    { provide: SESSION_RESETTABLES, useExisting: MensajesService, multi: true },
    // Push/badge: cubre cierres de sesión que no pasan por AuthService.logout
    // (sesión zombie en el arranque). En el logout normal duplica parte del
    // teardown; todo idempotente.
    {
      provide: SESSION_RESETTABLES,
      useExisting: PushNotificationService,
      multi: true,
    },
    {
      provide: SESSION_RESETTABLES,
      useExisting: BadgeSyncService,
      multi: true,
    },
  ],
};
