/**
 * Página local con las métricas y las capturas de un snapshot o, si se pasa
 * uno anterior, con los dos enfrentados. También da las tablas en Markdown.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const leer = (carpeta, f) => {
  const ruta = path.join(carpeta, f);
  return existsSync(ruta) ? JSON.parse(readFileSync(ruta, 'utf8')) : null;
};
const DISPOSITIVO = { movil: 'móvil', escritorio: 'escritorio' };

/** Columnas: [título, valor, decimales, diferencia mínima que se señala]. */
const CARGA = [
  ['FCP (ms)', (x) => x.fcp, 0, 100],
  ['LCP (ms)', (x) => x.lcp, 0, 100],
  ['Listo (ms)', (x) => x.listo, 0, 100],
  ['CLS (peor)', (x) => x.cls, 3, 0.05],
  ['Bloqueo (ms)', (x) => x.bloqueo, 0, 50],
  ['Peticiones', (x) => x.peticiones, 0, 2],
  ['KB', (x) => x.kb.total, 0, 10],
  ['KB de JS', (x) => x.kb.js ?? 0, 0, 5],
  ['Consultas', (x) => x.convex.consultas, 0, 1],
  ['Repetidas', (x) => x.convex.repetidas.length, 0, 1],
  ['KB de Convex', (x) => x.convex.kb, 1, 5],
  ['Memoria (MB)', (x) => x.heapMb, 1, 0.5],
];
const NAVEGACION = [
  ['Listo (ms)', (x) => x.listo, 0, 100],
  ['Respuesta al clic (ms)', (x) => x.respuesta, 0, 50],
  ['Bloqueo (ms)', (x) => x.bloqueo, 0, 50],
  ['Consultas', (x) => x.consultas, 0, 1],
];
// En las notas, más es mejor.
const LIGHTHOUSE = [
  ['Rendimiento', (x) => x.rendimiento, 0, -3],
  ['Accesibilidad', (x) => x.accesibilidad, 0, -1],
  ['Buenas prácticas', (x) => x.practicas, 0, -1],
  ['SEO', (x) => x.seo, 0, -1],
  ['FCP (ms)', (x) => x.fcp, 0, 100],
  ['LCP (ms)', (x) => x.lcp, 0, 100],
  ['TBT (ms)', (x) => x.tbt, 0, 50],
  ['CLS', (x) => x.cls, 3, 0.02],
];
const PESO = [
  ['Archivos', (x) => x.archivos, 0, 1],
  ['KB', (x) => x.kb, 1, 5],
  ['KB gzip', (x) => x.gzip, 1, 2],
  ['KB brotli', (x) => x.brotli, 1, 2],
];

export function tablas(m) {
  const salida = [];
  const anadir = (titulo, columnas, filas) =>
    filas && salida.push({ titulo, columnas, filas });
  for (const [clave, nombre] of [
    ['local', 'Build local'],
    ['produccion', 'Producción'],
  ])
    for (const [d, texto] of Object.entries(DISPOSITIVO)) {
      const x = m[clave];
      anadir(`${nombre} · carga en frío · ${texto}`, CARGA, x?.cargas[d]);
      anadir(
        `${nombre} · navegación interna · ${texto}`,
        NAVEGACION,
        x?.navegacion[d],
      );
    }
  for (const [d, texto] of Object.entries(DISPOSITIVO))
    anadir(`Lighthouse · ${texto}`, LIGHTHOUSE, m.lighthouse?.[d]);
  const pesos = {};
  for (const [app, b] of Object.entries(m.builds)) {
    pesos[`${app} · JS inicial`] = b.inicialJs;
    pesos[`${app} · CSS inicial`] = b.inicialCss;
    pesos[`${app} · todo el JS`] = b.todoJs;
  }
  anadir('Tamaño de los builds', PESO, pesos);
  return salida;
}

const numero = (x, d) =>
  x === null || x === undefined
    ? '—'
    : x.toLocaleString('es-ES', {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      });

