import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';

import { CARGAR_USUARIO_TIMEOUT_MS, SessionService } from './session.service';
import { ConvexService } from '../../convex/convex.service';
import { BetterAuthService } from './better-auth.service';
import { ClinicaActivaService } from './clinica-activa.service';
import { LoggerService } from '../../services/logger.service';
import { TimezoneService } from '../../services/timezone.service';

const MODO_KEY = 'kengo:modo';

describe('SessionService — sincronizador de modo', () => {
  let hasStoredSession: boolean;
  let convexStub: { query: jasmine.Spy };

  function setup(clinicaActiva: string | null): SessionService {
    convexStub = { query: jasmine.createSpy('query') };
    TestBed.configureTestingModule({
      providers: [
        { provide: ConvexService, useValue: convexStub },
        {
          provide: BetterAuthService,
          useValue: { hasStoredSession: () => hasStoredSession },
        },
        {
          provide: ClinicaActivaService,
          useValue: {
            selectedClinicaId: signal(clinicaActiva),
            clear: () => undefined,
          },
        },
        {
          provide: LoggerService,
          useValue: { warn: () => undefined, error: () => undefined },
        },
        {
          provide: TimezoneService,
          useValue: { syncWithBackend: () => Promise.resolve() },
        },
      ],
    });
    return TestBed.inject(SessionService);
  }

  function usuarioConvex(puestos: ('fisio' | 'admin' | 'paciente')[]) {
    return {
      _id: 'u1',
      firstName: 'Ana',
      lastName: 'Pérez',
      email: 'ana@test.local',
      clinicas: puestos.map((puesto, i) => ({ clinicId: `c${i + 1}`, puesto })),
    };
  }

  beforeEach(() => {
    localStorage.removeItem('kengo:user-cache:v1');
    localStorage.setItem(MODO_KEY, 'fisio');
    hasStoredSession = false;
  });

  afterEach(() => {
    localStorage.removeItem(MODO_KEY);
    localStorage.removeItem('kengo:user-cache:v1');
  });

  it('conserva el modo fisio guardado mientras el usuario aún no está cargado', () => {
    const session = setup('c2');
    TestBed.tick();

    expect(session.rolUsuario()).toBe('fisio');
    expect(localStorage.getItem(MODO_KEY)).toBe('fisio');
  });

  it('mantiene el modo fisio al cargarse un usuario que puede alternar', async () => {
    const session = setup('c2');
    TestBed.tick();

    hasStoredSession = true;
    convexStub.query.and.resolveTo(usuarioConvex(['paciente', 'fisio']));
    await session.cargarMiUsuario();
    TestBed.tick();

    expect(session.rolUsuario()).toBe('fisio');
    expect(localStorage.getItem(MODO_KEY)).toBe('fisio');
  });

  it('fuerza el modo paciente al cargarse un usuario que solo es paciente', async () => {
    const session = setup(null);
    TestBed.tick();

    hasStoredSession = true;
    convexStub.query.and.resolveTo(usuarioConvex(['paciente']));
    await session.cargarMiUsuario();
    TestBed.tick();

    expect(session.rolUsuario()).toBe('paciente');
    expect(localStorage.getItem(MODO_KEY)).toBeNull();
  });

  it('no se queda colgado si la query del usuario no responde: rechaza a los 8 s sin purgar la sesión', fakeAsync(() => {
    const session = setup(null);
    TestBed.tick();

    hasStoredSession = true;
    convexStub.query.and.returnValue(new Promise(() => undefined));
    let resuelto = false;
    void session.cargarMiUsuario().then(() => (resuelto = true));

    tick(CARGAR_USUARIO_TIMEOUT_MS - 1);
    expect(resuelto).toBeFalse();
    expect(session.sesionInicializada()).toBeFalse();

    tick(1);
    expect(resuelto).toBeTrue();
    expect(session.sesionInicializada()).toBeTrue();
    expect(session.errorConexion()).toBeTrue();
    expect(localStorage.getItem(MODO_KEY)).toBe('fisio');
  }));
});
