import {
  Injectable,
  computed,
  inject,
  signal,
  type Signal,
} from '@angular/core';
import { ConvexService } from '../convex/convex.service';
import { SessionService } from '../auth/services/session.service';
import { ClinicaActivaService } from '../auth/services/clinica-activa.service';
import { ExternalBrowserService } from '../services/external-browser.service';
import { PlatformService } from '../services/platform.service';
import { LoggerService } from '../services/logger.service';
import { ToastService } from '../../shared/services/toast/toast.service';
import { api } from '../../../../../../convex/_generated/api';
import type { ClinicSubscription, PlanVariante } from '@kengo/shared-models';

const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Estado reactivo de la suscripción de la clínica activa.
 *
 * Resuelve la suscripción de la **clínica activa** (`ClinicaActivaService`)
 * para cualquier miembro facturable (`fisio` o `admin`). Esto permite que los
 * fisios no-admin también vean el estado de bloqueo en la UI: la regla
 * multiclínica dice que la clínica activa manda, así que cualquiera que
 * trabaje en ella necesita conocer su estado. Las acciones que mutan billing
 * (Checkout, Portal, cancel/reactivar) siguen restringidas al owner — el
 * payload incluye `esOwner` para esa decisión.
 */
@Injectable({ providedIn: 'root' })
export class SubscriptionService {
  private readonly convex = inject(ConvexService);
  private readonly session = inject(SessionService);
  private readonly clinicaActiva = inject(ClinicaActivaService);
  private readonly toast = inject(ToastService);
  private readonly externalBrowser = inject(ExternalBrowserService);
  private readonly platform = inject(PlatformService);
  private readonly logger = inject(LoggerService);

  private get returnTo(): 'native' | 'web' {
    return this.platform.isNative() ? 'native' : 'web';
  }

  /**
   * `true` en builds nativos (iOS/Android): las políticas de las stores
   * (Play Billing / Apple 3.1.1) impiden ofrecer el checkout/portal de
   * Stripe en la app. La UI de decisiones de compra se oculta y se
   * sustituye por mensajes de gestión desde la versión web.
   */
  public readonly pagosSoloWeb = computed(() => this.platform.isNative());

  /**
   * Defensa en profundidad para los métodos que compran o modifican el
   * cobro: no-op con toast si algún CTA se cuela en un build nativo.
   */
  private bloqueadoEnNativo(): boolean {
    if (!this.platform.isNative()) return false;
    this.toast.info(
      'Los pagos y cambios de plan se gestionan desde la versión web de Kengo',
    );
    return true;
  }

  /**
   * ID de la clínica activa cuando el usuario es miembro facturable
   * (`fisio` o `admin`). `null` en cualquier otro caso (sin clínica activa,
   * o solo paciente en ella).
   */
  public readonly clinicIdActiva = computed<string | null>(() => {
    const id = this.clinicaActiva.selectedClinicaId();
    if (!id) return null;
    const m = this.session.misclinicas().find((c) => c.clinicId === id);
    return m?.puesto === 'admin' || m?.puesto === 'fisio' ? id : null;
  });

  /**
   * `true` cuando el usuario es admin en la clínica activa. Úsalo en las CTAs
   * que mutan billing/team (Stripe Checkout, Portal, transferOwnership).
   */
  public readonly esAdminEnClinicaActiva = computed<boolean>(() => {
    const id = this.clinicaActiva.selectedClinicaId();
    if (!id) return false;
    const m = this.session.misclinicas().find((c) => c.clinicId === id);
    return m?.puesto === 'admin';
  });

  private readonly query = this.convex.watchQuery(
    api.billing.queries.getMyClinicSubscription,
    () => {
      const id = this.clinicIdActiva();
      return id ? { clinicId: id as never } : 'skip';
    },
  );

  public readonly suscripcion: Signal<ClinicSubscription | undefined> = this
    .query.value as Signal<ClinicSubscription | undefined>;
  public readonly loading = this.query.isLoading;
  public readonly error = this.query.error;

  public readonly enTrial = computed(
    () => this.suscripcion()?.estado === 'trialing',
  );

  /**
   * La tarjeta que cobraba se retiró (por su titular) con la suscripción
   * viva: el owner debe añadir otra antes del próximo cobro.
   */
  public readonly metodoPagoPendiente = computed(
    () => this.suscripcion()?.metodoPagoPendienteDesde !== undefined,
  );
  public readonly metodoPagoPendienteDesde = computed(
    () => this.suscripcion()?.metodoPagoPendienteDesde,
  );
  public readonly metodoPagoRetiradoPorNombre = computed(
    () => this.suscripcion()?.metodoPagoRetiradoPorNombre ?? null,
  );
  /** Tarjeta activa y quién la aportó; `null` si no hay ninguna viva. */
  public readonly metodoPagoActivo = computed(
    () => this.suscripcion()?.metodoPagoActivo ?? null,
  );

