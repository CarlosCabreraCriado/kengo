import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
  computed,
  OnInit,
} from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import { rawAssetUrl } from '../../../core/utils/asset-url';
import { Ui2AvatarComponent } from '../../ui-v2/avatar/avatar.component';

import { SessionService } from '../../../core/auth/services/session.service';
import { ClinicaActivaService } from '../../../core/auth/services/clinica-activa.service';
import { ConvexService } from '../../../core/convex/convex.service';
import { LoggerService } from '../../../core/services/logger.service';
import { Usuario } from '../../../../types/global';
import { api } from '../../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../../convex/_generated/dataModel';

@Component({
  selector: 'app-selector-paciente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [Ui2AvatarComponent],
  template: `
    <div class="selector-dialog">
      <!-- Header -->
      <header class="dialog-header">
        <div class="header-icon">
          <span class="material-symbols-outlined">person_search</span>
        </div>
        <h2 class="header-title">Seleccionar paciente</h2>
        <button
          type="button"
          class="close-btn"
          (click)="cerrar()"
          aria-label="Cerrar"
        >
          <span class="material-symbols-outlined">close</span>
        </button>
      </header>

      <!-- Search -->
      <div class="search-container">
        <span class="material-symbols-outlined search-icon">search</span>
        <input
          type="text"
          class="search-input"
          [value]="busqueda()"
          (input)="busqueda.set($any($event.target).value)"
          placeholder="Buscar por nombre o email..."
        />
        @if (busqueda()) {
          <button type="button" class="clear-btn" (click)="busqueda.set('')">
            <span class="material-symbols-outlined">close</span>
          </button>
        }
      </div>

      <!-- Content -->
      <div class="dialog-content">
        @if (isLoading()) {
          <div class="loading-state">
            <div class="spinner"></div>
            <span>Cargando pacientes...</span>
          </div>
        } @else if (idsClinicas().length === 0) {
          <div class="empty-state">
            <span class="material-symbols-outlined empty-icon">apartment</span>
            <p>Necesitas seleccionar una clínica activa para ver pacientes</p>
          </div>
        } @else if (pacientesFiltrados().length === 0) {
          <div class="empty-state">
            <span class="material-symbols-outlined empty-icon">person_off</span>
            <p>No se encontraron pacientes</p>
          </div>
        } @else {
          <div class="pacientes-list">
            @for (paciente of pacientesFiltrados(); track paciente.id) {
              <button
                type="button"
                class="paciente-item"
                [class.selected]="selectedId() === paciente.id"
                (click)="selectPaciente(paciente)"
              >
                <ui2-avatar
                  class="paciente-avatar"
                  [name]="nombreCompleto(paciente)"
                  [src]="avatarUrl(paciente)"
                  size="lg"
                  [border]="true"
                ></ui2-avatar>
                <div class="paciente-info">
                  <span class="paciente-name">
                    {{ paciente.first_name }} {{ paciente.last_name }}
                  </span>
                  @if (paciente.email) {
                    <span class="paciente-email">{{ paciente.email }}</span>
                  }
                </div>
                @if (selectedId() === paciente.id) {
                  <span class="material-symbols-outlined check-icon"
                    >check_circle</span
                  >
                }
              </button>
            }
          </div>
        }
      </div>

      <!-- Footer -->
      <footer class="dialog-footer">
        <button type="button" class="btn-cancel" (click)="cerrar()">
          Cancelar
        </button>
        <button
          type="button"
          class="btn-confirm"
          [disabled]="!selectedId()"
          (click)="confirmar()"
        >
          <span class="material-symbols-outlined">check</span>
          Seleccionar
        </button>
      </footer>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }

      .selector-dialog {
        display: flex;
        flex-direction: column;
        width: 100%;
        max-width: 500px;
        max-height: 80vh;
        margin: auto;
        background: rgba(255, 255, 255, 0.95);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border-radius: 1.5rem;
        border: 1px solid rgba(255, 255, 255, 0.3);
        box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
        overflow: hidden;
      }

      .dialog-header {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        padding: 1.25rem 1.5rem;
        border-bottom: 1px solid rgba(0, 0, 0, 0.06);
      }

      .header-icon {
        width: 2.5rem;
        height: 2.5rem;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 0.75rem;
        background: linear-gradient(
          135deg,
          rgba(var(--kengo-primary-rgb), 0.12) 0%,
          rgba(239, 192, 72, 0.08) 100%
        );
      }

      .header-icon .material-symbols-outlined {
        font-size: 1.25rem;
        color: var(--kengo-primary);
      }

      .header-title {
        flex: 1;
        margin: 0;
        font-size: 1.125rem;
        font-weight: 600;
        color: #27272a;
      }

      .close-btn {
        width: 2.25rem;
        height: 2.25rem;
        display: flex;
        align-items: center;
        justify-content: center;
        border: none;
        border-radius: 50%;
        background: transparent;
        color: #71717a;
        cursor: pointer;
        transition: all 0.2s ease;
      }

      .close-btn:hover {
        background: rgba(0, 0, 0, 0.05);
        color: #27272a;
      }

      .search-container {
        position: relative;
        margin: 1rem 1.5rem;
      }

      .search-icon {
        position: absolute;
        left: 1rem;
        top: 50%;
        transform: translateY(-50%);
        font-size: 1.25rem;
        color: #a1a1aa;
      }

      .search-input {
        width: 100%;
        padding: 0.875rem 2.75rem 0.875rem 3rem;
        border: 1.5px solid rgba(0, 0, 0, 0.08);
        border-radius: 9999px;
        font-size: 0.9375rem;
        background: rgba(255, 255, 255, 0.8);
        color: #27272a;
        transition: all 0.2s ease;
      }

      .search-input::placeholder {
        color: #a1a1aa;
      }

      .search-input:focus {
        outline: none;
        border-color: var(--kengo-primary);
        box-shadow: 0 0 0 3px rgba(var(--kengo-primary-rgb), 0.1);
      }

      .clear-btn {
        position: absolute;
        right: 0.75rem;
        top: 50%;
        transform: translateY(-50%);
        width: 1.75rem;
        height: 1.75rem;
        display: flex;
        align-items: center;
        justify-content: center;
        border: none;
        border-radius: 50%;
        background: rgba(0, 0, 0, 0.05);
        color: #71717a;
        cursor: pointer;
      }

      .clear-btn .material-symbols-outlined {
        font-size: 1rem;
      }

      .dialog-content {
        flex: 1;
        overflow-y: auto;
        padding: 0 1.5rem;
        max-height: 50vh;
      }

      .loading-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 3rem 1rem;
        gap: 1rem;
        color: #71717a;
      }

      .spinner {
        width: 2rem;
        height: 2rem;
        border: 3px solid rgba(var(--kengo-primary-rgb), 0.2);
        border-top-color: var(--kengo-primary);
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
      }

      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }

      .empty-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 3rem 1rem;
        text-align: center;
      }

      .empty-icon {
        font-size: 3.5rem;
        color: #d4d4d8;
        margin-bottom: 0.75rem;
      }

      .empty-state p {
        margin: 0;
        color: #71717a;
      }

      .pacientes-list {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
        padding-bottom: 1rem;
      }

      .paciente-item {
        display: flex;
        align-items: center;
        gap: 0.875rem;
        width: 100%;
        padding: 0.875rem;
        border: 1.5px solid rgba(0, 0, 0, 0.06);
        border-radius: 1rem;
        background: rgba(255, 255, 255, 0.6);
        cursor: pointer;
        transition: all 0.2s ease;
        text-align: left;
      }

      .paciente-item:hover {
        border-color: rgba(var(--kengo-primary-rgb), 0.3);
        background: rgba(var(--kengo-primary-rgb), 0.04);
      }

      .paciente-item.selected {
        border-color: var(--kengo-primary);
        background: rgba(var(--kengo-primary-rgb), 0.08);
      }

      .paciente-avatar {
        flex-shrink: 0;
      }

      .paciente-info {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 0.125rem;
      }

      .paciente-name {
        font-weight: 500;
        color: #27272a;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .paciente-email {
        font-size: 0.8125rem;
        color: #71717a;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .check-icon {
        font-size: 1.5rem;
        color: var(--kengo-primary);
        font-variation-settings: 'FILL' 1;
      }

      .dialog-footer {
        display: flex;
        justify-content: flex-end;
        gap: 0.75rem;
        padding: 1.25rem 1.5rem;
        border-top: 1px solid rgba(0, 0, 0, 0.06);
      }

      .btn-cancel,
      .btn-confirm {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
        padding: 0.75rem 1.25rem;
        border-radius: 0.75rem;
        font-size: 0.9375rem;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.2s ease;
      }

      .btn-cancel {
        background: transparent;
        border: 1.5px solid rgba(0, 0, 0, 0.1);
        color: #52525b;
      }

      .btn-cancel:hover {
        background: rgba(0, 0, 0, 0.04);
        border-color: rgba(0, 0, 0, 0.15);
      }

      .btn-confirm {
        background: linear-gradient(
          135deg,
          var(--kengo-primary) 0%,
          var(--kengo-primary-dark) 100%
        );
        border: none;
        color: white;
        box-shadow: 0 4px 12px rgba(var(--kengo-primary-rgb), 0.35);
      }

      .btn-confirm:hover:not(:disabled) {
        transform: translateY(-1px);
        box-shadow: 0 6px 16px rgba(var(--kengo-primary-rgb), 0.45);
      }

      .btn-confirm:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }

      .btn-confirm .material-symbols-outlined {
        font-size: 1.125rem;
      }
    `,
  ],
})
export class SelectorPacienteComponent implements OnInit {
  private dialogRef = inject(DialogRef<Usuario>);
  private sessionService = inject(SessionService);
  private clinicaActiva = inject(ClinicaActivaService);
  private convex = inject(ConvexService);
  private logger = inject(LoggerService);

