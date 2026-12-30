import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { Ui2MessageBubbleComponent } from '../../../../shared/ui-v2';
import { ChatDaySeparatorComponent } from '../chat-day-separator/chat-day-separator.component';
import { MensajesService } from '../../data-access/mensajes.service';
import type { ThreadItem } from '../../data-access/models/message.model';

/** Distancia (px) al borde que cuenta como «arriba» o «abajo del todo». */
const UMBRAL_BORDE_PX = 80;

@Component({
  selector: 'app-chat-thread',
  standalone: true,
  imports: [Ui2MessageBubbleComponent, ChatDaySeparatorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      #scroller
      class="thread"
      [class.thread--mobile]="mobile()"
      (scroll)="onScroll()"
    >
      @if (mensajes.loadingOlder()) {
        <p class="thread__older" role="status">Cargando mensajes anteriores…</p>
      } @else if (mensajes.canLoadOlder()) {
        <button
          type="button"
          class="thread__older"
          (click)="cargarAnteriores()"
        >
          Cargar mensajes anteriores
        </button>
      }
      @for (item of items(); track trackItem(item)) {
        @if (item.kind === 'day') {
          <app-chat-day-separator [label]="item.label"></app-chat-day-separator>
        } @else {
          <ui2-message-bubble
            [from]="mensajes.isFromMe(item.message) ? 'me' : 'fisio'"
            [text]="item.message.text"
            [time]="mensajes.formatHour(item.message.timestamp)"
            [read]="!!item.message.readAt"
          ></ui2-message-bubble>
        }
      }
      @if (items().length === 0) {
        <div class="thread__empty">
          <p>Empieza la conversación.</p>
        </div>
      }
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
        height: 100%;
        width: 100%;
      }
      .thread {
        height: 100%;
        overflow-y: auto;
        padding: 18px 24px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        background: linear-gradient(
          180deg,
          transparent 0%,
          rgba(255, 255, 255, 0.3) 100%
        );
      }
      .thread--mobile {
        padding: 14px 16px;
      }
      .thread__older {
        align-self: center;
        margin: 0 0 4px;
        padding: 4px 10px;
        border: 0;
        background: none;
        color: var(--ink-400);
        font-size: 12px;
      }
      button.thread__older {
        cursor: pointer;
        text-decoration: underline;
      }
      .thread__empty {
        flex: 1;
        display: grid;
        place-items: center;
        color: var(--ink-400);
        font-size: 13px;
      }
    `,
  ],
})
export class ChatThreadComponent {
  protected mensajes = inject(MensajesService);
  private injector = inject(Injector);

  readonly items = input.required<ThreadItem[]>();
  readonly mobile = input<boolean>(false);

  private readonly scroller = viewChild<ElementRef<HTMLDivElement>>('scroller');

  /** Id del primer y último mensaje pintados la vez anterior. */
  private primerIdPrevio: string | null = null;
  private ultimoIdPrevio: string | null = null;
  /** El usuario estaba al final del hilo antes del último cambio. */
  private cercaDelFinal = true;
  /** Medidas tomadas al pedir anteriores, para no saltar al pintarlos. */
  private restaurar: { scrollHeight: number; scrollTop: number } | null = null;

  constructor() {
    effect(() => {
      const items = this.items();
      afterNextRender(() => this.trasPintar(items), {
        injector: this.injector,
      });
    });
  }

  trackItem(item: ThreadItem): string {
    return item.kind === 'day' ? `day-${item.key}` : `msg-${item.message.id}`;
  }

  onScroll(): void {
    const el = this.scroller()?.nativeElement;
    if (!el) return;
    this.cercaDelFinal =
      el.scrollHeight - el.scrollTop - el.clientHeight < UMBRAL_BORDE_PX;
    if (el.scrollTop < UMBRAL_BORDE_PX) this.cargarAnteriores();
  }

  cargarAnteriores(): void {
    if (this.restaurar || !this.mensajes.canLoadOlder()) return;
    const el = this.scroller()?.nativeElement;
    if (!el) return;
    const medidas = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    if (this.mensajes.loadOlder()) this.restaurar = medidas;
  }

  private trasPintar(items: ThreadItem[]): void {
    const el = this.scroller()?.nativeElement;
    if (!el) return;

    const mensajes = items.filter((i) => i.kind === 'message');
    const primerId = mensajes[0]?.message.id ?? null;
    const ultimoId = mensajes[mensajes.length - 1]?.message.id ?? null;

    if (primerId === null) {
      // Hilo vacío o cambio de conversación: empezar de cero.
      this.restaurar = null;
      this.cercaDelFinal = true;
    } else if (this.primerIdPrevio === null) {
      this.scrollToBottom(el);
    } else if (this.restaurar && primerId !== this.primerIdPrevio) {
      // Han llegado mensajes anteriores arriba: mantener a la vista lo que
      // se estaba leyendo.
      el.scrollTop =
        el.scrollHeight -
        this.restaurar.scrollHeight +
        this.restaurar.scrollTop;
      this.restaurar = null;
    } else if (ultimoId !== this.ultimoIdPrevio) {
      // Mensaje nuevo al final: seguirlo si se estaba abajo o si es mío.
      const ultimo = mensajes[mensajes.length - 1].message;
      if (this.cercaDelFinal || this.mensajes.isFromMe(ultimo)) {
        this.scrollToBottom(el);
      }
    }

    if (this.restaurar && !this.mensajes.loadingOlder()) {
      // La petición terminó sin traer nada nuevo arriba.
      this.restaurar = null;
    }

    this.primerIdPrevio = primerId;
    this.ultimoIdPrevio = ultimoId;

    // Si la primera página no llena la pantalla no habrá scroll que dispare
    // la carga: pedir la anterior directamente.
    if (primerId !== null && el.scrollHeight <= el.clientHeight) {
      this.cargarAnteriores();
    }
  }

  private scrollToBottom(el: HTMLDivElement): void {
    el.scrollTop = el.scrollHeight;
    this.cercaDelFinal = true;
  }
}
