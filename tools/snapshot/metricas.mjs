/**
 * Métricas de carga, de navegación interna y de tamaño de los builds.
 *
 * Cada carga usa un contexto nuevo (sin caché ni service worker) y se resume
 * con la mediana. Las respuestas de Convex son las reales, sin repetir ni
 * anonimizar; de ellas solo se guardan nombres de consulta, tiempos y tamaños.
 */
import { execFile } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import {
  RAIZ,
  abrirContexto,
  configFiltro,
  esperarContenido,
  estadoPara,
} from './base.mjs';

/** Un móvil de gama media con 4G floja; el escritorio va sin límites. */
export const LIMITES = {
  movil: { latencia: 150, bajadaKbps: 1600, subidaKbps: 750, cpu: 4 },
  escritorio: null,
};
/** Cargas a la vez: da lo mismo que de una en una (medido con 14 núcleos). */
const EN_PARALELO = 3;

const PANTALLAS = [
  { nombre: 'login', vista: 'publica', ruta: () => '/login' },
  { nombre: 'fisio · inicio', vista: 'fisio', ruta: () => '/inicio/fisio' },
  { nombre: 'fisio · pacientes', vista: 'fisio', ruta: () => '/mis-pacientes' },
  {
    nombre: 'fisio · ficha de paciente',
    vista: 'fisio',
    ruta: (d) => `/mis-pacientes/${d.pacienteId}`,
  },
  { nombre: 'fisio · ejercicios', vista: 'fisio', ruta: () => '/ejercicios' },
  {
    nombre: 'fisio · plan',
    vista: 'fisio',
    ruta: (d) => `/planes/${d.planActivoId ?? d.planId}`,
  },
  { nombre: 'fisio · mensajes', vista: 'fisio', ruta: () => '/mensajes' },
  {
    nombre: 'paciente · inicio',
    vista: 'paciente',
    ruta: () => '/inicio/paciente',
  },
  {
    nombre: 'paciente · hoy',
    vista: 'paciente',
    ruta: () => '/actividad-personal/hoy',
  },
  { nombre: 'paciente · sesión', vista: 'paciente', ruta: () => '/mi-plan' },
  { nombre: 'web · portada', vista: 'web', ruta: () => '/' },
];

/** Navegación con la app ya abierta: `a` es el enlace que se pulsa. */
const NAVEGACION = [
  { nombre: 'inicio → pacientes', a: '/mis-pacientes' },
  { nombre: 'pacientes → ejercicios', a: '/ejercicios' },
  { nombre: 'ejercicios → clínica', a: '/mi-clinica' },
  { nombre: 'clínica → inicio', a: '/inicio' },
  { nombre: 'inicio → pacientes (2.ª vez)', a: '/mis-pacientes' },
];

/** Se serializa: observa desde antes de que cargue la página. */
function observar() {
  const m = {
    lcp: 0,
    lcpElemento: null,
    cls: 0,
    saltos: {},
    tareas: [],
    eventos: [],
  };
  window.__metricas = m;
  const ver = (type, fn, extra) =>
    new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({
      type,
      buffered: true,
      ...extra,
    });
  const nombre = (el) =>
    el?.tagName
      ? [el.tagName.toLowerCase(), ...[...el.classList].slice(0, 2)].join('.')
      : null;
  ver('largest-contentful-paint', (e) => {
    m.lcp = e.startTime;
    m.lcpElemento = nombre(e.element);
  });
  // CLS oficial: la peor ventana de 5 s con saltos a menos de 1 s.
  let ventana = { valor: 0, inicio: 0, fin: 0 };
  ver('layout-shift', (e) => {
    if (e.hadRecentInput) return;
    const t = e.startTime;
    ventana =
      t - ventana.fin < 1000 && t - ventana.inicio < 5000
        ? { ...ventana, valor: ventana.valor + e.value, fin: t }
        : { valor: e.value, inicio: t, fin: t };
    m.cls = Math.max(m.cls, ventana.valor);
    const quien = nombre(e.sources[0]?.node);
    if (quien) m.saltos[quien] = (m.saltos[quien] ?? 0) + e.value;
  });
  ver('longtask', (e) => m.tareas.push([e.startTime, e.duration]));
  ver('event', (e) => e.interactionId && m.eventos.push(e.duration), {
    durationThreshold: 16,
  });
  addEventListener('click', () => (m.clic = performance.now()), true);
}

