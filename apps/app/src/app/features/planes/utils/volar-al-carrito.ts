/**
 * Animación "vuela al carrito" del alta rápida desde la lista del catálogo.
 *
 * Crea un fantasma con la miniatura del ejercicio (o un punto coral si no hay
 * portada) sobre su posición actual y lo lleva en arco hasta la pestaña
 * lateral del carrito, donde el contador hace un pequeño rebote al llegar.
 *
 * Usa la Web Animations API y un nodo `position: fixed` añadido a `body`, así
 * que no depende del layout de la tarjeta ni de la change detection. Si el
 * usuario prefiere movimiento reducido, si falta la API o si alguno de los dos
 * extremos no está visible, no hace nada: el estado del botón y el toast ya
 * confirman el alta.
 */

const DURACION_VUELO_MS = 600;
const DURACION_REBOTE_MS = 380;
/** Altura extra (px) del arco en el punto medio del vuelo. */
const ALTURA_ARCO_PX = 48;
const TAMANO_MAX_PX = 88;

export function volarAlCarrito(
  origen: HTMLElement,
  destino: HTMLElement,
): void {
  const doc = origen.ownerDocument;
  const win = doc.defaultView;
  if (!win || typeof origen.animate !== 'function') return;
  if (win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  const desde = origen.getBoundingClientRect();
  const hasta = destino.getBoundingClientRect();
  if (!desde.width || !desde.height || !hasta.width || !hasta.height) return;

  const tamano = Math.min(desde.width, desde.height, TAMANO_MAX_PX);
  const cx = desde.left + desde.width / 2;
  const cy = desde.top + desde.height / 2;
  const dx = hasta.left + hasta.width / 2 - cx;
  const dy = hasta.top + hasta.height / 2 - cy;

  const fantasma = crearFantasma(doc, origen, tamano);
  fantasma.style.left = `${cx - tamano / 2}px`;
  fantasma.style.top = `${cy - tamano / 2}px`;
  doc.body.appendChild(fantasma);

  const vuelo = fantasma.animate(
    [
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      {
        transform: `translate(${dx / 2}px, ${dy / 2 - ALTURA_ARCO_PX}px) scale(0.55)`,
        opacity: 0.95,
        offset: 0.5,
      },
      { transform: `translate(${dx}px, ${dy}px) scale(0.15)`, opacity: 0.5 },
    ],
    { duration: DURACION_VUELO_MS, easing: 'ease-in' },
  );

  vuelo.onfinish = () => {
    fantasma.remove();
    rebotar(destino);
  };
  vuelo.oncancel = () => fantasma.remove();
}

function crearFantasma(
  doc: Document,
  origen: HTMLElement,
  tamano: number,
): HTMLElement {
  const fantasma = doc.createElement('div');
  fantasma.setAttribute('aria-hidden', 'true');
  const s = fantasma.style;
  s.position = 'fixed';
  s.width = `${tamano}px`;
  s.height = `${tamano}px`;
  s.pointerEvents = 'none';
  s.overflow = 'hidden';
  s.setProperty('z-index', 'var(--z-toast)');
  s.boxShadow = 'var(--shadow-card-strong, 0 8px 24px rgba(0, 0, 0, 0.18))';
  s.willChange = 'transform, opacity';

  const img = origen.querySelector('img');
  const src = img?.currentSrc || img?.src;
  if (src) {
    s.borderRadius = '14px';
    const copia = doc.createElement('img');
    copia.src = src;
    copia.alt = '';
    copia.style.width = '100%';
    copia.style.height = '100%';
    copia.style.objectFit = 'cover';
    fantasma.appendChild(copia);
  } else {
    s.borderRadius = '9999px';
    s.background = 'var(--kengo-primary)';
  }
  return fantasma;
}

/**
 * Rebote del contador de la pestaña. Nunca se anima la pestaña en sí: su
 * `transform: translateY(-50%)` la centra y la animación lo pisaría.
 */
function rebotar(destino: HTMLElement): void {
  const badge = destino.querySelector<HTMLElement>('.ui2-cart__tab-badge');
  badge?.animate(
    [
      { transform: 'scale(1)' },
      { transform: 'scale(1.45)', offset: 0.4 },
      { transform: 'scale(1)' },
    ],
    { duration: DURACION_REBOTE_MS, easing: 'ease-out' },
  );
}
