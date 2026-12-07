import {
  Component,
  OnInit,
  OnDestroy,
  computed,
  inject,
  signal,
  effect,
  DestroyRef,
  ElementRef,
  ViewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { rawAssetUrl } from '../../../../../core/utils/asset-url';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';

// Servicios
import { SessionService } from '../../../../../core/auth/services/session.service';
import { EmailVerificationService } from '../../../../../core/auth/services/email-verification.service';
import { ConvexService } from '../../../../../core/convex/convex.service';
import { StorageService } from '../../../../../core/services/storage.service';
import { DialogService } from '../../../../../shared/services/dialog';
import { ToastService } from '../../../../../shared/services/toast';
import { AuthService } from '../../../../../core/auth/services/auth.service';
import { PushNotificationService } from '../../../../../core/services/push-notification.service';
import { PlatformService } from '../../../../../core/services/platform.service';
import { ClipboardService } from '../../../../../core/services/clipboard.service';
import { WebviewCompatService } from '../../../../../core/services/webview-compat.service';
import { PaymentMethodsService } from '../../../../../core/billing/payment-methods.service';

// Types
import { Usuario } from '../../../../../../types/global';
import type { MetodoDePagoAportado } from '@kengo/shared-models';
import { LEGAL_DOC_ORDER, LEGAL_DOCS, type LegalDocId } from '@kengo/legal';
// Solo el tipo: el componente del diálogo se sigue cargando de forma
// diferida con import() dentro de eliminarCuenta().
import type { EliminarCuentaConfirmacion } from './eliminar-cuenta/eliminar-cuenta-dialog.component';

import { api } from '../../../../../../../../../convex/_generated/api';
import { environment as env } from '../../../../../../environments/environment';
import {
  useResponsive,
  emailRequired,
  passwordRequired,
  postalCodeOptional,
} from '../../../../../shared';

// V2 components
import {
  Ui2AvatarComponent,
  Ui2BigTitleComponent,
  Ui2ButtonComponent,
  Ui2CardComponent,
  Ui2IconBadgeComponent,
  Ui2InputComponent,
  Ui2ListRowComponent,
  Ui2PillComponent,
  Ui2SectionComponent,
  Ui2SpinnerComponent,
  Ui2ToggleRowComponent,
} from '../../../../../shared/ui-v2';
import { PageLoaderService } from '../../../../../core/services/page-loader.service';
import { LoggerService } from '../../../../../core/services/logger.service';

/**
 * Presentación de cada documento legal en la lista de perfil. El título vive
 * en `@kengo/legal`; aquí solo el icono y el subtítulo, que son propios de
 * esta pantalla.
 */
const PERFIL_LEGAL_ICONS: Record<LegalDocId, { icon: string; sub: string }> = {
  privacidad: { icon: 'policy', sub: 'Cómo protegemos tus datos' },
  terminos: { icon: 'gavel', sub: 'Condiciones de uso del servicio' },
  cookies: { icon: 'cookie', sub: 'Almacenamiento en tu dispositivo' },
  'aviso-legal': { icon: 'balance', sub: 'Titularidad y datos de la empresa' },
};

@Component({
  selector: 'app-perfil',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    Ui2AvatarComponent,
    Ui2BigTitleComponent,
    Ui2ButtonComponent,
    Ui2CardComponent,
    Ui2IconBadgeComponent,
    Ui2InputComponent,
    Ui2ListRowComponent,
    Ui2PillComponent,
    Ui2SectionComponent,
    Ui2SpinnerComponent,
    Ui2ToggleRowComponent,
  ],
  templateUrl: './perfil.component.html',
  styleUrl: './perfil.component.css',
})
export class PerfilComponent implements OnInit, OnDestroy {
  private sessionService = inject(SessionService);
  private emailVerificationService = inject(EmailVerificationService);
  private convex = inject(ConvexService);
  private storage = inject(StorageService);
  private fb = inject(FormBuilder);
  private destroyRef = inject(DestroyRef);
  private pageLoader = inject(PageLoaderService);
  private dialogService = inject(DialogService);
  private readonly paymentMethods = inject(PaymentMethodsService);
  private logger = inject(LoggerService);
  private pushNotifications = inject(PushNotificationService);
  private platform = inject(PlatformService);
  private authService = inject(AuthService);
  private toast = inject(ToastService);
  private clipboard = inject(ClipboardService);
  private webviewCompat = inject(WebviewCompatService);
  private readonly PAGE_LOADER_KEY = 'perfil';

