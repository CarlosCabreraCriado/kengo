import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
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
  let convexStub: { query: Mock };
  let syncWithBackend: Mock;

  function setup(clinicaActiva: string | null): SessionService {
    convexStub = { query: vi.fn() };
    syncWithBackend = vi.fn().mockResolvedValue(undefined);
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
          useValue: { syncWithBackend },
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
    convexStub.query.mockResolvedValue(usuarioConvex(['paciente', 'fisio']));
    await session.cargarMiUsuario();
    TestBed.tick();

    expect(session.rolUsuario()).toBe('fisio');
    expect(localStorage.getItem(MODO_KEY)).toBe('fisio');
  });

  it('fuerza el modo paciente al cargarse un usuario que solo es paciente', async () => {
    const session = setup(null);
    TestBed.tick();

    hasStoredSession = true;
    convexStub.query.mockResolvedValue(usuarioConvex(['paciente']));
    await session.cargarMiUsuario();
    TestBed.tick();

    expect(session.rolUsuario()).toBe('paciente');
    expect(localStorage.getItem(MODO_KEY)).toBeNull();
  });

  it('sincroniza la zona horaria con la que ya tiene guardada el usuario', async () => {
    const session = setup('c1');
    hasStoredSession = true;
    convexStub.query.mockResolvedValue({
      ...usuarioConvex(['fisio']),
      timezone: 'Atlantic/Canary',
    });
    await session.cargarMiUsuario();

    expect(syncWithBackend).toHaveBeenCalledExactlyOnceWith('Atlantic/Canary');
  });

  it('impersonando no toca la zona horaria del usuario', async () => {
    const session = setup('c1');
    hasStoredSession = true;
    convexStub.query.mockResolvedValue(usuarioConvex(['paciente']));
    session.setImpersonacion({
      targetExternalId: 'x1',
      targetEmail: 'ana@test.local',
      targetNombre: 'Ana',
    });
    await session.cargarMiUsuario();
    session.clearImpersonacion();

    expect(syncWithBackend).not.toHaveBeenCalled();
  });

  it('no se queda colgado si la query del usuario no responde: rechaza a los 8 s sin purgar la sesión', async () => {
    vi.useFakeTimers();
    const session = setup(null);
    TestBed.tick();

    hasStoredSession = true;
    convexStub.query.mockReturnValue(new Promise(() => undefined));
    let resuelto = false;
    void session.cargarMiUsuario().then(() => (resuelto = true));

    await vi.advanceTimersByTimeAsync(CARGAR_USUARIO_TIMEOUT_MS - 1);
    expect(resuelto).toBe(false);
    expect(session.sesionInicializada()).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(resuelto).toBe(true);
    expect(session.sesionInicializada()).toBe(true);
    expect(session.errorConexion()).toBe(true);
    expect(localStorage.getItem(MODO_KEY)).toBe('fisio');
    expect(vi.getTimerCount()).toBe(0);
  });
});
