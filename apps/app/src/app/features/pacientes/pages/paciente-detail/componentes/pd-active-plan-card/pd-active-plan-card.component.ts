import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
} from '@angular/core';
import { Plan } from '../../../../../../../types/global';

function formatYmdShort(s: string | null | undefined): string {
  if (!s) return '';
  // Fecha CIVIL anclada a 12:00 UTC → formatear SIEMPRE con timeZone UTC
  // (sin ella, en TZ +12..+14 el label saltaba al día siguiente).
  return ymdToDateForDisplay(s).toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
import {
  Ui2ButtonComponent,
  Ui2CardComponent,
  Ui2EmptyStateComponent,
  Ui2ProgressRingComponent,
  Ui2SkeletonComponent,
} from '../../../../../../shared/ui-v2';
import {
  daysBetweenYMD,
  getTodayYmd,
  patientTzOf,
  ymdToDateForDisplay,
} from '../../../../../../shared/utils/date-tz.util';

@Component({
  selector: 'app-pd-active-plan-card',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    Ui2ButtonComponent,
    Ui2CardComponent,
    Ui2EmptyStateComponent,
    Ui2ProgressRingComponent,
    Ui2SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bare()) {
      <ng-container [ngTemplateOutlet]="content"></ng-container>
    } @else {
      <ui2-card [variant]="plan() ? 'tinted' : 'default'" [padding]="20">
        <span class="apc-overline">Plan activo</span>
        <ng-container [ngTemplateOutlet]="content"></ng-container>
      </ui2-card>
    }

    <ng-template #content>
      @if (isLoading()) {
        <div class="apc-body">
          <ui2-skeleton variant="circle" width="92px" height="92px" />
          <div class="apc-meta">
            <ui2-skeleton width="140px" height="17px" /><br />
            <ui2-skeleton class="apc-dates" width="90px" height="11px" />
          </div>
        </div>
        <ui2-skeleton variant="block" height="44px" radius="14px" />
      } @else if (!plan()) {
        <ui2-empty-state
          icon="event_note"
          title="Sin plan activo"
          message="Asigna un plan de tratamiento para empezar."
          actionLabel="Asignar plan"
          actionIcon="add"
          (action)="crearPlan.emit()"
        />
      } @else {
        <div class="apc-body">
          <ui2-progress-ring
            [size]="92"
            [stroke]="10"
            [value]="progress()"
            color="var(--kengo-primary)"
          >
            <span class="apc-ring__pct"
              >{{ Math.round(progress() * 100) }}%</span
            >
          </ui2-progress-ring>
          <div class="apc-meta">
            <h3 class="apc-name">{{ plan()!.titulo }}</h3>
            <p class="apc-dates">{{ formatRange() }}</p>
            @if (daysLeft() !== null) {
              <p class="apc-days" [class.apc-days--late]="daysLeft()! < 0">
                @if (daysLeft()! >= 0) {
                  {{ daysLeft() }} día{{
                    daysLeft() === 1 ? '' : 's'
                  }}
                  restante{{ daysLeft() === 1 ? '' : 's' }}
                } @else {
                  Finalizado hace {{ -daysLeft()! }} día{{
                    -daysLeft()! === 1 ? '' : 's'
                  }}
                }
              </p>
            }
          </div>
        </div>
        <ui2-button
          variant="primary"
          size="md"
          iconLeft="open_in_new"
          [fullWidth]="true"
          (clicked)="verPlan.emit(plan()!)"
        >
          Abrir plan
        </ui2-button>
      }
    </ng-template>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .apc-overline {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 1px;
        text-transform: uppercase;
        color: var(--kengo-primary);
        display: block;
        margin-bottom: 12px;
      }
      .apc-body {
        display: flex;
        align-items: center;
        gap: 16px;
        margin-bottom: 14px;
      }
      .apc-ring__pct {
        font-family: KengoDisplay, kengoFont, sans-serif;
        font-size: 18px;
        font-weight: 700;
        color: var(--ink-900);
        line-height: 1;
      }
      .apc-meta {
        flex: 1;
        min-width: 0;
      }
      .apc-name {
        font-family: KengoDisplay, kengoFont, sans-serif;
        font-size: 17px;
        color: var(--ink-900);
        margin: 0;
        line-height: 1.15;
        text-transform: uppercase;
        letter-spacing: 0.3px;
      }
      .apc-dates {
        font-size: 11px;
        color: var(--ink-500);
        margin: 4px 0 2px;
        line-height: 1.3;
      }
      .apc-days {
        font-size: 11px;
        font-weight: 700;
        color: var(--success);
        margin: 0;
        line-height: 1.3;
      }
      .apc-days--late {
        color: var(--ink-400);
      }
    `,
  ],
})
export class PdActivePlanCardComponent {
  readonly plan = input<Plan | null>(null);
  readonly isLoading = input<boolean>(false);
  readonly bare = input<boolean>(false);
  /** TZ IANA del paciente dueño del plan (su "hoy"); null → fallback Madrid. */
  readonly patientTz = input<string | null>(null);
  readonly verPlan = output<Plan>();
  readonly crearPlan = output<void>();

  readonly Math = Math;

  private readonly hoy = computed(() =>
    getTodayYmd(patientTzOf({ timezone: this.patientTz() })),
  );

  readonly progress = computed<number>(() => {
    const p = this.plan();
    if (!p?.fechaInicio || !p?.fechaFin) return 0;
    const inicio = p.fechaInicio;
    const fin = p.fechaFin;
    const total = daysBetweenYMD(inicio, fin);
    if (total <= 0) return 1;
    const transcurrido = daysBetweenYMD(inicio, this.hoy());
    return Math.max(0, Math.min(1, transcurrido / total));
  });

  readonly daysLeft = computed<number | null>(() => {
    const p = this.plan();
    if (!p?.fechaFin) return null;
    return daysBetweenYMD(this.hoy(), p.fechaFin);
  });

  formatRange(): string {
    const p = this.plan();
    if (!p) return '';
    const a = formatYmdShort(p.fechaInicio);
    const b = formatYmdShort(p.fechaFin);
    return a && b ? `${a} → ${b}` : a || b || '';
  }
}