  /**
   * True en nativo cuando el usuario ha denegado el permiso de notificaciones
   * en los ajustes del sistema. Los toggles de preferencias siguen funcionando
   * (son server-side), pero sin permiso del sistema no llegará ninguna push.
   */
  readonly notifPermisoDenegado = computed(
    () =>
      this.platform.isNative() &&
      this.pushNotifications.permissionState() === 'denied',
  );

  /** Datos críticos: usuario disponible. */
  readonly pageReady = computed(() => this.sessionService.usuario() !== null);

  isMobile = useResponsive().esMobile;

  @ViewChild('fileInput') fileInput!: ElementRef<HTMLInputElement>;

  // === SECTION TOGGLE STATES ===
  public personalExpanded = signal(true);
  public securityExpanded = signal(false);
  public notificacionesExpanded = signal(false);
  public tarjetasExpanded = signal(false);
  public legalExpanded = signal(false);
  public cuentaExpanded = signal(false);

  /** Bloquea el botón mientras se consulta el preflight o se purga la cuenta. */
  public eliminandoCuenta = signal(false);

  /** Pie de la pantalla. La versión sale del environment para no divergir. */
  public readonly appVersion = env.APP_VERSION;
  public readonly currentYear = new Date().getFullYear();

  /**
   * Copia al portapapeles los datos del dispositivo (versión de la app,
   * modelo, sistema y versión de Chromium de la WebView) para pegarlos en un
   * mensaje a soporte. Sin esto, diagnosticar un fallo en un móvil concreto
   * (p. ej. un Huawei con WebView antigua) exigía guiar al usuario por los
   * ajustes del sistema.
   */
  async copiarDiagnostico(): Promise<void> {
    const texto = this.webviewCompat.formatear(await this.webviewCompat.diagnostico());
    const ok = await this.clipboard.write(texto);
    if (ok) {
      this.toast.success('Datos del dispositivo copiados. Pégalos en tu mensaje a soporte.');
    } else {
      this.toast.error('No se han podido copiar los datos del dispositivo.');
    }
  }

  /**
   * Documentos legales que se listan en la sección "Legal". El título y el
   * orden salen de `@kengo/legal` (fuente única); aquí solo se decide la
   * presentación: icono y subtítulo.
   *
   * Los iconos `gavel`, `cookie` y `balance` se añadieron al subset de
   * Material Symbols — si se cambian, hay que volver a ejecutar
   * `npm run icons:regenerate`.
   */
  public readonly legalDocs = LEGAL_DOC_ORDER.map((id) => ({
    id,
    title: LEGAL_DOCS[id].title,
    icon: PERFIL_LEGAL_ICONS[id].icon,
    sub: PERFIL_LEGAL_ICONS[id].sub,
  }));

  // === PREFERENCIAS DE NOTIFICACIÓN ===
  private readonly notifPrefsQuery = this.convex.watchQuery(
    api.notificationPreferences.queries.getMyPreferences,
    () => ({}),
  );
  public readonly notifPrefs = this.notifPrefsQuery.value;
  public readonly notifPrefsLoading = this.notifPrefsQuery.isLoading;

  // === EMAIL VERIFICATION ===
  public emailVerified = computed(() => this.sessionService.usuario()?.email_verified ?? false);
  public showVerificationPanel = signal(false);
  public verificationCode = signal('');
  public sendingCode = signal(false);
  public verifyingCode = signal(false);
  public verificationMessage = signal<{ type: 'success' | 'error'; text: string } | null>(null);
  public codeSent = signal(false);

