import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { SesionColaService } from '../data-access/sesion-cola.service';
import { Ui2ButtonComponent, Ui2CardComponent } from '../../../shared/ui-v2';

/**
 * Aviso de registros de sesión sin enviar (plan `prelanzamiento`, S06).
 *
 * - Con envíos en la cola persistente: texto y botón «Reintentar».
 * - Con registros que el servidor rechazó por antigüedad (más de 48 h): aviso
 *   de que no se pudieron guardar, que el paciente puede cerrar.
 *
 * Sin nada que contar no renderiza nada.
 */
@Component({
  selector: 'app-envios-pendientes-aviso',
  standalone: true,
  imports: [Ui2ButtonComponent, Ui2CardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cola.pendientes() > 0) {
      <ui2-card variant="tinted" [padding]="14">
        <div class="flex items-center gap-3" role="status">
          <span
            class="material-symbols-outlined text-ink-500"
            aria-hidden="true"
            >cloud_off</span
          >
          <p class="text-ink-700 m-0 flex-1 text-[13px] leading-snug">
            Tus registros se guardarán cuando vuelva la conexión.
          </p>
          <ui2-button
            variant="secondary"
            size="sm"
            [disabled]="reintentando()"
            (clicked)="reintentar()"
          >
            Reintentar
          </ui2-button>
        </div>
      </ui2-card>
    }
    @if (cola.descartados() > 0) {
      <ui2-card [padding]="14">
        <div class="flex items-center gap-3" role="alert">
          <span
            class="material-symbols-outlined text-warning"
            aria-hidden="true"
            >error</span
          >
          <p class="text-ink-700 m-0 flex-1 text-[13px] leading-snug">
            Algunos registros tenían más de 48 horas y no se pudieron guardar.
          </p>
          <button
            type="button"
            class="material-symbols-outlined text-ink-400"
            aria-label="Cerrar aviso"
            (click)="cola.olvidarDescartados()"
          >
            close
          </button>
        </div>
      </ui2-card>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    :host:empty {
      display: none;
    }
    button {
      background: none;
      border: 0;
      padding: 4px;
      cursor: pointer;
    }
  `,
})
export class EnviosPendientesAvisoComponent {
  protected readonly cola = inject(SesionColaService);
  protected readonly reintentando = signal(false);

  async reintentar(): Promise<void> {
    this.reintentando.set(true);
    try {
      await this.cola.reintentar();
    } finally {
      this.reintentando.set(false);
    }
  }
}
