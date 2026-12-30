import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Cream wellness background V2 — fondo cream-50 + dos blur blobs (coral top-right, ámbar bottom-left).
 * Posición fixed/absolute full-screen detrás del contenido.
 */
@Component({
  selector: 'ui2-cream-bg',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui2-cream-bg" aria-hidden="true">
      <span class="ui2-cream-bg__blob ui2-cream-bg__blob--coral"></span>
      <span class="ui2-cream-bg__blob ui2-cream-bg__blob--amber"></span>
    </div>
  `,
  styles: [
    `
      :host {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        /* En iOS WKWebView con viewport-fit=cover el initial containing block
         excluye la zona del safe-area-inset-bottom (home indicator), así
         que un position:fixed inset:0 termina antes del último píxel real
         del display. Forzamos la altura al "large viewport" para cubrir
         también esa banda. Fallback 100vh para navegadores sin lvh. */
        height: 100vh;
        height: 100lvh;
        z-index: 0;
        pointer-events: none;
      }
      .ui2-cream-bg {
        position: absolute;
        inset: 0;
        overflow: hidden;
        background: var(--cream-50);
      }
      .ui2-cream-bg__blob {
        position: absolute;
        border-radius: 50%;
        filter: blur(64px);
        opacity: 0.55;
      }
      .ui2-cream-bg__blob--coral {
        width: 60vmin;
        height: 60vmin;
        top: -10vmin;
        right: -15vmin;
        background: radial-gradient(
          circle at 30% 30%,
          var(--kengo-primary-light),
          transparent 70%
        );
      }
      .ui2-cream-bg__blob--amber {
        width: 55vmin;
        height: 55vmin;
        bottom: -12vmin;
        left: -10vmin;
        background: radial-gradient(
          circle at 70% 70%,
          var(--kengo-tertiary),
          transparent 70%
        );
        opacity: 0.4;
      }
      /* Android: \`filter: blur(64px)\` en una capa fija a pantalla completa
       exige una superficie fuera de pantalla que se recompone durante el
       scroll (ver la nota de \`html.platform-android\` en styles.css). Sin
       blur, un degradado que se apaga justo en el borde del círculo
       (\`closest-side\`) da casi el mismo halo sin coste de GPU. */
      :host-context(html.platform-android) .ui2-cream-bg__blob {
        filter: none;
      }
      :host-context(html.platform-android) .ui2-cream-bg__blob--coral {
        background: radial-gradient(
          closest-side,
          var(--kengo-primary-light),
          transparent
        );
      }
      :host-context(html.platform-android) .ui2-cream-bg__blob--amber {
        background: radial-gradient(
          closest-side,
          var(--kengo-tertiary),
          transparent
        );
      }
    `,
  ],
})
export class Ui2CreamBgComponent {}