export const mediana = (xs) => {
  const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  if (!v.length) return null;
  const i = v.length >> 1;
  return v.length % 2 ? v[i] : (v[i - 1] + v[i]) / 2;
};
const redondear = (x, d = 0) =>
  x === null ? null : Math.round(x * 10 ** d) / 10 ** d;

const TIPOS = {
  Document: 'html',
  Script: 'js',
  Stylesheet: 'css',
  Font: 'fuentes',
  Image: 'imagenes',
  Media: 'video',
};

async function abrirMedida(navegador, { dispositivo, vista, datos, estado }) {
  const contexto = await abrirContexto(navegador, {
    dispositivo,
    estado: estado && estadoPara(vista, estado),
    filtro: configFiltro({
      vista,
      anonimizar: false,
      planBase: datos.planBase,
      usuarioId: datos.usuarioId,
    }),
  });
  await contexto.addInitScript(observar);
  const pagina = await contexto.newPage();
  const cdp = await contexto.newCDPSession(pagina);
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  const l = LIMITES[dispositivo];
  if (l) {
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: l.latencia,
      downloadThroughput: (l.bajadaKbps * 1000) / 8,
      uploadThroughput: (l.subidaKbps * 1000) / 8,
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: l.cpu });
  }
  return { contexto, pagina, cdp };
}

/** Resumen de las consultas de Convex hechas desde el instante `desde`. */
function resumirConvex(consultas, desde = 0) {
  const nuevas = consultas.filter((q) => q.enviada >= desde);
  const veces = {};
  for (const q of nuevas) {
    const k = `${q.udf} ${JSON.stringify(q.args)}`;
    veces[k] = (veces[k] ?? 0) + 1;
  }
  const tiempos = nuevas.map((q) => q.recibida - q.enviada);
  return {
    consultas: nuevas.length,
    repetidas: Object.entries(veces)
      .filter(([, n]) => n > 1)
      .map(([k]) => k.split(' ')[0]),
    fallidas: nuevas.filter((q) => q.error).map((q) => q.udf),
    kb: nuevas.reduce((s, q) => s + q.bytes, 0) / 1024,
    latencia: mediana(tiempos),
    // Desde que se pide la primera hasta que llega la última.
    espera: nuevas.length
      ? Math.max(...nuevas.map((q) => q.recibida)) -
        Math.min(...nuevas.map((q) => q.enviada))
      : 0,
    detalle: nuevas.map((q) => ({
      udf: q.udf,
      ms: Math.round(q.recibida - q.enviada),
      kb: redondear(q.bytes / 1024, 1),
    })),
  };
}

async function medirCarga(pagina, cdp, vista, url) {
  const peticiones = new Map();
  let inicio = null;
  const alPedir = (e) => {
    inicio ??= e.timestamp;
    // Los `data:` van dentro de otra petición.
    if (e.request.url.startsWith('data:')) return;
    peticiones.set(e.requestId, { tipo: TIPOS[e.type] ?? 'otros' });
  };
  const alAcabar = (e) => {
    const p = peticiones.get(e.requestId);
    if (p)
      Object.assign(p, {
        fin: (e.timestamp - inicio) * 1000,
        kb: (e.encodedDataLength ?? 0) / 1024,
      });
  };
  cdp.on('Network.requestWillBeSent', alPedir);
  cdp.on('Network.loadingFinished', alAcabar);

  await pagina.goto(url);
  if (vista === 'web') await pagina.waitForLoadState('networkidle');
  else await esperarContenido(pagina, 800);
  await pagina.waitForTimeout(700);
  cdp.off('Network.requestWillBeSent', alPedir);
  cdp.off('Network.loadingFinished', alAcabar);

  const w = await pagina.evaluate(() => {
    const [nav] = performance.getEntriesByType('navigation');
    return {
      ...window.__metricas,
      ttfb: nav.responseStart,
      carga: nav.loadEventEnd,
      fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
      listo: window.__estableDesde ?? nav.loadEventEnd,
      consultas: window.__convex.consultas,
    };
  });
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const motor = Object.fromEntries(metrics.map((x) => [x.name, x.value]));

  const hastaListo = [...peticiones.values()].filter((p) => p.fin <= w.listo);
  const kb = { total: 0 };
  for (const p of hastaListo) {
    kb.total += p.kb;
    kb[p.tipo] = (kb[p.tipo] ?? 0) + p.kb;
  }
  return {
    ttfb: w.ttfb,
    fcp: w.fcp,
    lcp: w.lcp,
    lcpElemento: w.lcpElemento,
    listo: w.listo,
    cls: w.cls,
    saltos: Object.entries(w.saltos)
      .filter(([, v]) => v >= 0.02)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k]) => k),
    // Bloqueo del hilo principal hasta «listo». El TBT oficial empieza a
    // contar en el primer pintado, y aquí Angular arranca justo antes.
    bloqueo: w.tareas
      .filter(([t]) => t <= w.listo)
      .reduce((s, [, d]) => s + d - 50, 0),
    peticiones: hastaListo.length,
    kb,
    heapMb: motor.JSHeapUsedSize / 2 ** 20,
    nodos: motor.Nodes,
    convex: resumirConvex(w.consultas),
  };
}

