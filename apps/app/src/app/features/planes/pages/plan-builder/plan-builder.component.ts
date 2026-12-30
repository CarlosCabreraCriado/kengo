import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnInit,
  OnDestroy,
  DestroyRef,
  signal,
  computed,
} from '@angular/core';
import { assetUrl, rawAssetUrl } from '../../../../core/utils/asset-url';
import { ActivatedRoute, Router } from '@angular/router';
import {
  FormBuilder,
  Validators,
  ReactiveFormsModule,
  FormsModule,
} from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { Dialog } from '@angular/cdk/dialog';
import { NgOptimizedImage } from '@angular/common';

import { PlanBuilderService } from '../../data-access/plan-builder.service';
import { SessionService } from '../../../../core/auth/services/session.service';
import { PageLoaderService } from '../../../../core/services/page-loader.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { ToastService } from '../../../../shared/services/toast/toast.service';
import { esErrorYaGestionado } from '../../../../core/billing/subscription-gate.service';
import { EjercicioPlan, DiaSemana } from '../../../../../types/global';
import { SafeHtmlPipe } from '../../../../shared';
import {
  addDaysYmd,
  daysBetweenYMD,
  diaSemanaFromYMD,
  getDeviceTz,
  getTodayYmd,
  offsetTodayYmd,
} from '../../../../shared/utils/date-tz.util';
import {
  Ui2AvatarComponent,
  Ui2BackButtonComponent,
  Ui2BigTitleComponent,
  Ui2ButtonComponent,
  Ui2CardComponent,
  Ui2DatepickerComponent,
  Ui2EditorCtaComponent,
  Ui2EditorPageComponent,
  Ui2EmptyStateComponent,
  Ui2InputComponent,
  Ui2PillComponent,
  Ui2SectionLabelComponent,
  Ui2SegmentedComponent,
  Ui2SegmentedOption,
  Ui2TextareaComponent,
} from '../../../../shared/ui-v2';
import { PlanDayTogglesComponent } from '../../components/plan-day-toggles/plan-day-toggles.component';
import { PlanWeekDotsComponent } from '../../components/plan-week-dots/plan-week-dots.component';

/** Texto del toast para un error al guardar, según el rechazo del backend. */
export function mensajeErrorGuardado(msg: string): string {
  if (msg.includes('versión más reciente')) {
    return 'Este plan ya tiene una versión más reciente. Edita esa versión en su lugar.';
  }
  if (msg.includes('Reactiva el plan')) {
    return 'Este plan está cerrado y ya tiene días registrados. Reactívalo antes de cambiar sus fechas o ejercicios.';
  }
  if (msg.includes('fecha de inicio no puede ser posterior')) {
    return 'La fecha de inicio no puede ser posterior a la fecha de fin.';
  }
  return 'No se pudo guardar el plan';
}