export function tablasMarkdown(m) {
  return tablas(m)
    .map(({ titulo, columnas, filas }) =>
      [
        `### ${titulo}\n`,
        `| | ${columnas.map(([t]) => t).join(' | ')} |`,
        `|---|${columnas.map(() => '---:').join('|')}|`,
        ...Object.entries(filas).map(
          ([n, x]) =>
            `| ${n} | ${columnas.map(([, f, d]) => numero(f(x), d)).join(' | ')} |`,
        ),
      ].join('\n'),
    )
    .join('\n\n');
}

function tablasHtml(m, antes) {
  const previas = new Map(
    antes ? tablas(antes).map((t) => [t.titulo, t.filas]) : [],
  );
  const celda = ([, f, d, umbral], x, viejo) => {
    const valor = f(x);
    if (!viejo) return `<td>${numero(valor, d)}</td>`;
    const cambio = valor - f(viejo);
    const nota =
      Math.abs(cambio) < Math.abs(umbral)
        ? ''
        : cambio * Math.sign(umbral) > 0
          ? 'peor'
          : 'mejor';
    return (
      `<td class="${nota}">${numero(valor, d)}` +
      `<small>${numero(f(viejo), d)}</small></td>`
    );
  };
  return tablas(m)
    .map(
      ({ titulo, columnas, filas }) =>
        `<h3>${titulo}</h3><div class="ancha"><table><thead><tr><th></th>` +
        columnas.map(([t]) => `<th>${t}</th>`).join('') +
        '</tr></thead><tbody>' +
        Object.entries(filas)
          .map(
            ([n, x]) =>
              `<tr><th>${n}</th>` +
              columnas
                .map((c) => celda(c, x, previas.get(titulo)?.[n]))
                .join('') +
              '</tr>',
          )
          .join('') +
        '</tbody></table></div>',
    )
    .join('');
}

/**
 * Porcentaje de píxeles distintos de cada captura que está en los dos lados.
 * Los pinta el propio Chromium, para no depender de otra librería.
 */
async function medirCambios(salida, anterior, fotos) {
  const cambios = new Map();
  const navegador = await chromium.launch();
  const pagina = await navegador.newPage();
  for (const foto of fotos) {
    const [a, b] = [anterior, salida].map((c) =>
      readFileSync(path.join(c, foto)),
    );
    cambios.set(
      foto,
      a.equals(b)
        ? 0
        : await pagina.evaluate(
            async (pngs) => {
              const [x, y] = await Promise.all(
                pngs.map(async (png) => {
                  const img = new Image();
                  img.src = `data:image/png;base64,${png}`;
                  await img.decode();
                  const lienzo = new OffscreenCanvas(img.width, img.height);
                  const ctx = lienzo.getContext('2d');
                  ctx.drawImage(img, 0, 0);
                  return ctx.getImageData(0, 0, img.width, img.height);
                }),
              );
              if (x.width !== y.width || x.height !== y.height) return 100;
              let distintos = 0;
              for (let i = 0; i < x.data.length; i += 4)
                if (
                  [0, 1, 2].some(
                    (c) => Math.abs(x.data[i + c] - y.data[i + c]) > 12,
                  )
                )
                  distintos++;
              return (400 * distintos) / x.data.length;
            },
            [a, b].map((png) => png.toString('base64')),
          ),
    );
  }
  await navegador.close();
  return cambios;
}

/** Por debajo es ruido: una miniatura que aún se estaba enfocando. */
const RUIDO = 0.1;

