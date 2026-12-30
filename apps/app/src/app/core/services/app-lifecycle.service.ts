import { inject, Injectable, signal } from '@angular/core';
import { App as CapacitorApp } from '@capacitor/app';
import { AuthService } from '../auth/services/auth.service';
import { AssetHostService } from './asset-host.service';
import { SessionService } from '../auth/services/session.service';
import { ConvexService } from '../convex/convex.service';
import { LoggerService } from './logger.service';
import { PlatformService } from './platform.service';
import { PushNotificationService } from './push-notification.service';
import { TimezoneService } from './timezone.service';

/**
 * Ciclo de vida nativo (resume/pause). Sin esto, al volver de background la
 * app no limpia el badge de notificaciones, el overlay de error de conexión
 * exige un tap manual aunque la red haya vuelto, y tras una suspensión larga
 * se muestran datos rancios hasta que Convex resincroniza por su cuenta.
 *
 * NO fuerza reconexión del WebSocket ni refresh del token: ConvexClient
 * reconecta solo y el token se refresca on-demand con retry (convex.service).
 *
 * Solo nativo; AppComponent lo inicializa en `configurarPlataformaNativa()`.
 */
@Injectable({ providedIn: 'root' })
export class AppLifecycleService {
  private readonly platform = inject(PlatformService);
  private readonly logger = inject(LoggerService);
  private readonly authService = inject(AuthService);
  private readonly sessionService = inject(SessionService);
  private readonly convexService = inject(ConvexService);
  private readonly pushNotifications = inject(PushNotificationService);
  private readonly timezone = inject(TimezoneService);
  private readonly assetHost = inject(AssetHostService);

  /** Tras una pausa más larga que esto, se refrescan los datos del usuario. */
  private static readonly REFRESH_TRAS_PAUSA_MS = 30 * 60 * 1000;

  private lastPause = 0;

  private readonly _resumeTick = signal(0);
  /** Se incrementa en cada resume nativo. Consumidores: MensajesService
   *  (re-marcar leído el hilo abierto) y BadgeSyncService (invalidar la dedup
   *  del badge). En web nunca cambia: los listeners solo se registran en
   *  nativo, y la reactividad de Convex cubre ese caso. */
  readonly resumeTick = this._resumeTick.asReadonly();

  init(): void {
    if (!this.platform.isNative()) return;

    void CapacitorApp.addListener('pause', () => {
      this.lastPause = Date.now();
    });

    void CapacitorApp.addListener('resume', () => this.onResume());
  }

  private onResume(): void {
    this._resumeTick.update((v) => v + 1);

    // El usuario acaba de abrir la app: las notificaciones pendientes ya no
    // aportan (las verá dentro). Best-effort, no bloquea.
    void this.pushNotifications.clearBadge();

    // La app puede haber estado en background durante todo un partido (o al
    // revés): re-sondear el host de assets sin esperar al timer periódico.
    void this.assetHost.probe();

    // Touch del registro push: recupera a usuarios que quedaron sin token por
    // un fallo previo (carrera APNs, red) y refresca `lastSeenAt`. También
    // resincroniza el estado de permiso por si lo cambiaron en Ajustes del
    // sistema mientras la app estaba en background. Best-effort.
    if (this.sessionService.isLoggedIn()) {
      void this.pushNotifications.refreshPermissionState();
      void this.pushNotifications.init();
      // La TZ del dispositivo puede haber cambiado en background (viaje,
      // ajustes). Solo re-sincroniza si difiere de la última enviada, y nunca
      // la del técnico sobre la cuenta que está impersonando.
      if (this.sessionService.estaImpersonando()) this.timezone.detectar();
      else void this.timezone.syncWithBackend();
    }

    // Si quedó visible el overlay de error de conexión, reintentar
    // automáticamente — lo habitual es que la red haya vuelto mientras la
    // app estaba en background.
    if (
      this.sessionService.errorConexion() ||
      this.convexService.tokenError()
    ) {
      void this.authService
        .reintentarConexion()
        .catch((err) =>
          this.logger.warn('[Lifecycle] reintento en resume falló:', err),
        );
      return;
    }

    // Suspensión larga con sesión activa: refrescar el usuario (rol, clínica,
    // suscripción pueden haber cambiado). Las queries reactivas de Convex se
    // rehidratan solas al reconectar el WebSocket.
    const pausaLarga =
      this.lastPause > 0 &&
      Date.now() - this.lastPause > AppLifecycleService.REFRESH_TRAS_PAUSA_MS;
    if (pausaLarga && this.sessionService.isLoggedIn()) {
      void this.sessionService
        .cargarMiUsuario()
        .catch((err) =>
          this.logger.warn(
            '[Lifecycle] refresh de usuario en resume falló:',
            err,
          ),
        );
    }
  }
}
