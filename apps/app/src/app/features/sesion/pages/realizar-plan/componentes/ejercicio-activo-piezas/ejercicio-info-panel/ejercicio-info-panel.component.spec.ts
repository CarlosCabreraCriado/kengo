import {
  ComponentFixture,
  TestBed,
  fakeAsync,
  tick,
} from '@angular/core/testing';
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
    const haptics = jasmine.createSpyObj('HapticsService', ['impact']);
    haptics.impact.and.resolveTo();

    TestBed.configureTestingModule({
      imports: [EjercicioInfoPanelComponent],
      providers: [
        { provide: HapticsService, useValue: haptics },
        {
          provide: AudioCuesService,
          useValue: jasmine.createSpyObj('AudioCuesService', [
            'cuenta',
            'inicio',
            'fin',
          ]),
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

  it('no destruye el temporizador al ampliar el vídeo: la preparación y el tiempo siguen corriendo', fakeAsync(() => {
    const original = timer();
    original.solicitarInicio();
    tick(1000);

    setVideoExpandido(true);
    expect(timer()).toBe(original);
    expect(component.metaCompacta()).toBe('Serie 1/3 · Prepárate · 2');

    tick(2000); // fin de la preparación
    tick(5000); // 5 s de ejercicio con el vídeo ampliado
    fixture.detectChanges();
    expect(component.metaCompacta()).toBe('Serie 1/3 · 25');

    setVideoExpandido(false);
    expect(timer()).toBe(original);
    expect(original.estado()).toBe('corriendo');
    expect(original.tiempoRestante()).toBe(25);
    expect(component.temporizadorIniciado()).toBeTrue();

    original.detener();
  }));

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

  it('indica la pausa en la barra compacta', fakeAsync(() => {
    const t = timer();
    t.solicitarInicio();
    tick(3000);
    t.pausar();
    expect(component.estadoTemporizadorCompacto()).toBe('En pausa');
  }));
});