  /**
   * Días de CALENDARIO restantes de trial en la zona horaria local (B-1). Se
   * comparan medianoches locales, no ventanas de 24 h: si el trial acaba hoy a
   * las 23:00, muestra 0 ("hoy"), no 1. `0` = termina hoy o ya venció.
   */
  public readonly diasRestantesTrial = computed<number>(() => {
    const sub = this.suscripcion();
    if (!sub?.trialEnd) return 0;
    const fin = new Date(sub.trialEnd);
    const ahora = new Date();
    const finMedianoche = new Date(
      fin.getFullYear(),
      fin.getMonth(),
      fin.getDate(),
    ).getTime();
    const hoyMedianoche = new Date(
      ahora.getFullYear(),
      ahora.getMonth(),
      ahora.getDate(),
    ).getTime();
    return Math.max(0, Math.round((finMedianoche - hoyMedianoche) / DIA_MS));
  });

  public readonly enPeriodoGracia = computed(() => {
    const sub = this.suscripcion();
    if (!sub) return false;
    return (
      sub.estado === 'past_due' &&
      typeof sub.graceUntil === 'number' &&
      sub.graceUntil > Date.now()
    );
  });

  /**
   * `true` si el usuario autenticado es el propietario de la clínica activa.
   * Solo el owner puede ejecutar acciones de billing (Checkout, Portal,
   * cancelar, reactivar, ver facturas). Los demás admins ven la pantalla
   * en modo read-only.
   */
  public readonly esOwnerDeClinicaActiva = computed<boolean>(
    () => this.suscripcion()?.esOwner === true,
  );

  /** Nombre del owner (para el mensaje "El responsable es {nombre}"). */
  public readonly ownerNombre = computed<string | null>(
    () => this.suscripcion()?.ownerNombre ?? null,
  );

  /** Nombre de la clínica activa, leído del payload de billing. */
  public readonly clinicaNombre = computed<string>(
    () => this.suscripcion()?.clinicaNombre ?? '',
  );

  /**
   * Veredicto de bloqueo calculado en el servidor (espejo de
   * `billingPermiteOperar`): cubre unpaid/canceled/incomplete y past_due con
   * gracia agotada, sin la ambigüedad del `none` (sin fila = permisivo). Se
   * lee directo del payload en vez de rederivarlo en el cliente.
   */
  public readonly bloqueada = computed(
    () => this.suscripcion()?.bloqueada === true,
  );

  public readonly cancelaAlFinDelPeriodo = computed(
    () => this.suscripcion()?.cancelAtPeriodEnd === true,
  );

  /** Variante de pricing activa ("base" con cap de pacientes | "ilimitada"). */
  public readonly variante = computed<PlanVariante>(
    () => this.suscripcion()?.variante ?? 'base',
  );

  public readonly esIlimitada = computed(() => this.variante() === 'ilimitada');

  /** Cap de pacientes vinculados; `null` = sin cap (ilimitada o enterprise). */
  public readonly limitePacientes = computed<number | null>(
    () => this.suscripcion()?.limitePacientes ?? null,
  );

  public readonly pacientesVinculados = computed<number>(
    () => this.suscripcion()?.pacientesVinculados ?? 0,
  );

  /** `true` cuando la variante base ya no admite vincular más pacientes. */
  public readonly capPacientesAlcanzado = computed<boolean>(() => {
    const limite = this.limitePacientes();
    return limite !== null && this.pacientesVinculados() >= limite;
  });

  /**
   * `true` mientras una acción de billing (checkout/portal/cancelar/reactivar)
   * está en vuelo. Evita el doble click que crearía dos Checkout sessions o
   * dos actions concurrentes (H-10). Se cablea a `[loading]`/`[disabled]` de
   * los CTAs.
   */
  private readonly _accionEnCurso = signal(false);
  public readonly accionEnCurso = this._accionEnCurso.asReadonly();

  /**
   * Inicia Checkout de Stripe y redirige al usuario. `variante` solo se envía
   * desde los estados pre-checkout (none/canceled/incomplete), donde el
   * segmented de la pantalla permite elegir base vs ilimitado; en modo setup
   * (trialing) el backend la ignoraría.
   */
  async iniciarCheckout(
    clinicId: string,
    variante?: PlanVariante,
  ): Promise<void> {
    if (this.bloqueadoEnNativo()) return;
    if (this._accionEnCurso()) return;
    this._accionEnCurso.set(true);
    try {
      const { url } = await this.convex.action(
        api.billing.actions.createCheckoutSession,
        {
          clinicId: clinicId as never,
          returnTo: this.returnTo,
          ...(variante ? { variante } : {}),
        },
      );
      await this.externalBrowser.redirect(url);
    } catch (err) {
      const code = (err as { data?: { code?: string } })?.data?.code;
      if (code === 'PACIENTES_EXCEDEN_LIMITE') {
        const data = (
          err as { data?: { limite?: number; pacientesActuales?: number } }
        ).data;
        this.toast.error(
          `No puedes contratar el plan base: tienes ${data?.pacientesActuales ?? '?'} pacientes y el límite es ${data?.limite ?? '?'}`,
        );
      } else if (code === 'SUSCRIPCION_A_MEDIDA') {
        // Contrato a medida fuera del trial: el plan se gestiona con ventas,
        // no con un Checkout nuevo.
        this.toast.error(
          'Tu clínica tiene un contrato a medida: escríbenos para cambiarlo',
        );
      } else {
        this.logger.error('[SubscriptionService] checkout', err);
        this.toast.error('No se pudo iniciar el proceso de pago');
      }
    } finally {
      this._accionEnCurso.set(false);
    }
  }