  @ViewChild('personalSection') personalSection!: ElementRef<HTMLElement>;
  @ViewChild('securitySection') securitySection!: ElementRef<HTMLElement>;

  // === DATOS PERSONALES ===
  public usuario = computed(() => this.sessionService.usuario());
  public tieneCapacidadFisio = this.sessionService.tieneCapacidadFisio;

  public url_perfil = computed(() => {
    const id_avatar = this.usuario()?.avatar;
    return id_avatar
      ? rawAssetUrl(id_avatar)
      : null;
  });

  public nombreCompleto = computed(() => {
    const u = this.usuario();
    return `${u?.first_name ?? ''} ${u?.last_name ?? ''}`.trim();
  });

  public formularioCambiado = signal(false);
  public formularioInicializado = signal(false);
  readonly subiendoAvatar = signal(false);
  readonly previewUrl = signal<string | null>(null);

  private cleanupPreview = effect(() => {
    const url = this.previewUrl();
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  });

  public formularioUsuario = this.fb.group({
    first_name: ['', [Validators.required]],
    last_name: ['', [Validators.required]],
    email: [{ value: '', disabled: true }, emailRequired],
    telefono: [{ value: '', disabled: false }, []],
    postal: ['', postalCodeOptional],
    direccion: ['', []],
    numero_colegiado: [''],
  });

  private effectoCargaInicial = effect(() => {
    if (this.usuario() != null && !this.formularioInicializado()) {
      this.cargarFormulario(this.usuario() as Usuario);
      this.formularioInicializado.set(true);
      this.effectoCargaInicial.destroy();
    }
  });

  // === SEGURIDAD (Cambio de contraseña) ===
  public cambiandoPassword = signal(false);

  public formularioPassword = this.fb.group({
    currentPassword: ['', [Validators.required]],
    newPassword: ['', passwordRequired()],
    confirmPassword: ['', [Validators.required]],
  });

