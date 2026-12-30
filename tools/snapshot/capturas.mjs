/** Capturas de cada recorrido, en móvil y en escritorio. */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import {
  DISPOSITIVOS,
  abrirContexto,
  configFiltro,
  esperarContenido,
  estadoPara,
} from './base.mjs';
import { RECORRIDOS } from './recorridos.mjs';

const EN_PARALELO = 8;
/** Alto máximo de una captura completa: el catálogo no acaba nunca. */
const ALTO_MAXIMO = 5200;

class Recorrido {
  constructor(pagina, opciones) {
    this.p = pagina;
    Object.assign(this, opciones);
    this.fotos = [];
    this.fallos = [];
  }

  get movil() {
    return this.dispositivo === 'movil';
  }

  async ir(ruta) {
    await this.p.goto(`${this.base}${ruta}`);
    await this.lista();
  }

  async lista(ms) {
    if (this.vista === 'web') {
      await this.p.waitForLoadState('networkidle');
      await this.p.waitForTimeout(ms ?? 500);
    } else await esperarContenido(this.p, ms);
    // Fuentes e imágenes visibles, con tope: una imagen rota no bloquea.
    await this.p.evaluate(async () => {
      await document.fonts.ready;
      const visibles = [...document.images].filter((i) => {
        const r = i.getBoundingClientRect();
        return r.bottom > 0 && r.top < innerHeight && !i.complete;
      });
      await Promise.race([
        Promise.all(
          visibles.map(
            (i) =>
              new Promise((ok) => {
                i.onload = i.onerror = ok;
              }),
          ),
        ),
        new Promise((ok) => setTimeout(ok, 6000)),
      ]);
    });
  }

  async foto(nombre, { completa = true, ms } = {}) {
    await this.lista(ms);
    await this.p.waitForTimeout(350);
    await this.#guardar(nombre);
    if (!completa) return;

    // El scroll vive en un <main> interior: se alarga la ventana lo que falte.
    const { width, height } = DISPOSITIVOS[this.dispositivo].viewport;
    const medir = () => {
      const raiz = document.scrollingElement;
      let mayor = raiz.scrollHeight - innerHeight;
      for (const el of document.querySelectorAll('main, section, div')) {
        const estilo = getComputedStyle(el);
        if (!/auto|scroll/.test(estilo.overflowY)) continue;
        if (el.clientWidth < innerWidth * 0.5) continue;
        mayor = Math.max(mayor, el.scrollHeight - el.clientHeight);
      }
      return Math.max(0, mayor);
    };
    // Las tarjetas plegables se abren con animación: hasta que no crezca más.
    const falta = async () => {
      let antes = -1;
      for (let i = 0; i < 12; i++) {
        const ahora = await this.p.evaluate(medir);
        if (ahora === antes) break;
        antes = ahora;
        await this.p.waitForTimeout(250);
      }
      return antes;
    };
    // Al alargarla entran en pantalla tarjetas diferidas y vuelve a crecer.
    // Un resto pequeño no es una tarjeta, sino un alto relativo a la ventana.
    let alto = height;
    for (let i = 0; i < 4 && alto < ALTO_MAXIMO; i++) {
      const resto = await falta();
      if (resto < (i === 0 ? 40 : 200)) break;
      alto = Math.min(ALTO_MAXIMO, alto + resto);
      await this.p.setViewportSize({ width, height: alto });
      await this.lista(300);
      await this.p.waitForTimeout(350);
    }
    if (alto === height) return;
    await this.#guardar(`${nombre}-completa`);
    await this.p.setViewportSize({ width, height });
    await this.p.waitForTimeout(150);
  }

