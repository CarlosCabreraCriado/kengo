import type { Mocked } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TemporizadorComponent } from './temporizador.component';
import { HapticsService } from '../../../../../../core/services/haptics.service';
import { AudioCuesService } from '../../../../../../core/services/audio-cues.service';

describe('TemporizadorComponent', () => {
  let fixture: ComponentFixture<TemporizadorComponent>;
  let component: TemporizadorComponent;
  let audio: Mocked<AudioCuesService>;
  let haptics: Mocked<HapticsService>;

  function crear(opts: { tiempo: number; autoIniciar?: boolean }) {
    audio = {
      cuenta: vi.fn(),
      inicio: vi.fn(),
      fin: vi.fn(),
    } as Partial<Mocked<AudioCuesService>> as Mocked<AudioCuesService>;
    haptics = {
      impact: vi.fn().mockResolvedValue(undefined),
      timerEnd: vi.fn(),
      restEnd: vi.fn(),
    } as Partial<Mocked<HapticsService>> as Mocked<HapticsService>;

    TestBed.configureTestingModule({
      imports: [TemporizadorComponent],
      providers: [
        { provide: AudioCuesService, useValue: audio },
        { provide: HapticsService, useValue: haptics },
      ],
    });

    fixture = TestBed.createComponent(TemporizadorComponent);
    component = fixture.componentInstance;
    if (opts.autoIniciar) component.autoIniciar = true;
    fixture.componentRef.setInput('tiempoInicial', opts.tiempo);
    fixture.detectChanges();
  }

  afterEach(() => fixture?.destroy());

  /** Falla si queda un intervalo vivo, como hacía `fakeAsync` al terminar. */
  async function sinIntervalosVivos(): Promise<void> {
    await vi.runOnlyPendingTimersAsync();
    expect(vi.getTimerCount()).toBe(0);
  }

  it('espera en idle hasta que el paciente pulsa Iniciar', () => {
    crear({ tiempo: 10 });
    expect(component.estado()).toBe('idle');
    expect(audio.cuenta).not.toHaveBeenCalled();
  });

  it('cuenta 3-2-1 con pitido y vibración en cada número y luego arranca con el pitido de inicio', async () => {
    vi.useFakeTimers();
    crear({ tiempo: 10 });
    const iniciado = vi.fn();
    component.iniciado.subscribe(iniciado);

    component.solicitarInicio();
    expect(component.estado()).toBe('preparando');
    expect(component.cuentaPreparacion()).toBe(3);
    expect(audio.cuenta).toHaveBeenCalledTimes(1);
    expect(haptics.impact).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(component.cuentaPreparacion()).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(component.cuentaPreparacion()).toBe(1);
    expect(audio.cuenta).toHaveBeenCalledTimes(3);
    expect(haptics.impact).toHaveBeenCalledTimes(3);
    expect(audio.inicio).not.toHaveBeenCalled();
    expect(iniciado).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(component.estado()).toBe('corriendo');
    expect(audio.inicio).toHaveBeenCalledTimes(1);
    expect(iniciado).toHaveBeenCalledTimes(1);
    expect(component.tiempoRestante()).toBe(10);

    await vi.advanceTimersByTimeAsync(1000);
    expect(component.tiempoRestante()).toBe(9);

    component.detener();
    await sinIntervalosVivos();
  });

  it('emite tiempoAgotado al terminar sin pitar (el pitido final lo decide la pantalla)', async () => {
    vi.useFakeTimers();
    crear({ tiempo: 2 });
    const agotado = vi.fn();
    component.tiempoAgotado.subscribe(agotado);

    component.solicitarInicio();
    await vi.advanceTimersByTimeAsync(3000); // preparación
    await vi.advanceTimersByTimeAsync(3000); // 2 → 1 → 0 → agotado

    expect(component.estado()).toBe('agotado');
    expect(agotado).toHaveBeenCalledTimes(1);
    expect(audio.fin).not.toHaveBeenCalled();
    await sinIntervalosVivos();
  });

  it('en modo autoIniciar (descanso) arranca solo y no pita', async () => {
    vi.useFakeTimers();
    crear({ tiempo: 5, autoIniciar: true });
    expect(component.estado()).toBe('corriendo');

    await vi.advanceTimersByTimeAsync(2000);
    expect(component.tiempoRestante()).toBe(3);
    expect(audio.cuenta).not.toHaveBeenCalled();
    expect(audio.inicio).not.toHaveBeenCalled();

    component.detener();
    await sinIntervalosVivos();
  });

  it('ignora un segundo toque mientras prepara', async () => {
    vi.useFakeTimers();
    crear({ tiempo: 10 });
    component.solicitarInicio();
    component.solicitarInicio();
    expect(audio.cuenta).toHaveBeenCalledTimes(1);

    fixture.destroy();
    await sinIntervalosVivos();
  });
});