function resumirCargas(muestras) {
  const de = (f, d = 0) => redondear(mediana(muestras.map(f)), d);
  const tipos = [...new Set(muestras.flatMap((m) => Object.keys(m.kb)))];
  // La muestra más cercana a la mediana de «listo» representa el detalle.
  const medio = mediana(muestras.map((m) => m.listo));
  const tipica = [...muestras].sort(
    (a, b) => Math.abs(a.listo - medio) - Math.abs(b.listo - medio),
  )[0];
  return {
    muestras: muestras.length,
    ttfb: de((m) => m.ttfb),
    fcp: de((m) => m.fcp),
    lcp: de((m) => m.lcp),
    lcpElemento: tipica.lcpElemento,
    listo: de((m) => m.listo),
    listoRango: [
      Math.round(Math.min(...muestras.map((m) => m.listo))),
      Math.round(Math.max(...muestras.map((m) => m.listo))),
    ],
    // El peor, no la mediana: según qué respuesta llegue antes, la pantalla
    // salta mucho o nada, y la mediana caería a un lado u otro por azar.
    cls: redondear(Math.max(...muestras.map((m) => m.cls)), 3),
    clsMediana: de((m) => m.cls, 3),
    saltos: [...new Set(muestras.flatMap((m) => m.saltos))],
    bloqueo: de((m) => m.bloqueo),
    peticiones: de((m) => m.peticiones),
    kb: Object.fromEntries(tipos.map((t) => [t, de((m) => m.kb[t] ?? 0)])),
    heapMb: de((m) => m.heapMb, 1),
    nodos: de((m) => m.nodos),
    convex: {
      ...tipica.convex,
      kb: de((m) => m.convex.kb, 1),
      latencia: de((m) => m.convex.latencia ?? 0),
      espera: de((m) => m.convex.espera),
    },
  };
}

async function medirNavegacion(navegador, dispositivo, url, datos) {
  const { contexto, pagina } = await abrirMedida(navegador, {
    dispositivo,
    vista: 'fisio',
    datos,
    estado: datos.estado,
  });
  await pagina.goto(`${url}/inicio/fisio`);
  await esperarContenido(pagina, 800);
  const pasos = [];
  for (const { nombre, a } of NAVEGACION) {
    await pagina.evaluate(() => (window.__metricas.eventos = []));
    await pagina
      .locator(`a[href^="${a}"]`)
      .filter({ visible: true })
      .first()
      .click();
    await pagina.waitForURL((u) => u.pathname.startsWith(a));
    await esperarContenido(pagina, 800);
    const w = await pagina.evaluate(() => ({
      clic: window.__metricas.clic,
      listo: window.__estableDesde,
      eventos: window.__metricas.eventos,
      tareas: window.__metricas.tareas,
      consultas: window.__convex.consultas,
    }));
    pasos.push({
      nombre,
      listo: w.listo - w.clic,
      respuesta: Math.max(0, ...w.eventos),
      bloqueo: w.tareas
        .filter(([t]) => t >= w.clic && t <= w.listo)
        .reduce((s, [, d]) => s + d - 50, 0),
      consultas: resumirConvex(w.consultas, w.clic).consultas,
    });
  }
  await contexto.close();
  return pasos;
}

