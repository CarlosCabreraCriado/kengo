import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  Router,
  UrlTree,
  provideRouter,
} from '@angular/router';

import { OnboardingGuard } from './onboarding.guard';
import { AuthService } from '../auth/services/auth.service';
import { SessionService } from '../auth/services/session.service';

interface UsuarioFake {
  clinicas: { clinicId: string; puesto: string }[];
}

describe('OnboardingGuard', () => {
  let usuario: ReturnType<typeof signal<UsuarioFake | null>>;

  /** `iniciarApp` carga el usuario al resolver, como en un arranque sin caché. */
  function setup(usuarioTrasIniciar: UsuarioFake | null): OnboardingGuard {
    usuario = signal<UsuarioFake | null>(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            iniciarApp: () =>
              Promise.resolve().then(() => usuario.set(usuarioTrasIniciar)),
          },
        },
        {
          provide: SessionService,
          useValue: {
            usuario,
            sinClinica: computed(() => {
              const u = usuario();
              return u !== null && u.clinicas.length === 0;
            }),
          },
        },
      ],
    });
    return TestBed.inject(OnboardingGuard);
  }

  function ruta(...segmentos: string[]): ActivatedRouteSnapshot {
    return {
      pathFromRoot: [
        { url: [] },
        ...segmentos.map((path) => ({ url: [{ path }] })),
      ],
    } as unknown as ActivatedRouteSnapshot;
  }

  function url(result: boolean | UrlTree): string | boolean {
    return result instanceof UrlTree
      ? TestBed.inject(Router).serializeUrl(result)
      : result;
  }

  it('manda a /onboarding al usuario sin clínica aunque aún no estuviera cargado', async () => {
    const guard = setup({ clinicas: [] });
    expect(url(await guard.canActivate(ruta('inicio')))).toBe('/onboarding');
  });

  it('deja pasar a /inicio al usuario con clínica', async () => {
    const guard = setup({ clinicas: [{ clinicId: 'c1', puesto: 'fisio' }] });
    expect(url(await guard.canActivate(ruta('inicio')))).toBe(true);
  });

  it('saca de /onboarding al usuario con clínica', async () => {
    const guard = setup({ clinicas: [{ clinicId: 'c1', puesto: 'fisio' }] });
    expect(url(await guard.canActivate(ruta('onboarding')))).toBe('/inicio');
  });
});
