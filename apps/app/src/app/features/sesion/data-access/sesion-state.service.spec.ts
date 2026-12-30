import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';

import { SesionStateService } from './sesion-state.service';
import { SesionColaService } from './sesion-cola.service';
import { SesionPersistenceService } from './sesion-persistence.service';
import { ConvexService } from '../../../core/convex/convex.service';
import { SessionService } from '../../../core/auth/services/session.service';
import { ClinicaActivaService } from '../../../core/auth/services/clinica-activa.service';
import { PlanesService } from '../../planes/data-access/planes.service';
import { LoggerService } from '../../../core/services/logger.service';
import { RegistroEjercicio } from '../../../../types/global';

const PE = 'k17abcdefghijklmnopqrstuvwxyz01';

describe('SesionStateService — cierre con la cola de envíos', () => {
  let cola: {
    pendientes: ReturnType<typeof signal<number>>;
    alCrear: jasmine.Spy;
    encolarCrear: jasmine.Spy;
    encolarFeedback: jasmine.Spy;
    encolarCompletar: jasmine.Spy;
    drenar: jasmine.Spy;
  };
  let persistencia: {
    limpiar: jasmine.Spy;
    guardarHint: jasmine.Spy;
    restaurarHint: jasmine.Spy;
  };

  function crear(pendientesTrasDrenar: number): SesionStateService {
    const pendientes = signal(0);
    cola = {
      pendientes,
      alCrear: jasmine.createSpy('alCrear'),
      encolarCrear: jasmine.createSpy('encolarCrear'),
      encolarFeedback: jasmine.createSpy('encolarFeedback'),
      encolarCompletar: jasmine.createSpy('encolarCompletar'),
      drenar: jasmine.createSpy('drenar').and.callFake(async () => {
        pendientes.set(pendientesTrasDrenar);
        return pendientesTrasDrenar === 0;
      }),
    };
    persistencia = {
      limpiar: jasmine.createSpy('limpiar'),
      guardarHint: jasmine.createSpy('guardarHint'),
      restaurarHint: jasmine.createSpy('restaurarHint').and.returnValue(null),
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: SesionColaService, useValue: cola },
        { provide: SesionPersistenceService, useValue: persistencia },
        { provide: ConvexService, useValue: {} },
        {
          provide: SessionService,
          useValue: { usuario: signal({ id: 'u1' }) },
        },
        {
          provide: ClinicaActivaService,
          useValue: { selectedClinicaId: signal('c1') },
        },
        { provide: PlanesService, useValue: {} },
        {
          provide: LoggerService,
          useValue: { error: jasmine.createSpy(), warn: jasmine.createSpy() },
        },
      ],
    });
    const svc = TestBed.inject(SesionStateService);
    const registro: RegistroEjercicio = {
      planItemId: PE,
      pacienteId: 'u1',
      fechaHora: '2026-12-14T10:00:00.000Z',
      completado: true,
    };
    svc.registrosSesion.set([registro]);
    svc.sesionActualId.set('s1');
    return svc;
  }

  it('con envíos pendientes no limpia la persistencia y lo indica', async () => {
    const svc = crear(2);

    const ok = await svc.aplicarFeedbackFinal({
      feedbacks: [{ planItemId: PE, dolor: 4, nota: 'n' }],
      observacionesGenerales: 'obs',
    });

    expect(ok).toBeFalse();
    expect(persistencia.limpiar).not.toHaveBeenCalled();
    // El feedback va a la cola (fusionado en la creación o por id) y después
    // el cierre de la sesión.
    expect(cola.encolarFeedback).toHaveBeenCalledWith('u1', PE, undefined, {
      dolorEscala: 4,
      notaPaciente: 'n',
    });
    expect(cola.encolarCompletar).toHaveBeenCalledWith(
      'u1',
      jasmine.objectContaining({
        sessionId: 's1',
        clinicId: 'c1',
        observacionesGenerales: 'obs',
      }),
    );
  });

  it('con todo enviado limpia la persistencia', async () => {
    const svc = crear(0);
    const ok = await svc.aplicarFeedbackFinal({ feedbacks: [] });
    expect(ok).toBeTrue();
    expect(persistencia.limpiar).toHaveBeenCalled();
  });

  it('finalizar y resetear la pantalla no vacían la cola', async () => {
    const svc = crear(1);
    cola.pendientes.set(1);
    await svc.finalizarSesion();

    expect(cola.drenar).toHaveBeenCalled();
    expect(persistencia.limpiar).not.toHaveBeenCalled();
    expect(svc.registrosSesion()).toEqual([]);
    expect(cola.pendientes()).toBe(1);
  });
});
