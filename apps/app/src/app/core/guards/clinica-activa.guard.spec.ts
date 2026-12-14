import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  Router,
  RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';

import { ClinicaActivaGuard } from './clinica-activa.guard';
import { AuthService } from '../auth/services/auth.service';
import { SessionService } from '../auth/services/session.service';
import { ClinicaActivaService } from '../auth/services/clinica-activa.service';

interface Membresia {
  clinicId: string;
  puesto: string;
}

describe('ClinicaActivaGuard', () => {
  /** `iniciarApp` carga las clínicas al resolver, como en un arranque sin caché. */
  function setup(
    clinicasTrasIniciar: Membresia[],
    activa: string | null,
  ): ClinicaActivaGuard {
    const usuario = signal<{ clinicas: Membresia[] } | null>(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            iniciarApp: () =>
              Promise.resolve().then(() =>
                usuario.set({ clinicas: clinicasTrasIniciar }),
              ),
          },
        },
        {
          provide: SessionService,
          useValue: {
            misclinicas: computed(() => usuario()?.clinicas ?? []),
          },
        },
        {
          provide: ClinicaActivaService,
          useValue: { selectedClinicaId: signal(activa) },
        },
      ],
    });
    return TestBed.inject(ClinicaActivaGuard);
  }

  const route = {} as ActivatedRouteSnapshot;
  const state = { url: '/pacientes' } as RouterStateSnapshot;
  const dos: Membresia[] = [
    { clinicId: 'c1', puesto: 'fisio' },
    { clinicId: 'c2', puesto: 'admin' },
  ];

  function url(result: boolean | UrlTree): string | boolean {
    return result instanceof UrlTree
      ? TestBed.inject(Router).serializeUrl(result)
      : result;
  }

  it('pide clínica al usuario con varias y ninguna activa aunque aún no estuviera cargado', async () => {
    const guard = setup(dos, null);
    expect(url(await guard.canActivate(route, state))).toBe(
      '/seleccionar-clinica?next=%2Fpacientes',
    );
  });

  it('pide clínica si la activa guardada no es suya', async () => {
    const guard = setup(dos, 'otra');
    expect(url(await guard.canActivate(route, state))).toBe(
      '/seleccionar-clinica?next=%2Fpacientes',
    );
  });

  it('deja pasar con varias clínicas y una activa válida', async () => {
    const guard = setup(dos, 'c2');
    expect(url(await guard.canActivate(route, state))).toBe(true);
  });

  it('deja pasar con una sola clínica', async () => {
    const guard = setup([dos[0]], null);
    expect(url(await guard.canActivate(route, state))).toBe(true);
  });
});
