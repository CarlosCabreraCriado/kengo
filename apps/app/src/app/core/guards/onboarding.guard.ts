import { Injectable, inject } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  CanActivate,
  Router,
  UrlTree,
} from '@angular/router';
import { AuthService } from '../auth/services/auth.service';
import { SessionService } from '../auth/services/session.service';

/**
 * Redirige usuarios autenticados según su pertenencia a clínicas:
 * - En `/inicio*` sin clínica → `/onboarding`.
 * - En `/onboarding*` con al menos una clínica → `/inicio`.
 *
 * Angular evalúa en paralelo los `canActivate` de una ruta, así que este guard
 * no puede contar con que `AuthGuard` haya cargado ya el usuario: espera a
 * `iniciarApp()` (deduplicada) antes de decidir. Sin esa espera, en un
 * arranque sin caché `sinClinica()` es false con el usuario aún null y el
 * usuario sin clínica entraba en `/inicio`.
 */
@Injectable({ providedIn: 'root' })
export class OnboardingGuard implements CanActivate {
  private auth = inject(AuthService);
  private sessionService = inject(SessionService);
  private router = inject(Router);

  async canActivate(route: ActivatedRouteSnapshot): Promise<boolean | UrlTree> {
    await this.auth.iniciarApp();

    const url =
      '/' +
      route.pathFromRoot
        .map((r) => r.url.map((s) => s.path).join('/'))
        .filter(Boolean)
        .join('/');

    const sinClinica = this.sessionService.sinClinica();
    const enOnboarding = url.startsWith('/onboarding');

    if (enOnboarding && !sinClinica) {
      return this.router.createUrlTree(['/inicio']);
    }
    if (!enOnboarding && sinClinica) {
      return this.router.createUrlTree(['/onboarding']);
    }
    return true;
  }
}