  /** Abre el Customer Portal de Stripe (gestión de pago, cancelación, facturas). */
  async abrirPortal(clinicId: string): Promise<void> {
    if (this.bloqueadoEnNativo()) return;
    if (this._accionEnCurso()) return;
    this._accionEnCurso.set(true);
    try {
      const { url } = await this.convex.action(
        api.billing.actions.createCustomerPortalSession,
        { clinicId: clinicId as never, returnTo: this.returnTo },
      );
      await this.externalBrowser.redirect(url);
    } catch (err) {
      this.logger.error('[SubscriptionService] portal', err);
      this.toast.error('No se pudo abrir el portal de gestión');
    } finally {
      this._accionEnCurso.set(false);
    }
  }

  /** Cancela la suscripción al final del período actual. */
  async cancelar(clinicId: string): Promise<void> {
    if (this._accionEnCurso()) return;
    this._accionEnCurso.set(true);
    try {
      await this.convex.action(api.billing.actions.cancelSubscription, {
        clinicId: clinicId as never,
        atPeriodEnd: true,
      });
      this.toast.success('La suscripción se cancelará al final del período');
    } catch (err) {
      this.logger.error('[SubscriptionService] cancelar', err);
      this.toast.error('No se pudo cancelar la suscripción');
    } finally {
      this._accionEnCurso.set(false);
    }
  }

  /** Reactiva una suscripción marcada para cancelarse al final del período. */
  async reactivar(clinicId: string): Promise<void> {
    if (this.bloqueadoEnNativo()) return;
    if (this._accionEnCurso()) return;
    this._accionEnCurso.set(true);
    try {
      await this.convex.action(api.billing.actions.reactivateSubscription, {
        clinicId: clinicId as never,
      });
      this.toast.success('Suscripción reactivada');
    } catch (err) {
      this.logger.error('[SubscriptionService] reactivar', err);
      this.toast.error('No se pudo reactivar la suscripción');
    } finally {
      this._accionEnCurso.set(false);
    }
  }

  /**
   * Cambia la variante de pricing ("base" ↔ "ilimitada"). Owner-only en el
   * backend. Devuelve `true` si el cambio se aplicó.
   */
  async cambiarVariante(
    clinicId: string,
    variante: PlanVariante,
  ): Promise<boolean> {
    if (this.bloqueadoEnNativo()) return false;
    if (this._accionEnCurso()) return false;
    this._accionEnCurso.set(true);
    try {
      await this.convex.action(api.billing.actions.setPlanVariante, {
        clinicId: clinicId as never,
        variante,
      });
      this.toast.success(
        variante === 'ilimitada'
          ? 'Tu plan ahora incluye pacientes ilimitados'
          : 'Has vuelto al plan base',
      );
      return true;
    } catch (err) {
      const code = (err as { data?: { code?: string } })?.data?.code;
      if (code === 'PACIENTES_EXCEDEN_LIMITE') {
        const data = (
          err as { data?: { limite?: number; pacientesActuales?: number } }
        ).data;
        this.toast.error(
          `No puedes volver al plan base: tienes ${data?.pacientesActuales ?? '?'} pacientes y el límite es ${data?.limite ?? '?'}`,
        );
      } else {
        this.logger.error('[SubscriptionService] cambiarVariante', err);
        this.toast.error('No se pudo cambiar el plan');
      }
      return false;
    } finally {
      this._accionEnCurso.set(false);
    }
  }

  /** Envía solicitud de contacto al equipo de ventas (caso +9 fisios). */
  async contactarVentas(
    clinicId: string,
    mensaje: string,
    telefono?: string,
  ): Promise<boolean> {
    try {
      await this.convex.action(api.billing.actions.contactarVentas, {
        clinicId: clinicId as never,
        mensaje,
        telefono,
      });
      this.toast.success('Hemos enviado tu solicitud al equipo de ventas');
      return true;
    } catch (err) {
      this.logger.error('[SubscriptionService] contactarVentas', err);
      this.toast.error('No se pudo enviar la solicitud');
      return false;
    }
  }
}