export async function medir({
  urls,
  datos,
  repeticiones = 5,
  solo,
  enParalelo = EN_PARALELO,
}) {
  const navegador = await chromium.launch();
  const cargas = {};
  const navegacion = {};
  const fallos = [];
  const tareas = [];
  for (let i = 0; i < repeticiones; i++)
    for (const dispositivo of Object.keys(LIMITES)) {
      for (const p of PANTALLAS)
        if (!solo || p.nombre.includes(solo))
          tareas.push({ ...p, dispositivo });
      if (!solo) tareas.push({ dispositivo, navegar: true });
    }

  const guardar = (donde, dispositivo, nombre, x) =>
    ((donde[dispositivo] ??= {})[nombre] ??= []).push(x);

  async function hacer({ nombre, vista, ruta, dispositivo, navegar }) {
    if (navegar) {
      for (const p of await medirNavegacion(
        navegador,
        dispositivo,
        urls.app,
        datos,
      ))
        guardar(navegacion, dispositivo, p.nombre, p);
      return;
    }
    const conSesion = !['web', 'publica'].includes(vista);
    const { contexto, pagina, cdp } = await abrirMedida(navegador, {
      dispositivo,
      vista,
      datos,
      estado: conSesion ? datos.estado : undefined,
    });
    const url = (vista === 'web' ? urls.web : urls.app) + ruta(datos);
    const medida = await medirCarga(pagina, cdp, vista, url);
    guardar(cargas, dispositivo, nombre, medida);
    // Segunda visita, con lo que haya dejado en la caché HTTP.
    if (nombre.endsWith('· inicio'))
      guardar(
        cargas,
        dispositivo,
        `${nombre} (2.ª visita)`,
        await medirCarga(pagina, cdp, vista, url),
      );
    await contexto.close();
  }

  const cargaEquipo = os.loadavg()[0];
  await Promise.all(
    Array.from({ length: enParalelo }, async () => {
      for (let t = tareas.shift(); t; t = tareas.shift())
        await hacer(t).catch((e) =>
          fallos.push(
            `${t.dispositivo} ${t.nombre ?? 'navegación'}: ` +
              String(e.message).split('\n')[0],
          ),
        );
    }),
  );
  const version = navegador.version();
  await navegador.close();

  // Acaban en cualquier orden; las tablas, siempre en el mismo.
  const orden = [...PANTALLAS, ...NAVEGACION].map((x) => x.nombre);
  const posicion = (n) => {
    const i = orden.indexOf(n);
    return i >= 0 ? i : orden.indexOf(n.replace(' (2.ª visita)', '')) + 0.5;
  };
  const resumir = (donde, fn) =>
    Object.fromEntries(
      Object.entries(donde).map(([d, xs]) => [
        d,
        Object.fromEntries(
          Object.entries(xs)
            .sort(([a], [b]) => posicion(a) - posicion(b))
            .map(([n, m]) => [n, fn(m)]),
        ),
      ]),
    );
  return {
    urls,
    chromium: version,
    limites: LIMITES,
    cargaEquipo: redondear(cargaEquipo, 1),
    cargas: resumir(cargas, resumirCargas),
    navegacion: resumir(navegacion, (m) => ({
      listo: redondear(mediana(m.map((x) => x.listo))),
      respuesta: redondear(mediana(m.map((x) => x.respuesta))),
      bloqueo: redondear(mediana(m.map((x) => x.bloqueo))),
      consultas: redondear(mediana(m.map((x) => x.consultas))),
    })),
    fallos,
  };
}

// ───────────── Lighthouse ─────────────

const LIGHTHOUSE = 'lighthouse@13.9.1';

