import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TemporizadorComponent } from '../../temporizador/temporizador.component';
import { TimelineSesionComponent } from '../../timeline-sesion/timeline-sesion.component';
import { SafeHtmlPipe } from '../../../../../../../shared/pipes/safe-html.pipe';
import {
  Ui2ButtonComponent,
  Ui2CardComponent,
  Ui2IconBadgeComponent,
} from '../../../../../../../shared/ui-v2';
import { EjercicioPlan } from '../../../../../../../../types/global';

@Component({
  selector: 'app-ejercicio-info-panel',
  standalone: true,
  imports: [
    TemporizadorComponent,
    TimelineSesionComponent,
    SafeHtmlPipe,
    Ui2CardComponent,
    Ui2ButtonComponent,
    Ui2IconBadgeComponent,
  ],
  templateUrl: './ejercicio-info-panel.component.html',
  styleUrl: './ejercicio-info-panel.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EjercicioInfoPanelComponent {
  readonly nombre = input<string | null>(null);
  readonly serieActual = input.required<number>();
  readonly totalSeries = input.required<number>();
  readonly esTemporizador = input.required<boolean>();
  readonly duracionSeg = input.required<number>();
  readonly repeticiones = input.required<number>();
  readonly descripcion = input<string>('');
  readonly instrucciones = input<string>('');
  readonly notasFisio = input<string>('');
  readonly esDesktop = input.required<boolean>();
  readonly videoExpandido = input.required<boolean>();
  readonly videoReproduciendo = input.required<boolean>();
  readonly esUltimaSerie = input.required<boolean>();

  readonly tiempoAgotado = output<void>();
  readonly togglePanel = output<void>();
  readonly completarSerie = output<void>();
  readonly togglePlayPause = output<void>();
  readonly abrirTimeline = output<void>();
  readonly previewEjercicio = output<{
    ejercicio: EjercicioPlan;
    index: number;
  }>();

  /** Pasa a true tras iniciar el cronómetro por primera vez en la serie. */
  readonly temporizadorIniciado = signal(false);

  private readonly temporizador = viewChild(TemporizadorComponent);

  /**
   * Estado del temporizador en texto corto, para la barra compacta que se ve
   * con el vídeo ampliado (el anillo queda oculto pero sigue corriendo).
   */
  readonly estadoTemporizadorCompacto = computed<string | null>(() => {
    const timer = this.temporizador();
    if (!timer) return null;
    switch (timer.estado()) {
      case 'preparando':
        return `Prepárate · ${timer.cuentaPreparacion()}`;
      case 'corriendo':
        return timer.tiempoFormateado();
      case 'pausado':
        return 'En pausa';
      default:
        return null;
    }
  });

  readonly metaCompacta = computed(() => {
    const serie = `Serie ${this.serieActual()}/${this.totalSeries()}`;
    const timer = this.estadoTemporizadorCompacto();
    return timer ? `${serie} · ${timer}` : serie;
  });

  readonly seriesArray = computed(() => {
    const total = this.totalSeries();
    return Array.from({ length: total }, (_, i) => i + 1);
  });

  onPlayPauseClick(event: MouseEvent): void {
    event.stopPropagation();
    this.togglePlayPause.emit();
  }
}
