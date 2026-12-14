import { Injectable, inject } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  CanActivate,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { AuthService } from '../auth/services/auth.service';
import { SessionService } from '../auth/services/session.service';
import { ClinicaActivaService } from '../auth/services/clinica-activa.service';

/**
 * Garantiza que existe una clínica activa válida antes de entrar a rutas
 * operativas (listas, dashboard, planes, sesiones).
 *
 *   - Sin clínicas → deja pasar (OnboardingGuard se encarga de redirigir).
 *   - 1 clínica → la autoselección de `ClinicasService` ya la fija; si por
 *     timing aún no se ha hecho, deja pasar (el effect la fijará).
 *   - >1 clínicas con activa válida → ok.
 *   - >1 clínicas sin activa válida → redirige a /seleccionar-clinica
 *     pasando la URL solicitada como `next` para retomar la navegación.
 *
 * Angular evalúa en paralelo los `canActivate` de una ruta: se espera a
 * `iniciarApp()` (deduplicada) antes de leer las clínicas, porque con el
 * usuario aún sin cargar la lista sale vacía y el guard dejaba pasar.
 */
@Injectable({ providedIn: 'root' })
export class ClinicaActivaGuard implements CanActivate {
  private auth = inject(AuthService);
  private session = inject(SessionService);
  private clinicaActiva = inject(ClinicaActivaService);
  private router = inject(Router);

  async canActivate(
    _route: ActivatedRouteSnapshot,
    state: RouterStateSnapshot,
  ): Promise<boolean | UrlTree> {
    await this.auth.iniciarApp();

    const clinicas = this.session.misclinicas();
    if (clinicas.length === 0) return true;
    if (clinicas.length === 1) return true;

    const activa = this.clinicaActiva.selectedClinicaId();
    if (activa && clinicas.some((c) => c.clinicId === activa)) return true;

    return this.router.createUrlTree(['/seleccionar-clinica'], {
      queryParams: { next: state.url },
    });
  }
}
