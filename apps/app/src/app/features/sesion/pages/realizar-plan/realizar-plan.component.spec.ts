import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import type { EstadoPantalla } from '../../../../../types/global';
import { SesionStateService } from '../../data-access/sesion-state.service';
import { PageLoaderService } from '../../../../core/services/page-loader.service';
import { DialogService } from '../../../../shared/services/dialog/dialog.service';
import { ToastService } from '../../../../shared/services/toast/toast.service';
import { RealizarPlanComponent } from './realizar-plan.component';

describe('RealizarPlanComponent — animación entre pantallas', () => {
  it('no anima la primera, entra por la derecha al avanzar y por la izquierda al volver', async () => {
    const estadoPantalla = signal<EstadoPantalla>('resumen');
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: {} },
        { provide: SesionStateService, useValue: { estadoPantalla } },
        { provide: PageLoaderService, useValue: { unregister: vi.fn() } },
        { provide: DialogService, useValue: {} },
        { provide: ToastService, useValue: {} },
      ],
    })
      .overrideComponent(RealizarPlanComponent, {
        set: { template: '', imports: [] },
      })
      .compileComponents();
    const { animacionPantalla } = TestBed.createComponent(
      RealizarPlanComponent,
    ).componentInstance;
    const clases = [animacionPantalla()];
    for (const pantalla of [
      'ejercicio',
      'descanso',
      'ejercicio',
      'descanso',
      'feedback-final',
    ] as const) {
      estadoPantalla.set(pantalla);
      clases.push(animacionPantalla());
    }

    expect(clases).toEqual([
      '',
      'rp-anim-avanza',
      'rp-anim-avanza',
      'rp-anim-retrocede',
      'rp-anim-avanza',
      'rp-anim-avanza',
    ]);
  });
});