/** Solo las páginas sin sesión: Lighthouse no pasa por el filtro de Convex. */
export async function medirLighthouse(urls, repeticiones = 3) {
  const paginas = { login: `${urls.app}/login`, portada: `${urls.web}/` };
  const tareas = [];
  for (let i = 0; i < repeticiones; i++)
    for (const [pagina, url] of Object.entries(paginas))
      for (const dispositivo of ['movil', 'escritorio'])
        tareas.push({ pagina, url, dispositivo });

  const notas = {};
  const ejecutar = promisify(execFile);
  // Con su propio Chrome, Lighthouse no llega a pintar (NO_FCP): se le presta
  // el mismo que usan las demás medidas.
  async function hacer({ pagina, url, dispositivo }, puerto) {
    const { stdout } = await ejecutar(
      'pnpm',
      [
        'dlx',
        LIGHTHOUSE,
        url,
        '--quiet',
        '--output=json',
        `--port=${puerto}`,
        // La simulación por defecto no cuenta el JS que Angular necesita para
        // pintar: daba 0,6 s de FCP en el login, y son más de 2.
        '--throttling-method=devtools',
        ...(dispositivo === 'escritorio' ? ['--preset=desktop'] : []),
      ],
      { cwd: os.tmpdir(), maxBuffer: 2 ** 28 },
    ).catch((e) => {
      const motivo = /Runtime error encountered: (.*)/.exec(e.stderr)?.[1];
      throw new Error(`Lighthouse en ${url}: ${motivo ?? e.stderr}`);
    });
    const r = JSON.parse(stdout.slice(stdout.indexOf('{')));
    ((notas[dispositivo] ??= {})[pagina] ??= []).push(r);
  }
  await Promise.all(
    [9333, 9334].map(async (puerto) => {
      const navegador = await chromium.launch({
        args: [`--remote-debugging-port=${puerto}`],
      });
      try {
        for (let t = tareas.shift(); t; t = tareas.shift())
          await hacer(t, puerto);
      } finally {
        await navegador.close();
      }
    }),
  );

  const resumir = (rs) => {
    const nota = (c) => mediana(rs.map((r) => r.categories[c].score * 100));
    const valor = (a, d) =>
      redondear(mediana(rs.map((r) => r.audits[a].numericValue)), d);
    const medio = nota('performance');
    const tipica = rs.find(
      (r) => r.categories.performance.score * 100 === medio,
    );
    return {
      rendimiento: redondear(medio),
      accesibilidad: redondear(nota('accessibility')),
      practicas: redondear(nota('best-practices')),
      seo: redondear(nota('seo')),
      fcp: valor('first-contentful-paint'),
      lcp: valor('largest-contentful-paint'),
      tbt: valor('total-blocking-time'),
      cls: valor('cumulative-layout-shift', 3),
      indiceVelocidad: valor('speed-index'),
      equipo: redondear(mediana(rs.map((r) => r.environment.benchmarkIndex))),
      // Auditorías que no pasan: la lista de lo mejorable.
      avisos: Object.values((tipica ?? rs[0]).audits)
        .filter((a) => a.score !== null && a.score < 0.9)
        .map((a) => a.id),
    };
  };
  return Object.fromEntries(
    Object.entries(notas).map(([d, ps]) => [
      d,
      Object.fromEntries(Object.entries(ps).map(([p, rs]) => [p, resumir(rs)])),
    ]),
  );
}

// ───────────── Tamaño de los builds ─────────────

function pesar(contenido) {
  const kb = (n) => redondear(n / 1024, 1);
  return {
    kb: kb(contenido.length),
    gzip: kb(gzipSync(contenido).length),
    brotli: kb(brotliCompressSync(contenido).length),
  };
}

export function pesarBuild(app) {
  const carpeta = path.join(RAIZ, 'dist/apps', app, 'browser');
  const leer = (f) => readFileSync(path.join(carpeta, f));
  const codigo = readdirSync(carpeta).filter((f) => /\.(js|css)$/.test(f));
  const html = leer(
    readdirSync(carpeta).includes('index.csr.html')
      ? 'index.csr.html'
      : 'index.html',
  ).toString();
  // Lo que el HTML pide de entrada: scripts, hojas de estilo y modulepreload.
  const inicial = codigo.filter((f) => html.includes(f));
  const sumar = (fs) => {
    const s = { archivos: fs.length, kb: 0, gzip: 0, brotli: 0 };
    for (const f of fs) {
      const p = pesar(leer(f));
      for (const k of ['kb', 'gzip', 'brotli']) s[k] += p[k];
    }
    for (const k of ['kb', 'gzip', 'brotli']) s[k] = redondear(s[k], 1);
    return s;
  };
  const recursos = {};
  const recorrer = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const ruta = path.join(dir, e.name);
      if (e.isDirectory()) recorrer(ruta);
      // Las copias `.br` no son recursos nuevos.
      else if (!e.name.endsWith('.br')) {
        const ext = path.extname(e.name).slice(1) || 'sin extensión';
        const r = (recursos[ext] ??= { archivos: 0, kb: 0 });
        r.archivos++;
        r.kb += statSync(ruta).size / 1024;
      }
    }
  };
  recorrer(carpeta);
  for (const r of Object.values(recursos)) r.kb = redondear(r.kb);
  return {
    inicialJs: sumar(inicial.filter((f) => f.endsWith('.js'))),
    inicialCss: sumar(inicial.filter((f) => f.endsWith('.css'))),
    todoJs: sumar(codigo.filter((f) => f.endsWith('.js'))),
    mayores: codigo
      .filter((f) => f.endsWith('.js') && !inicial.includes(f))
      .sort((a, b) => leer(b).length - leer(a).length)
      .slice(0, 8)
      // El hash cambia en cada build.
      .map((f) => ({
        nombre: f.replace(/-[A-Za-z0-9_-]{8}\.js$/, ''),
        ...pesar(leer(f)),
      })),
    recursos,
  };
}