  ngOnInit() {
    this.pageLoader.register(this.PAGE_LOADER_KEY, this.pageReady);
    this.formularioUsuario.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.formularioCambiado.set(true);
      });
    // Sincroniza el estado del permiso del sistema para decidir si mostrar el
    // aviso de "notificaciones desactivadas". Best-effort, solo nativo.
    void this.pushNotifications.refreshPermissionState();
  }

  ngOnDestroy() {
    this.pageLoader.unregister(this.PAGE_LOADER_KEY);
    const url = this.previewUrl();
    if (url) URL.revokeObjectURL(url);
  }

  // === MÉTODOS DE DATOS PERSONALES ===

  cargarFormulario(usuario: Usuario) {
    this.formularioUsuario.patchValue(usuario, { emitEvent: false });
  }

  errorPara(campo: string): string | null {
    const control = this.formularioUsuario.get(campo);
    if (!control || control.disabled) return null;
    if (!control.invalid) return null;
    if (!control.dirty && !control.touched) return null;

    const errors = control.errors;
    if (!errors) return null;

    if (errors['required']) return 'Este campo es obligatorio';
    if (errors['email']) return 'Email inválido';
    if (campo === 'postal') return 'Debe tener 5 dígitos';
    return 'Valor inválido';
  }

  async guardarCambios() {
    if (this.formularioUsuario.invalid) {
      return;
    }

    if (!this.formularioCambiado()) {
      return;
    }

    const payload = this.formularioUsuario.value;

    try {
      await this.convex.mutation(api.users.mutations.updateProfile, {
        firstName: payload.first_name ?? undefined,
        lastName: payload.last_name ?? undefined,
        email: payload.email ?? undefined,
        telefono: payload.telefono ?? undefined,
        direccion: payload.direccion ?? undefined,
        postal: payload.postal ?? undefined,
        numeroColegiado: payload.numero_colegiado ?? undefined,
      });
      await this.sessionService.refreshUsuario();
      this.formularioCambiado.set(false);
    } catch (err) {
      this.logger.error('Error guardando perfil:', err);
    }
  }

  cambiarFotoPerfil() {
    if (!this.subiendoAvatar()) {
      this.fileInput?.nativeElement.click();
    }
  }

  abrirSelectorArchivo() {
    if (!this.subiendoAvatar()) this.fileInput?.nativeElement.click();
  }

  onArchivoSeleccionado(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    const isImage = /^image\/(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.type);
    const maxSizeMB = 5;
    if (!isImage) {
      this.toast.error('Selecciona una imagen válida.');
      input.value = '';
      return;
    }
    if (file.size > maxSizeMB * 1024 * 1024) {
      this.toast.error(`La imagen supera ${maxSizeMB} MB.`);
      input.value = '';
      return;
    }

    const objUrl = URL.createObjectURL(file);
    this.previewUrl.set(objUrl);

    this.subirAvatar(file).finally(() => {
      input.value = '';
    });
  }

  private async subirAvatar(file: File) {
    try {
      this.subiendoAvatar.set(true);

      const usuario = this.sessionService.usuario();
      if (!usuario) throw new Error('Usuario no cargado');

      const result = await this.storage.upload(file, 'avatars');

      await this.convex.mutation(api.users.mutations.updateAvatar, {
        key: result.key,
      });

      await this.sessionService.refreshUsuario();
    } catch (e) {
      this.logger.error(e);
      const detalle = (e as { message?: string })?.message;
      this.toast.error(
        detalle
          ? `No se pudo actualizar la foto de perfil: ${detalle}`
          : 'No se pudo actualizar la foto de perfil.',
      );
    } finally {
      this.subiendoAvatar.set(false);
    }
  }

  // === MÉTODOS DE SEGURIDAD ===

  async cambiarPassword() {
    const { currentPassword, newPassword, confirmPassword } =
      this.formularioPassword.value;

    if (this.formularioPassword.invalid) {
      return;
    }

    if (newPassword !== confirmPassword) {
      return;
    }

    this.cambiandoPassword.set(true);

    try {
      const usuario = this.sessionService.usuario();
      if (!usuario?.email) throw new Error('Usuario no autenticado');

      const res = await fetch(`${env.CONVEX_SITE_URL}/api/auth/convex-set-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: usuario.email, password: newPassword }),
      });

      const body = await res.json().catch(() => ({ success: false }));
      if (!res.ok || !body?.success) {
        throw new Error(body?.message || 'Error al cambiar la contraseña');
      }

      this.formularioPassword.reset();
    } catch (e) {
      // error handled silently for now
    } finally {
      this.cambiandoPassword.set(false);
    }
  }

  // === MÉTODOS DE LEGAL ===

  /**
   * Abre cualquiera de los documentos legales en un diálogo informativo. El
   * texto vive en `@kengo/legal` y se comparte con las páginas públicas
   * `/legal/*` y con la landing, de modo que no puede divergir.
   */
  async abrirLegal(doc: LegalDocId) {
    const { LegalDialogComponent } = await import(
      '../../../../legal/components/legal-dialog/legal-dialog.component'
    );
    this.dialogService.openInformative(LegalDialogComponent, {
      data: { doc },
    });
  }

  // === ELIMINACIÓN DE CUENTA ===

  /**
   * Flujo de borrado de cuenta exigido por Apple (guideline 5.1.1(v)) y por
   * Google Play: debe poder iniciarse desde dentro de la app.
   *
   * Se consulta el preflight justo antes de abrir el diálogo — y el servidor
   * lo vuelve a validar al confirmar — porque el alcance del borrado (de qué
   * clínicas es propietario) puede cambiar mientras la pantalla está abierta.
   */
  async eliminarCuenta() {
    const usuario = this.sessionService.usuario();
    if (!usuario) return;

    this.eliminandoCuenta.set(true);
    try {
      const preflight = await this.convex.query(
        api.users.deletion.preflight,
        {},
      );

      const { EliminarCuentaDialogComponent } = await import(
        './eliminar-cuenta/eliminar-cuenta-dialog.component'
      );

      const dialogRef = this.dialogService.openForm<
        InstanceType<typeof EliminarCuentaDialogComponent>,
        unknown,
        EliminarCuentaConfirmacion | undefined
      >(EliminarCuentaDialogComponent, {
        data: {
          email: usuario.email,
          bloqueos: preflight.bloqueos,
          clinicasACerrar: preflight.clinicasACerrar,
          resumen: preflight.resumen,
        },
      });

      const confirmacion = await firstValueFrom(dialogRef.closed);
      if (!confirmacion) return;

      await this.convex.action(api.users.deletionActions.deleteMyAccount, {
        confirmacionEmail: confirmacion.confirmacionEmail,
        confirmarCierreDeClinicas: confirmacion.confirmarCierreDeClinicas,
      });

      // La sesión ya no tiene usuario detrás: se cierra sin intentar
      // revalidarla contra el servidor.
      await this.authService.logout();
    } catch (error) {
      this.logger.error('[perfil] error al eliminar la cuenta', error);
      this.toast.error(
        'No se pudo eliminar la cuenta. Inténtalo de nuevo o escríbenos a info@kengoapp.com.',
      );
    } finally {
      this.eliminandoCuenta.set(false);
    }
  }

  // === MÉTODOS DE SECCIONES COLAPSABLES ===

  togglePersonal() {
    this.personalExpanded.update((v) => !v);
  }

  toggleSecurity() {
    this.securityExpanded.update((v) => !v);
  }

  toggleNotificaciones() {
    this.notificacionesExpanded.update((v) => !v);
  }

  toggleTarjetas() {
    this.tarjetasExpanded.update((v) => !v);
  }

  toggleLegal() {
    this.legalExpanded.update((v) => !v);
  }

  // === TARJETAS APORTADAS A CLÍNICAS ===

  /** Tarjetas vivas que este usuario aportó a alguna clínica (titularidad). */
  protected readonly tarjetas = this.paymentMethods.tarjetas;
  protected readonly tarjetasLoading = this.paymentMethods.loading;
  protected readonly tarjetaRetirando = this.paymentMethods.retirando;

  protected etiquetaTarjeta(t: MetodoDePagoAportado): string {
    const marca = t.marca
      ? t.marca.charAt(0).toUpperCase() + t.marca.slice(1)
      : 'Tarjeta';
    return t.ultimos4 ? `${marca} •••• ${t.ultimos4}` : marca;
  }

  protected subtituloTarjeta(t: MetodoDePagoAportado): string {
    const partes = [t.clinicaNombre];
    partes.push(
      t.esActiva ? 'Método de pago activo' : 'No es el método de pago activo',
    );
    if (t.caducaMes && t.caducaAnio) {
      partes.push(
        `caduca ${String(t.caducaMes).padStart(2, '0')}/${String(t.caducaAnio).slice(-2)}`,
      );
    }
    return partes.join(' · ');
  }

  /**
   * Retirar una tarjeta aportada. Si es la que cobra, la clínica sigue hasta
   * el próximo cobro y el backend avisa al propietario para que añada otra.
   */
  async retirarTarjeta(t: MetodoDePagoAportado): Promise<void> {
    const fecha = t.proximoCobro
      ? new Date(t.proximoCobro).toLocaleDateString('es-ES', {
          day: 'numeric',
          month: 'long',
        })
      : 'la próxima renovación';
    const message = t.esActiva
      ? `Se dejará de cobrar la suscripción de ${t.clinicaNombre} en esta tarjeta. ` +
        (t.soyOwner
          ? `Tendrás hasta el ${fecha} para añadir otra desde Mi clínica → Suscripción.`
          : `Avisaremos al propietario para que añada otra antes del ${fecha}.`)
      : `La tarjeta ${this.etiquetaTarjeta(t)} dejará de estar disponible para ${t.clinicaNombre}.`;

    const confirmed = await this.dialogService.confirm({
      title: 'Retirar tarjeta',
      message,
      confirmText: 'Retirar tarjeta',
      cancelText: 'Cancelar',
      confirmVariant: t.esActiva ? 'danger' : 'primary',
    });
    if (!confirmed) return;
    await this.paymentMethods.retirar(t);
  }

  toggleCuenta() {
    this.cuentaExpanded.update((v) => !v);
  }

  /**
   * Abre los ajustes de la app en el sistema para que el usuario reactive el
   * permiso de notificaciones. Import dinámico del plugin para no cargarlo en
   * el bundle inicial.
   */
  async abrirAjustesNotificaciones() {
    if (!this.platform.isNative()) return;
    try {
      const { NativeSettings, IOSSettings, AndroidSettings } = await import(
        'capacitor-native-settings'
      );
      const { Capacitor } = await import('@capacitor/core');
      if (Capacitor.getPlatform() === 'ios') {
        await NativeSettings.openIOS({ option: IOSSettings.App });
      } else {
        await NativeSettings.openAndroid({
          option: AndroidSettings.ApplicationDetails,
        });
      }
    } catch (err) {
      this.logger.error('No se pudieron abrir los ajustes del sistema', err);
    }
  }

  async setNotifPref(
    key: 'chat' | 'dailyReminder' | 'newPlan',
    value: boolean,
  ) {
    try {
      await this.convex.mutation(
        api.notificationPreferences.mutations.updateMyPreferences,
        { [key]: value },
      );
    } catch (err) {
      this.logger.error('No se pudo actualizar la preferencia de notificación', err);
    }
  }

  scrollToSection(section: 'personal' | 'security') {
    if (section === 'personal') {
      this.personalExpanded.set(true);
      setTimeout(() => {
        this.personalSection?.nativeElement?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 100);
    } else if (section === 'security') {
      this.securityExpanded.set(true);
      setTimeout(() => {
        this.securitySection?.nativeElement?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 100);
    }
  }

  // === MÉTODOS DE VERIFICACIÓN DE EMAIL ===

  toggleVerificationPanel() {
    this.showVerificationPanel.update((v) => !v);
    if (!this.showVerificationPanel()) {
      this.resetVerificationState();
    }
  }

  private resetVerificationState() {
    this.verificationCode.set('');
    this.verificationMessage.set(null);
    this.codeSent.set(false);
  }

  async enviarCodigoVerificacion() {
    this.sendingCode.set(true);
    this.verificationMessage.set(null);

    try {
      const result = await this.emailVerificationService.enviarCodigo();

      if (result.success) {
        this.codeSent.set(true);
        this.verificationMessage.set({
          type: 'success',
          text: 'Código enviado. Revisa tu email.',
        });
      } else {
        this.verificationMessage.set({
          type: 'error',
          text: result.message || 'Error enviando el código',
        });
      }
    } catch {
      this.verificationMessage.set({
        type: 'error',
        text: 'Error enviando el código',
      });
    } finally {
      this.sendingCode.set(false);
    }
  }

  onCodeInput(event: Event) {
    const input = event.target as HTMLInputElement;
    const value = input.value.replace(/\D/g, '').slice(0, 6);
    this.verificationCode.set(value);
    input.value = value;
  }

  async verificarEmail() {
    const code = this.verificationCode();
    if (code.length !== 6) {
      this.verificationMessage.set({
        type: 'error',
        text: 'Introduce el código de 6 dígitos',
      });
      return;
    }

    this.verifyingCode.set(true);
    this.verificationMessage.set(null);

    try {
      const result = await this.emailVerificationService.verificarEmail(code);

      if (result.success) {
        this.verificationMessage.set({
          type: 'success',
          text: 'Email verificado correctamente',
        });
        await this.sessionService.refreshUsuario();
        setTimeout(() => {
          this.showVerificationPanel.set(false);
          this.resetVerificationState();
        }, 1500);
      } else {
        this.verificationMessage.set({
          type: 'error',
          text: result.message || 'Código incorrecto',
        });
      }
    } catch {
      this.verificationMessage.set({
        type: 'error',
        text: 'Error verificando el código',
      });
    } finally {
      this.verifyingCode.set(false);
    }
  }
}
