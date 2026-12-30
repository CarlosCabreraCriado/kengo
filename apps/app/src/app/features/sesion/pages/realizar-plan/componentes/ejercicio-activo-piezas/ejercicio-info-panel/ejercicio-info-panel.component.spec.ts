import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { EjercicioInfoPanelComponent } from './ejercicio-info-panel.component';
import { TemporizadorComponent } from '../../temporizador/temporizador.component';
import { HapticsService } from '../../../../../../../core/services/haptics.service';
import { AudioCuesService } from '../../../../../../../core/services/audio-cues.service';

describe('EjercicioInfoPanelComponent', () => {
  let fixture: ComponentFixture<EjercicioInfoPanelComponent>;
  let component: EjercicioInfoPanelComponent;

  function timer(): TemporizadorComponent {
    return fixture.debugElement.query(By.directive(TemporizadorComponent))
      .componentInstance as TemporizadorComponent;
  }

  function setVideoExpandido(valor: boolean): void {
    fixture.componentRef.setInput('videoExpandido', valor);
    fixture.detectChanges();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [EjercicioInfoPanelComponent],
      providers: [
        {
          provide: HapticsService,
          useValue: { impact: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: AudioCuesService,
          useValue: { cuenta: vi.fn(), inicio: vi.fn(), fin: vi.fn() },
        },
      ],
    });

    fixture = TestBed.createComponent(EjercicioInfoPanelComponent);
    component = fixture.componentInstance;
    const ref = fixture.componentRef;
    ref.setInput('nombre', 'Plancha');
    ref.setInput('serieActual', 1);
    ref.setInput('totalSeries', 3);
    ref.setInput('esTemporizador', true);
    ref.setInput('duracionSeg', 30);
    ref.setInput('repeticiones', 0);
    ref.setInput('esDesktop', false);
    ref.setInput('videoExpandido', false);
    ref.setInput('videoReproduciendo', true);
    ref.setInput('esUltimaSerie', false);
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  /** Falla si queda un intervalo vivo, como hacía `fakeAsync` al terminar. */
  async function sinIntervalosVivos(): Promise<void> {
    await vi.runOnlyPendingTimersAsync();
    expect(vi.getTimerCount()).toBe(0);
  }

  it('no destruye el temporizador al ampliar el vídeo: la preparación y el tiempo siguen corriendo', async () => {
    vi.useFakeTimers();
    const original = timer();
    original.solicitarInicio();
    await vi.advanceTimersByTimeAsync(1000);

    setVideoExpandido(true);
    expect(timer()).toBe(original);
    expect(component.metaCompacta()).toBe('Serie 1/3 · Prepárate · 2');

    await vi.advanceTimersByTimeAsync(2000); // fin de la preparación
    await vi.advanceTimersByTimeAsync(5000); // 5 s de ejercicio con el vídeo ampliado
    fixture.detectChanges();
    expect(component.metaCompacta()).toBe('Serie 1/3 · 25');

    setVideoExpandido(false);
    expect(timer()).toBe(original);
    expect(original.estado()).toBe('corriendo');
    expect(original.tiempoRestante()).toBe(25);
    expect(component.temporizadorIniciado()).toBe(true);

    original.detener();
    await sinIntervalosVivos();
  });

  it('oculta el contenido con CSS al ampliar el vídeo', () => {
    const contenido = fixture.debugElement.query(By.css('.panel-content'))
      .nativeElement as HTMLElement;
    expect(contenido.classList).not.toContain('is-collapsed');

    setVideoExpandido(true);
    expect(contenido.classList).toContain('is-collapsed');
    expect(contenido.getAttribute('aria-hidden')).toBe('true');
  });

  it('muestra solo la serie en la barra compacta mientras el temporizador espera', () => {
    expect(component.metaCompacta()).toBe('Serie 1/3');
  });

  it('indica la pausa en la barra compacta', async () => {
    vi.useFakeTimers();
    const t = timer();
    t.solicitarInicio();
    await vi.advanceTimersByTimeAsync(3000);
    t.pausar();
    expect(component.estadoTemporizadorCompacto()).toBe('En pausa');
    await sinIntervalosVivos();
  });
});