async function capturasHtml(salida, anterior) {
  const deAhora = leer(salida, 'capturas.json') ?? [];
  const deAntes = anterior ? (leer(anterior, 'capturas.json') ?? []) : [];
  const fotosDe = (rs) => new Set(rs.flatMap((r) => r.fotos));
  const antes = fotosDe(deAntes);
  const ahora = fotosDe(deAhora);
  const figura = (carpeta, foto, texto) => {
    const src = path.relative(salida, path.join(carpeta, foto));
    return (
      `<figure><a href="${src}" target="_blank">` +
      `<img src="${src}" loading="lazy" alt="${foto}"></a>` +
      `<figcaption>${texto}</figcaption></figure>`
    );
  };
  const nombreDe = (foto) => path.basename(foto, '.png');
  const cambios = anterior
    ? await medirCambios(
        salida,
        anterior,
        [...ahora].filter((f) => antes.has(f)),
      )
    : new Map();

  const recorridos = [
    ...new Set([...deAhora, ...deAntes].map((r) => r.recorrido)),
  ].sort();
  return recorridos
    .map((recorrido) => {
      const grupos = Object.keys(DISPOSITIVO).map((d) => {
        const trozo = `capturas/${d}/${recorrido}/`;
        const fotos = [...new Set([...ahora, ...antes])]
          .filter((f) => f.startsWith(trozo))
          .sort();
        const tarjetas = fotos.map((f) => {
          if (!anterior) return figura(salida, f, nombreDe(f));
          const igual = cambios.get(f) < RUIDO;
          const estado = igual
            ? 'igual'
            : !antes.has(f)
              ? 'nueva'
              : !ahora.has(f)
                ? 'ya no está'
                : cambios.get(f) === 100
                  ? 'cambia de tamaño'
                  : `cambia el ${numero(cambios.get(f), 1)} %`;
          return (
            `<div class="par${igual ? ' igual' : ''}">` +
            `<p>${nombreDe(f)} · ${estado}</p>` +
            (antes.has(f) ? figura(anterior, f, 'antes') : '') +
            (ahora.has(f) && !igual ? figura(salida, f, 'después') : '') +
            '</div>'
          );
        });
        return `<div class="fotos ${d}">${tarjetas.join('')}</div>`;
      });
      return `<section><h3 id="${recorrido}">${recorrido}</h3>${grupos.join('')}</section>`;
    })
    .join('');
}

export async function escribirGaleria(salida, anterior) {
  const m = leer(salida, 'metricas.json');
  if (!m) throw new Error(`No hay métricas en ${salida}`);
  const antes = anterior && leer(anterior, 'metricas.json');
  if (anterior && !antes) throw new Error(`No hay métricas en ${anterior}`);
  const ficha = (x) =>
    `${x.nombre} — ${x.fecha}, commit ${x.commit}` +
    `${x.cambiosSinCommit ? ' con cambios sin commit' : ''}, ${x.equipo}`;
  const titulo = antes ? `${antes.nombre} → ${m.nombre}` : m.nombre;
  const html = `<!doctype html>
<html lang="es">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Snapshot ${titulo}</title>
<style>
  body { font: 15px/1.5 system-ui, sans-serif; margin: 0 auto; max-width: 1500px; padding: 24px; color: #1c1917; background: #fafaf9; }
  h1 { font-size: 26px; margin: 0; }
  h2 { font-size: 20px; margin: 40px 0 0; }
  h3 { font-size: 16px; margin: 28px 0 8px; }
  .ancha { overflow-x: auto; }
  table { border-collapse: collapse; background: #fff; font-variant-numeric: tabular-nums; }
  th, td { padding: 6px 12px; border-bottom: 1px solid #e7e5e4; text-align: right; white-space: nowrap; }
  tbody th, thead th:first-child { text-align: left; font-weight: 500; }
  td small { display: block; color: #78716c; }
  .mejor { background: #dcfce7; }
  .peor { background: #fee2e2; }
  .fotos { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; margin-bottom: 16px; }
  .par { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; border: 1px solid #e7e5e4; padding: 8px; background: #fff; }
  .par p { flex-basis: 100%; margin: 0; font-size: 13px; }
  figure { margin: 0; }
  figcaption { font-size: 13px; color: #57534e; }
  img { display: block; border: 1px solid #d6d3d1; max-height: 640px; object-fit: cover; object-position: top; }
  .movil img { width: 200px; }
  .escritorio img { width: 440px; }
  body:has(#solo:checked) .igual { display: none; }
</style>
<h1>Snapshot ${titulo}</h1>
<p>${antes ? `Antes: ${ficha(antes)}<br>Después: ${ficha(m)}` : ficha(m)}</p>
${antes ? '<p>En las tablas, el número pequeño es el de antes.</p>' : ''}
<h2>Rendimiento</h2>
${tablasHtml(m, antes)}
<h2>Capturas</h2>
${antes ? '<label><input type="checkbox" id="solo"> Ocultar las que no cambian</label>' : ''}
${await capturasHtml(salida, anterior)}
</html>
`;
  const archivo = path.join(
    salida,
    antes ? `comparacion-con-${antes.nombre}.html` : 'index.html',
  );
  writeFileSync(archivo, html);
  return archivo;
}
