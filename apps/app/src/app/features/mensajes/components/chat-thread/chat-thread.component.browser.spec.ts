import type { Mock } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ChatThreadComponent } from './chat-thread.component';
import { MensajesService } from '../../data-access/mensajes.service';
import type { ThreadItem } from '../../data-access/models/message.model';

function mensajes(
  desde: number,
  hasta: number,
  senderId = 'otro',
): ThreadItem[] {
  const items: ThreadItem[] = [];
  for (let i = desde; i < hasta; i++) {
    items.push({
      kind: 'message',
      message: {
        id: `m${i}`,
        conversationId: 'c1',
        senderId,
        text: `Mensaje ${i}`,
        timestamp: new Date(2026, 11, 14, 10, 0, i).toISOString(),
      },
    });
  }
  return items;
}

const dia: ThreadItem = { kind: 'day', key: '2026-11-14', label: 'Hoy' };

describe('ChatThreadComponent — paginación', () => {
  let fixture: ComponentFixture<ChatThreadComponent>;
  let canLoadOlder: ReturnType<typeof signal<boolean>>;
  let loadingOlder: ReturnType<typeof signal<boolean>>;
  let loadOlder: Mock;

  beforeEach(async () => {
    canLoadOlder = signal(true);
    loadingOlder = signal(false);
    loadOlder = vi.fn().mockImplementation(() => {
      loadingOlder.set(true);
      return true;
    });
    await TestBed.configureTestingModule({
      imports: [ChatThreadComponent],
      providers: [
        {
          provide: MensajesService,
          useValue: {
            canLoadOlder,
            loadingOlder,
            loadOlder,
            isFromMe: (m: { senderId: string }) => m.senderId === 'yo',
            formatHour: () => '10:00',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ChatThreadComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.height = '300px';
    document.body.appendChild(host);
  });

  afterEach(() => {
    (fixture.nativeElement as HTMLElement).remove();
  });

  function scroller(): HTMLDivElement {
    return (fixture.nativeElement as HTMLElement).querySelector('.thread')!;
  }

  async function pintar(items: ThreadItem[]): Promise<void> {
    fixture.componentRef.setInput('items', items);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  it('abre abajo del todo y, al cargar anteriores, conserva lo que se estaba leyendo', async () => {
    await pintar([dia, ...mensajes(50, 100)]);
    const el = scroller();
    expect(el.scrollHeight).toBeGreaterThan(el.clientHeight);
    expect(el.scrollTop + el.clientHeight).toBeCloseTo(el.scrollHeight, -1);
    expect(loadOlder).not.toHaveBeenCalled();

    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll'));
    expect(loadOlder).toHaveBeenCalledTimes(1);

    const ancla = el.querySelector<HTMLElement>('ui2-message-bubble')!;
    const antes = ancla.getBoundingClientRect().top;

    loadingOlder.set(false);
    await pintar([dia, ...mensajes(0, 100)]);

    const despues = ancla.getBoundingClientRect().top;
    expect(Math.abs(despues - antes)).toBeLessThan(2);
    expect(el.scrollTop).toBeGreaterThan(0);
  });

  it('no pide anteriores cuando el hilo ya está completo', async () => {
    canLoadOlder.set(false);
    await pintar([dia, ...mensajes(0, 60)]);
    const el = scroller();
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll'));
    expect(loadOlder).not.toHaveBeenCalled();
  });

  it('sigue el final cuando llega un mensaje nuevo estando abajo', async () => {
    canLoadOlder.set(false);
    await pintar([dia, ...mensajes(0, 60)]);
    await pintar([dia, ...mensajes(0, 61)]);
    const el = scroller();
    expect(el.scrollTop + el.clientHeight).toBeCloseTo(el.scrollHeight, -1);
  });
});