  /** Página entera con scroll normal, tras recorrerla para que se hidrate. */
  async entera(nombre) {
    await this.p.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
        scrollTo({ top: y, behavior: 'instant' });
        await new Promise((ok) => setTimeout(ok, 150));
      }
      scrollTo({ top: 0, behavior: 'instant' });
    });
    await this.lista(500);
    const archivo = path.join(this.carpeta, `${nombre}.png`);
    await this.p.screenshot({
      path: archivo,
      animations: 'disabled',
      fullPage: true,
    });
    this.fotos.push(path.relative(this.salida, archivo));
  }

  async #guardar(nombre) {
    const archivo = path.join(this.carpeta, `${nombre}.png`);
    // Los vídeos, siempre en el segundo 3 (empiezan en negro). A velocidad 0 y
    // no en pausa: la pausa cambiaría los botones del reproductor.
    await this.p.evaluate(() =>
      Promise.all(
        [...document.querySelectorAll('video')].map(async (v) => {
          const esperar = (evento, ms) =>
            Promise.race([
              new Promise((ok) =>
                v.addEventListener(evento, ok, { once: true }),
              ),
              new Promise((ok) => setTimeout(ok, ms)),
            ]);
          v.playbackRate = 0;
          if (v.readyState < 2) await esperar('loadeddata', 5000);
          const pintado = new Promise((ok) => v.requestVideoFrameCallback(ok));
          v.currentTime = Math.min(3, (v.duration || 6) / 2);
          await esperar('seeked', 5000);
          // `seeked` llega antes de que el fotograma esté en pantalla.
          await Promise.race([
            pintado,
            new Promise((ok) => setTimeout(ok, 1000)),
          ]);
          await new Promise((ok) => setTimeout(ok, 150));
        }),
      ),
    );
    await this.p.screenshot({ path: archivo, animations: 'disabled' });
    await this.p.evaluate(() => {
      for (const v of document.querySelectorAll('video')) v.playbackRate = 1;
    });
    this.fotos.push(path.relative(this.salida, archivo));
  }

  /** Un paso que falla se apunta y el recorrido sigue con el siguiente. */
  async paso(nombre, fn) {
    try {
      await fn();
    } catch (e) {
      this.fallos.push(`${nombre}: ${String(e.message).split('\n')[0]}`);
    }
  }

  async clic(rol, name, opciones = {}) {
    await this.p
      .getByRole(rol, { name, ...opciones })
      .filter({ visible: true })
      .first()
      .click({ timeout: 5000 });
  }

  async cerrar() {
    await this.p.keyboard.press('Escape');
    await this.p.waitForTimeout(400);
  }
}

/**
 * Última barrera antes de guardar nada: ni emails, ni enlaces de acceso, ni
 * «nombre apellido» reales en lo que han pintado las pantallas.
 */
function datosPersonales(respuestas, alias) {
  const plano = (s) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const inventados = new Set(alias.map((a) => plano(a.completo2)));
  const buscados = alias.flatMap((a) => {
    const [nombre, apellido] = plano(a.completo).trim().split(/\s+/);
    return [a.email && plano(a.email), apellido && `${nombre} ${apellido}`];
  });
  const prohibidos = [...new Set(buscados)].filter(
    (x) => x && ![...inventados].some((i) => i.startsWith(x)),
  );
  const fugas = new Set();
  const revisar = (v, ruta) => {
    if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v))
        revisar(x, Array.isArray(v) ? ruta : `${ruta}.${k}`);
    else if (typeof v === 'string') {
      const texto = plano(v);
      if (/[?&]t=(?!ejemplo)/.test(texto)) fugas.add(`${ruta} (enlace)`);
      else if (prohibidos.some((x) => texto.includes(x))) fugas.add(ruta);
    }
  };
  for (const [clave, valor] of Object.entries(respuestas))
    revisar(valor, clave.split('|')[1]);
  return [...fugas];
}

/** Lo que hace falta para repetir el recorrido con los mismos datos. */
function sinPersonas({ estado: _sesion, alias: _nombres, planBase, ...ids }) {
  const {
    pacienteNombre: _1,
    pacienteEmail: _2,
    fisioNombre: _3,
    titulo: _4,
    descripcion: _5,
    ...plan
  } = planBase;
  return { ...ids, planBase: plan };
}