@Component({
  selector: 'app-plan-builder',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    FormsModule,
    DragDropModule,
    NgOptimizedImage,
    SafeHtmlPipe,
    Ui2AvatarComponent,
    Ui2BackButtonComponent,
    Ui2BigTitleComponent,
    Ui2ButtonComponent,
    Ui2CardComponent,
    Ui2DatepickerComponent,
    Ui2EditorCtaComponent,
    Ui2EditorPageComponent,
    Ui2EmptyStateComponent,
    Ui2InputComponent,
    Ui2PillComponent,
    Ui2SectionLabelComponent,
    Ui2SegmentedComponent,
    Ui2TextareaComponent,
    PlanDayTogglesComponent,
    PlanWeekDotsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plan-builder.component.html',
  styleUrls: [
    './plan-builder.component.css',
    '../../../../shared/ui-v2/editor-page/editor-layout.css',
  ],
  host: {
    class: 'flex flex-col flex-1 min-h-0 w-full',
  },
})
export class PlanBuilderComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private dialog = inject(Dialog);
  private toastService = inject(ToastService);
  private fb = inject(FormBuilder);
  private sessionService = inject(SessionService);
  private destroyRef = inject(DestroyRef);
  private pageLoader = inject(PageLoaderService);
  private logger = inject(LoggerService);
  private readonly PAGE_LOADER_KEY = 'plan-builder';
  svc = inject(PlanBuilderService);

  /** Datos críticos: plan cargado (modo edición) o paciente confirmado
   *  (modo creación). En ambos casos la señal `isLoading` se enciende
   *  durante `loadPlanForEdit` y baja al terminar. */
  readonly pageReady = computed(() => !this.isLoading());

  dias: DiaSemana[] = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  diasNombres: Record<DiaSemana, string> = {
    L: 'Lunes',
    M: 'Martes',
    X: 'Miercoles',
    J: 'Jueves',
    V: 'Viernes',
    S: 'Sabado',
    D: 'Domingo',
  };

  isLoading = signal(false);
  isSaving = signal(false);

  /** Evita que el recálculo programático de "Fin" marque la duración como "Otro". */
  private recalculandoFin = false;

  ejercicioEditando = signal<number | null>(null);

  duracionPresets = [
    { id: '7', label: '1 sem', dias: 7 },
    { id: '14', label: '2 sem', dias: 14 },
    { id: '30', label: '1 mes', dias: 30 },
    { id: '60', label: '2 meses', dias: 60 },
    { id: 'custom', label: 'Otro', dias: null as number | null },
  ];

  duracionOptions: Ui2SegmentedOption[] = this.duracionPresets.map((p) => ({
    id: p.id,
    label: p.label,
  }));

  duracionSeleccionada = signal<number | 'custom'>(30);

  duracionSeleccionadaId = computed<string>(() => {
    const v = this.duracionSeleccionada();
    return v === 'custom' ? 'custom' : String(v);
  });

  // "Hoy" del fisio (deviceTz): aproximación aceptable para el minDate del
  // formulario — el backend valida activación con la TZ del paciente.
  minDate = getTodayYmd(getDeviceTz());

  isEditMode = computed(() => this.svc.isEditMode());
  paciente = computed(() => this.svc.paciente());
  items = computed(() => this.svc.items());
  totalItems = computed(() => this.svc.totalItems());
  canSubmit = computed(() => this.svc.canSubmit() && !this.isSaving());

  pageTitle = computed(() =>
    this.isEditMode() ? 'Editar plan' : 'Configurar plan',
  );

  backRoute = computed<unknown[]>(() => {
    const pacId = this.paciente()?.id;
    return pacId ? ['/mis-pacientes', pacId] : ['/mis-pacientes'];
  });

  tituloError = computed<string | null>(() => {
    const c = this.form.controls.titulo;
    if (!c.touched) return null;
    if (c.hasError('required')) return 'El título es obligatorio';
    if (c.hasError('minlength')) return 'Mínimo 3 caracteres';
    return null;
  });

  pacienteNombre = computed(() => {
    const p = this.paciente();
    return p ? `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() : '';
  });

  saveDisabled = computed(
    () => !this.canSubmit() || (this.isEditMode() && !this.svc.isDirty()),
  );

  /**
   * El CTA inferior solo se muestra cuando hay algo que guardar:
   * - En modo creación: siempre (al haber datos en el draft).
   * - En modo edición: solo si hay cambios sin persistir (`isDirty`).
   */
  showCta = computed(() => !this.isEditMode() || this.svc.isDirty());

  /**
   * Tip resumen de duración: "30 días totales · 13 sesiones programadas".
   * Sesiones = días dentro del rango cuyo día de la semana cae en al menos un ejercicio.
   */
  resumenDuracion = computed<string | null>(() => {
    const ini = this.svc.fechaInicio();
    const fin = this.svc.fechaFin();
    if (!ini || !fin) return null;
    const totalDias = daysBetweenYMD(ini, fin) + 1;
    if (totalDias <= 0) return null;
    const diasUnion = new Set<DiaSemana>();
    for (const it of this.items()) {
      for (const d of it.diasSemana ?? []) diasUnion.add(d);
    }
    if (diasUnion.size === 0) {
      return `${totalDias} días totales`;
    }
    let sesiones = 0;
    let cursor = ini;
    for (let i = 0; i < totalDias; i++) {
      const dia = diaSemanaFromYMD(cursor);
      if (diasUnion.has(dia)) sesiones++;
      cursor = addDaysYmd(cursor, 1);
    }
    return `${totalDias} días totales · ${sesiones} sesion${sesiones === 1 ? '' : 'es'} programada${sesiones === 1 ? '' : 's'}`;
  });

  form = this.fb.group({
    titulo: ['', [Validators.required, Validators.minLength(3)]],
    descripcion: [''],
    fechaInicio: [''],
    fechaFin: [''],
  });

  ngOnInit() {
    this.pageLoader.register(this.PAGE_LOADER_KEY, this.pageReady);

    const planId = this.route.snapshot.params['id'];
    const pacienteId = this.route.snapshot.queryParams['paciente'];

    if (planId) {
      if (this.svc.isAlreadyLoadedForEdit(planId)) {
        this.syncFormFromService();
      } else {
        this.loadPlanForEdit(planId);
      }
    } else if (pacienteId) {
      this.svc.ensurePacienteLoaded(pacienteId);
      this.syncFormFromService();
    } else {
      if (!this.svc.paciente() || this.svc.items().length === 0) {
        this.toastService.warning(
          'Selecciona un paciente y ejercicios primero',
        );
        this.router.navigate(['/mis-pacientes']);
        return;
      }
      this.syncFormFromService();
    }

    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((v) => {
        this.svc.titulo.set(v.titulo || '');
        this.svc.descripcion.set(v.descripcion || '');
        this.svc.fechaInicio.set(v.fechaInicio || null);
        this.svc.fechaFin.set(v.fechaFin || null);
      });

    // Antes lo disparaba el `(change)` del <input type=date>; con `ui2-datepicker`
    // (CVA) reaccionamos al valueChanges del control: al cambiar el inicio se
    // recalcula el fin si hay un preset de días activo.
    this.form.controls.fechaInicio.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.calcularFechaFin());

    // Un cambio de "Fin" hecho por el usuario pasa la duración a "Otro". Se
    // ignora el cambio programático que hace `calcularFechaFin` (flag guard).
    this.form.controls.fechaFin.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.recalculandoFin) this.duracionSeleccionada.set('custom');
      });
  }

  ngOnDestroy() {
    this.pageLoader.unregister(this.PAGE_LOADER_KEY);
    this.svc.closeDrawer();
  }

  private async loadPlanForEdit(planId: string) {
    this.isLoading.set(true);
    try {
      const success = await this.svc.loadPlanForEdit(planId);
      if (success) {
        this.syncFormFromService();
      } else {
        this.toastService.error('No se pudo cargar el plan');
        this.router.navigate(['/mis-pacientes']);
      }
    } finally {
      this.isLoading.set(false);
    }
  }

  private syncFormFromService() {
    const fechaInicio = this.svc.fechaInicio() || this.getTomorrowString();
    const tituloExistente = this.svc.titulo();
    const descripcionExistente = this.svc.descripcion();

    const titulo = tituloExistente || this.generarTituloPorDefecto(fechaInicio);
    const descripcion =
      descripcionExistente || this.generarDescripcionPorDefecto();

    this.form.patchValue({
      titulo,
      descripcion,
      fechaInicio,
      fechaFin: this.svc.fechaFin() || '',
    });

    if (!this.svc.fechaFin()) {
      this.calcularFechaFin();
    }
  }

  private generarTituloPorDefecto(fechaInicio: string): string {
    const paciente = this.svc.paciente();
    const nombrePaciente = paciente ? paciente.first_name : 'Paciente';
    const fechaFormateada = this.formatDateShort(fechaInicio);
    return `Plan ${nombrePaciente} ${fechaFormateada}`;
  }

  private formatDateShort(dateStr: string): string {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d, 12));
    const day = date.getUTCDate();
    const months = [
      'ene',
      'feb',
      'mar',
      'abr',
      'may',
      'jun',
      'jul',
      'ago',
      'sep',
      'oct',
      'nov',
      'dic',
    ];
    return `${day} ${months[date.getUTCMonth()]}`;
  }

  private generarDescripcionPorDefecto(): string {
    const paciente = this.svc.paciente();
    const fisio = this.sessionService.usuario();
    const fechaHoy = this.formatDateFull(getTodayYmd(getDeviceTz()));

    const nombrePaciente = paciente
      ? `${paciente.first_name} ${paciente.last_name}`
      : 'el paciente';
    const nombreFisio = fisio
      ? `${fisio.first_name} ${fisio.last_name}`
      : 'nuestro equipo';

    return `Plan personalizado realizado específicamente para ${nombrePaciente} por nuestro equipo de fisioterapeutas (${nombreFisio}) el ${fechaHoy}.`;
  }

  private formatDateFull(ymd: string): string {
    const [y, m, d] = ymd.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d, 12));
    const day = date.getUTCDate();
    const months = [
      'enero',
      'febrero',
      'marzo',
      'abril',
      'mayo',
      'junio',
      'julio',
      'agosto',
      'septiembre',
      'octubre',
      'noviembre',
      'diciembre',
    ];
    return `${day} de ${months[date.getUTCMonth()]} de ${date.getUTCFullYear()}`;
  }

  private syncServiceFromForm() {
    const v = this.form.value;
    this.svc.titulo.set(v.titulo || '');
    this.svc.descripcion.set(v.descripcion || '');
    this.svc.fechaInicio.set(v.fechaInicio || null);
    this.svc.fechaFin.set(v.fechaFin || null);
  }

  // ========= Drag & Drop =========

  onDrop(ev: CdkDragDrop<unknown[]>) {
    if (ev.previousIndex === ev.currentIndex) return;
    // `ejercicioEditando` es un índice: tras reordenar apuntaría a otro
    // ejercicio, así que se cierra la fila abierta.
    this.ejercicioEditando.set(null);
    this.svc.reorder(ev.previousIndex, ev.currentIndex);
  }

  // ========= Exercise Updates =========

  update(i: number, patch: Partial<EjercicioPlan>) {
    this.svc.updateItem(i, patch);
  }

  updateNumber(i: number, key: keyof EjercicioPlan, ev: Event) {
    const value = (ev.target as HTMLInputElement).value;
    const num = value === '' ? null : Number(value);
    this.svc.updateItem(i, { [key]: num } as Partial<EjercicioPlan>);
  }

  updateText(i: number, key: keyof EjercicioPlan, ev: Event) {
    const value = (ev.target as HTMLTextAreaElement | HTMLInputElement).value;
    this.svc.updateItem(i, { [key]: value } as Partial<EjercicioPlan>);
  }

  isDia(it: EjercicioPlan, d: DiaSemana) {
    return it.diasSemana?.includes(d);
  }

  setDias(i: number, dias: DiaSemana[]) {
    this.svc.updateItem(i, { diasSemana: dias });
  }

  removeEjercicio(ejercicioId: string) {
    this.svc.removeEjercicio(ejercicioId);
    if (this.ejercicioEditando() !== null) {
      this.ejercicioEditando.set(null);
    }
  }

  toggleEdicion(i: number) {
    this.ejercicioEditando.set(this.ejercicioEditando() === i ? null : i);
  }

  /**
   * Click en la cabecera de la fila: despliega o repliega. Ignora los clicks
   * originados en un control (asa de arrastre, chevron, inputs del detalle) y
   * los que solo cierran una selección de texto.
   */
  onHeadClick(ev: MouseEvent, i: number) {
    const target = ev.target as HTMLElement | null;
    if (target?.closest('button, a, input, textarea, select')) return;
    if (window.getSelection()?.isCollapsed === false) return;
    this.toggleEdicion(i);
  }

  // ========= Actions =========

  async guardarPlan() {
    if (!this.form.valid) {
      this.form.markAllAsTouched();
      this.toastService.warning('Completa los campos requeridos');
      return;
    }

    this.syncServiceFromForm();

    if (!this.canSubmit()) {
      this.toastService.warning('Faltan datos para guardar');
      return;
    }

    this.isSaving.set(true);
    try {
      let planId: string | null;
      let wasVersioned = false;

      if (this.isEditMode()) {
        // El servidor decide si la edición va en el mismo plan o crea una
        // versión nueva (sin reescribir días ya contados): si devuelve otro
        // id, se versionó.
        const planEditado = this.svc.planId();
        planId = await this.svc.updatePlan();
        wasVersioned = !!planId && planId !== planEditado;
      } else {
        planId = await this.svc.submitPlan();
      }

      if (planId) {
        if (this.isEditMode()) {
          this.svc.markAsSaved();
        }
        const mensaje = wasVersioned
          ? 'Nueva versión del plan creada'
          : this.isEditMode()
            ? 'Plan actualizado'
            : 'Plan creado';
        this.toastService.success(mensaje);
        const action =
          this.isEditMode() || wasVersioned ? 'updated' : 'created';
        this.router.navigate(['/planes', planId], {
          queryParams: { action },
        });
      } else {
        // Sin excepción y sin id: el servicio no pudo resolver al paciente.
        this.toastService.error('No se pudo guardar el plan');
      }
    } catch (error) {
      this.logger.error('Error guardando plan:', error);
      // El gate de suscripción ya abre su diálogo desde el interceptor de
      // `ConvexService` y re-lanza: un toast encima serían dos avisos.
      if (!esErrorYaGestionado(error)) {
        // Rechazos del backend que sí son accionables para el fisio (ver
        // `decidirEdicion` en convex/_helpers/planEdicion.ts). El mensaje del
        // cliente de Convex lleva prefijos técnicos: se mapea por contenido.
        const msg = error instanceof Error ? error.message : '';
        this.toastService.error(mensajeErrorGuardado(msg));
      }
    } finally {
      this.isSaving.set(false);
    }
  }

  async guardarComoPlantilla() {
    const { DialogoGuardarRutinaComponent } =
      await import('../../../rutinas/components/dialogo-guardar-rutina/dialogo-guardar-rutina.component');

    const dialogRef = this.dialog.open(DialogoGuardarRutinaComponent, {
      width: '400px',
      data: { nombreSugerido: this.form.value.titulo || '' },
    });

    dialogRef.closed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(async (result: unknown) => {
        const r = result as
          | {
              nombre: string;
              descripcion: string;
              visibilidad: 'privado' | 'clinica';
            }
          | undefined;
        if (r) {
          this.isSaving.set(true);
          try {
            const rutinaId = await this.svc.saveAsRutina(
              r.nombre,
              r.descripcion,
              r.visibilidad,
            );
            if (rutinaId) {
              this.toastService.success('Rutina guardada');
            } else {
              this.toastService.error('No se pudo guardar la rutina');
            }
          } finally {
            this.isSaving.set(false);
          }
        }
      });
  }

  async cargarPlantilla() {
    const { SelectorRutinaComponent } =
      await import('../../../rutinas/components/selector-rutina/selector-rutina.component');

    const dialogRef = this.dialog.open(SelectorRutinaComponent, {
      width: '600px',
      maxHeight: '80vh',
    });

    dialogRef.closed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(async (rutinaId: unknown) => {
        const id = rutinaId as string | undefined;
        if (id) {
          this.isLoading.set(true);
          try {
            const success = await this.svc.loadFromRutina(id);
            if (success) {
              this.toastService.success('Rutina cargada');
              if (!this.form.value.titulo && this.svc.titulo()) {
                this.form.patchValue({ titulo: this.svc.titulo() });
              }
            } else {
              this.toastService.error('No se pudo cargar la rutina');
            }
          } finally {
            this.isLoading.set(false);
          }
        }
      });
  }

  irAGaleria() {
    const openDrawer = this.isEditMode();
    this.router.navigate(['/ejercicios']).then(() => {
      if (openDrawer) {
        this.svc.openDrawer();
      }
    });
  }

  cancelar() {
    this.router.navigate(this.backRoute());
  }

  // ========= Helpers =========

  /** Portada sin transformar: el loader de NgOptimizedImage aplica el tamaño (modo `fill`). */
  portadaUrl(id: string | null | undefined): string {
    return rawAssetUrl(id);
  }

  avatarUrl(id: string | null | undefined): string | null {
    if (!id) return null;
    return `${assetUrl(id, { width: 80, height: 80, fit: 'cover', format: 'webp' })}`;
  }

  // ========= Manejo de fechas con presets =========

  onDuracionChange(id: string) {
    if (id === 'custom') {
      this.duracionSeleccionada.set('custom');
      return;
    }
    const dias = Number(id);
    this.duracionSeleccionada.set(dias);
    this.calcularFechaFin();
  }

  private calcularFechaFin() {
    const fechaInicio = this.form.value.fechaInicio;
    const dias = this.duracionSeleccionada();

    if (fechaInicio && typeof dias === 'number') {
      const [y, m, d] = fechaInicio.split('-').map(Number);
      const utc = new Date(Date.UTC(y, m - 1, d, 12));
      utc.setUTCDate(utc.getUTCDate() + dias);
      const fechaFin = utc.toISOString().slice(0, 10);
      // Flag para que el valueChanges de `fechaFin` no interprete este cambio
      // programático como una edición manual (no debe marcar duración "Otro").
      this.recalculandoFin = true;
      this.form.patchValue({ fechaFin });
      this.recalculandoFin = false;
    }
  }

  getTomorrowString(): string {
    return offsetTodayYmd(getDeviceTz(), 1);
  }
}