  busqueda = signal('');

  isLoading = signal(false);
  pacientes = signal<Usuario[]>([]);
  selectedId = signal<string | null>(null);
  selectedPaciente = signal<Usuario | null>(null);

  idsClinicas = computed<string[]>(() => {
    const activeId = this.clinicaActiva.selectedClinicaId();
    return activeId ? [activeId] : [];
  });

  pacientesFiltrados = computed(() => {
    const q = this.busqueda().toLowerCase().trim();
    if (!q) return this.pacientes();
    return this.pacientes().filter(
      (p) =>
        p.first_name?.toLowerCase().includes(q) ||
        p.last_name?.toLowerCase().includes(q) ||
        p.email?.toLowerCase().includes(q),
    );
  });

  ngOnInit() {
    this.loadPacientes();
  }

  async loadPacientes() {
    const cids = this.idsClinicas();
    if (!cids || cids.length === 0) return;

    this.isLoading.set(true);
    try {
      const result = await this.convex.query(
        api.users.queries.listPatientsByClinic,
        { clinicIds: cids as Id<'clinics'>[], limit: 500 },
      );

      const usuarios = (result?.results ?? []).map((u) =>
        this.sessionService.transformarUsuarioConvex(u),
      );

      this.pacientes.set(usuarios);
    } catch (error) {
      this.logger.error('Error cargando pacientes:', error);
    } finally {
      this.isLoading.set(false);
    }
  }

  selectPaciente(paciente: Usuario) {
    this.selectedId.set(paciente.id);
    this.selectedPaciente.set(paciente);
  }

  confirmar() {
    const paciente = this.selectedPaciente();
    if (paciente) {
      this.dialogRef.close(paciente);
    }
  }

  cerrar() {
    this.dialogRef.close();
  }

  /** URL sin transformar: `ui2-avatar` la pasa por NgOptimizedImage. */
  avatarUrl(p: Usuario): string | null {
    return p?.avatar ? rawAssetUrl(p.avatar) : null;
  }

  nombreCompleto(p: Usuario): string {
    return [p?.first_name, p?.last_name].filter(Boolean).join(' ');
  }
}