export async function capturar({ urls, datos, salida, solo, previo, hoy }) {
  const navegador = await chromium.launch();
  const respuestas = {};
  const resultado = [];
  const tareas = Object.keys(DISPOSITIVOS).flatMap((dispositivo) =>
    RECORRIDOS.filter((r) => !solo || r.nombre.includes(solo)).map((r) => ({
      ...r,
      dispositivo,
    })),
  );

  async function hacer({ nombre, vista, pasos, dispositivo }) {
    const inicio = Date.now();
    const conSesion = !['web', 'publica'].includes(vista);
    const contexto = await abrirContexto(navegador, {
      dispositivo,
      estado: conSesion ? estadoPara(vista, datos.estado) : undefined,
      filtro: configFiltro({
        vista,
        hoy,
        grabar: true,
        alias: datos.alias,
        planBase: datos.planBase,
        usuarioId: datos.usuarioId,
        datos: previo,
      }),
    });
    const pagina = await contexto.newPage();
    // Siempre a las 10:00: mismo saludo y mismas fechas en cada snapshot. El
    // reloj avanza; parado, los `debounceTime` de las búsquedas no vencen.
    if (vista !== 'web')
      await pagina.clock.install({ time: new Date(`${hoy}T10:00:00+01:00`) });
    const errores = new Set();
    pagina.on('pageerror', (e) => errores.add(e.message.split('\n')[0]));
    const carpeta = path.join(salida, 'capturas', dispositivo, nombre);
    mkdirSync(carpeta, { recursive: true });
    const r = new Recorrido(pagina, {
      base: vista === 'web' ? urls.web : urls.app,
      dispositivo,
      vista,
      carpeta,
      salida,
      datos,
    });
    const recoger = async () => {
      const w = await pagina
        .evaluate(() => ({
          respuestas: window.__convex.respuestas,
          bloqueadas: window.__convex.bloqueadas,
        }))
        .catch(() => null);
      if (w) Object.assign(respuestas, w.respuestas);
      return w?.bloqueadas ?? [];
    };
    // Cada navegación completa vacía el registro de la página.
    const bloqueadas = new Set();
    const ir = r.ir.bind(r);
    r.ir = async (ruta) => {
      for (const b of await recoger()) bloqueadas.add(b);
      await ir(ruta);
    };
    try {
      await pasos(r);
    } catch (e) {
      r.fallos.push(`recorrido: ${String(e.message).split('\n')[0]}`);
    }
    for (const b of await recoger()) bloqueadas.add(b);
    await contexto.close();
    resultado.push({
      recorrido: nombre,
      vista,
      dispositivo,
      fotos: r.fotos,
      fallos: r.fallos,
      errores: [...errores],
      bloqueadas: [...bloqueadas],
      segundos: Math.round((Date.now() - inicio) / 1000),
    });
    console.log(
      `${dispositivo}/${nombre}: ${r.fotos.length} capturas` +
        (r.fallos.length ? `\n  ✗ ${r.fallos.join('\n  ✗ ')}` : ''),
    );
  }

  const cola = [...tareas].sort((a, b) => !!b.largo - !!a.largo);
  await Promise.all(
    Array.from({ length: EN_PARALELO }, async () => {
      for (let t = cola.shift(); t; t = cola.shift()) await hacer(t);
    }),
  );
  await navegador.close();

  const fugas = datosPersonales(respuestas, datos.alias);
  if (fugas.length)
    throw new Error(
      `Hay datos personales sin sustituir en: ${fugas.join(', ')}. ` +
        `Corrige filtro-convex.mjs y borra ${salida}.`,
    );

  const orden = RECORRIDOS.map((r) => r.nombre);
  resultado.sort(
    (a, b) =>
      orden.indexOf(a.recorrido) - orden.indexOf(b.recorrido) ||
      a.dispositivo.localeCompare(b.dispositivo),
  );
  if (!solo) {
    writeFileSync(
      path.join(salida, 'datos.json'),
      JSON.stringify({ hoy, respuestas, recorrido: sinPersonas(datos) }),
    );
    writeFileSync(
      path.join(salida, 'capturas.json'),
      JSON.stringify(resultado, null, 2),
    );
  }
  return resultado;
}
