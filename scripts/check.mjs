#!/usr/bin/env node
/**
 * Comprobación completa del repo: `pnpm run check`.
 *
 *   node scripts/check.mjs            todo
 *   node scripts/check.mjs tipos      solo un grupo (o varios): lint, formato,
 *                                     perf, tipos, tests, build
 *
 * Lanza a la vez lo que no se estorba, enseña la salida de lo que falle y
 * termina con código 1 si algo ha fallado.
 */
import { spawn } from 'node:child_process';
import { globSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { styleText } from 'node:util';

const RAIZ = resolve(fileURLToPath(import.meta.url), '../..');
const LIMITE_MS = 5 * 60_000;
const MAX_PROCESOS = Math.max(2, Math.min(8, availableParallelism() - 2));

const TSCONFIGS = [
  'apps/app/tsconfig.app.json',
  'apps/app/tsconfig.spec.json',
  'apps/landingpage/tsconfig.app.json',
  'apps/landingpage/tsconfig.spec.json',
  'convex/tsconfig.json',
  'convex/tsconfig.vitest.json',
];

/**
 * Karma, un proceso por carpeta de `apps/app/src/app`. Se reparte a partir de
 * los specs que existen, para que uno en una carpeta nueva no se quede fuera.
 */
function pasosKarma() {
  const base = 'apps/app/src/';
  const grupos = new Map();
  for (const ruta of globSync(`${base}**/*.spec.ts`, { cwd: RAIZ })) {
    const [app, carpeta, ...resto] = ruta.slice(base.length).split('/');
    const enCarpeta = app === 'app' && resto.length > 0;
    const nombre = enCarpeta ? carpeta : 'raíz';
    const patron = enCarpeta ? `${base}app/${carpeta}/**/*.spec.ts` : ruta;
    grupos.set(nombre, (grupos.get(nombre) ?? new Set()).add(patron));
  }
  return [...grupos].map(([nombre, patrones]) => ({
    grupo: 'tests',
    nombre: `app · ${nombre}`,
    cmd: [
      ...['nx', 'test', 'app', '--watch=false', '--browsers=ChromeHeadless'],
      ...[...patrones].map((patron) => `--include=${patron}`),
    ],
  }));
}

const paso = (grupo, nombre, ...cmd) => ({ grupo, nombre, cmd });

// Dos tandas: los tests de Convex tienen un límite de 5 s por caso y fallan por
// falta de CPU si compiten con las builds.
const TANDAS = [
  [
    paso(
      'tests',
      'convex',
      'vitest',
      'run',
      '--config',
      'vitest.convex.config.ts',
    ),
    paso(
      'tests',
      'landing',
      'vitest',
      'run',
      '--config',
      'vitest.landingpage.config.ts',
    ),
    paso('lint', 'app, landing y librerías', 'nx', 'run-many', '-t', 'lint'),
    paso('lint', 'convex', 'eslint', 'convex/**/*.ts'),
    paso('formato', 'prettier', 'prettier', '--check', '.'),
    paso('perf', 'reglas de rendimiento', 'pnpm', 'run', 'check:perf'),
  ],
  [
    paso('build', 'app', 'nx', 'build', 'app', '--configuration=production'),
    ...pasosKarma(),
    paso(
      'build',
      'landing',
      'nx',
      'build',
      'landingpage',
      '--configuration=production',
    ),
    ...TSCONFIGS.map((ruta) =>
      paso('tipos', ruta, 'tsc', '-p', ruta, '--noEmit'),
    ),
  ],
];

const vivos = new Set();

function ejecutar({ grupo, nombre, cmd }) {
  return new Promise((resolver) => {
    const inicio = performance.now();
    const hijo = spawn(cmd[0], cmd.slice(1), {
      cwd: RAIZ,
      // Grupo de procesos propio: al cortar hay que parar también a sus hijos
      // (el Chrome de Karma, los workers de esbuild).
      detached: true,
      env: {
        ...process.env,
        PATH: `${join(RAIZ, 'node_modules/.bin')}${delimiter}${process.env.PATH}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    vivos.add(hijo);
    let salida = '';
    hijo.stdout.on('data', (d) => (salida += d));
    hijo.stderr.on('data', (d) => (salida += d));
    const limite = setTimeout(() => {
      salida += `\nCortado: más de ${LIMITE_MS / 60_000} minutos.`;
      parar(hijo);
    }, LIMITE_MS);

    const terminar = (ok) => {
      if (!vivos.delete(hijo)) return;
      clearTimeout(limite);
      const segundos = ((performance.now() - inicio) / 1000).toFixed(1);
      const marca = ok ? styleText('green', '✓') : styleText('red', '✗');
      console.log(
        `${marca} ${grupo} · ${nombre} ${styleText('dim', `${segundos} s`)}`,
      );
      resolver({ ok, titulo: `${grupo} · ${nombre}`, salida });
    };
    hijo.on('error', (error) => {
      salida += error.message;
      terminar(false);
    });
    hijo.on('close', (codigo) => terminar(codigo === 0));
  });
}

function parar(hijo) {
  try {
    process.kill(-hijo.pid, 'SIGTERM');
  } catch {
    // Ya había terminado.
  }
}

async function ejecutarTanda(pasos) {
  const cola = [...pasos];
  const resultados = [];
  const obrero = async () => {
    for (let p = cola.shift(); p; p = cola.shift())
      resultados.push(await ejecutar(p));
  };
  await Promise.all(Array.from({ length: MAX_PROCESOS }, obrero));
  return resultados;
}

const grupos = new Set(TANDAS.flat().map((p) => p.grupo));
const pedidos = process.argv.slice(2);
const desconocidos = pedidos.filter((g) => !grupos.has(g));
if (desconocidos.length > 0) {
  console.error(
    `Grupo desconocido: ${desconocidos.join(', ')}. Hay: ${[...grupos].join(', ')}.`,
  );
  process.exit(2);
}
for (const señal of ['SIGINT', 'SIGTERM']) {
  process.on(señal, () => {
    vivos.forEach(parar);
    process.exit(130);
  });
}

const tandas = TANDAS.map((tanda) =>
  tanda.filter((p) => pedidos.length === 0 || pedidos.includes(p.grupo)),
);

// Un solo arranque del daemon de Nx: si varios `nx` lo levantan a la vez, muere.
const calentar = tandas.flat().some((p) => p.cmd[0] === 'nx')
  ? [await ejecutar(paso('nx', 'grafo de proyectos', 'nx', 'show', 'projects'))]
  : [];

const resultados = [...calentar];
for (const tanda of tandas) resultados.push(...(await ejecutarTanda(tanda)));

const fallos = resultados.filter((r) => !r.ok);
for (const { titulo, salida } of fallos) {
  console.log(
    `\n${styleText(['red', 'bold'], `── ${titulo} `.padEnd(72, '─'))}\n${salida.trim()}`,
  );
}
console.log(
  fallos.length === 0
    ? styleText('green', `\nTodo en verde (${resultados.length} pasos).`)
    : styleText(
        'red',
        `\n${fallos.length} de ${resultados.length} pasos con fallos.`,
      ),
);
process.exit(fallos.length === 0 ? 0 : 1);
