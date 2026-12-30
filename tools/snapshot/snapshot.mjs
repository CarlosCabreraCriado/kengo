/**
 * Foto del estado de Kengo: capturas de todos los recorridos y métricas de
 * rendimiento, para comparar antes y después de un cambio.
 *
 *   pnpm run snapshot <nombre> [opciones]
 *   pnpm run snapshot --comparar <antes> <despues>
 *
 *   --solo=capturas,metricas,produccion,lighthouse   Solo esas partes.
 *   --datos=<nombre>    Repite las respuestas de Convex de otro snapshot, con
 *                       su fecha: las diferencias son solo de la interfaz.
 *   --repeticiones=5    Cargas de cada pantalla (la mediana es lo que cuenta).
 *   --sin-build         Usa lo que haya en `dist/`.
 *
 * El resultado va a `screenshots/<nombre>/`, que git ignora.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { precomprimir } from '../../scripts/precomprimidos.js';
import { RAIZ, hoyEnMadrid, preparar } from './base.mjs';
import { capturar } from './capturas.mjs';
import { escribirGaleria, tablasMarkdown } from './galeria.mjs';
import { medir, medirLighthouse, pesarBuild } from './metricas.mjs';

// Convex solo acepta los orígenes localhost:4200 y localhost:4210.
const LOCAL = { app: 'http://localhost:4210', web: 'http://localhost:4300' };
const PRODUCCION = {
  app: 'https://kengoapp.com',
  web: 'https://www.kengoapp.com',
};
const PARTES = ['capturas', 'metricas', 'produccion', 'lighthouse'];

const { values: op, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    solo: { type: 'string', default: PARTES.join(',') },
    datos: { type: 'string' },
    repeticiones: { type: 'string', default: '5' },
    'sin-build': { type: 'boolean', default: false },
    comparar: { type: 'boolean', default: false },
  },
});
const carpetaDe = (nombre) => path.join(RAIZ, 'screenshots', nombre);
const leerJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const git = (...args) =>
  execFileSync('git', args, { cwd: RAIZ }).toString().trim();

async function responde(url) {
  return fetch(url).then(
    () => true,
    () => false,
  );
}

/** Los mismos servidores que en Railway, con los builds de producción. */
async function arrancar() {
  const procesos = [];
  for (const [app, url] of [
    ['app', LOCAL.app],
    ['landingpage', LOCAL.web],
  ]) {
    // Un `nx serve` abierto en ese puerto falsearía las métricas.
    if (await responde(url))
      throw new Error(`${url} está ocupado: cierra lo que haya y repite.`);
    procesos.push(
      spawn('node', [path.join(RAIZ, 'apps', app, 'server.js')], {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          PORT: new URL(url).port,
        },
        stdio: 'ignore',
      }),
    );
    for (let i = 0; !(await responde(url)); i++) {
      if (i > 50) throw new Error(`No arranca el servidor de ${app}.`);
      await new Promise((ok) => setTimeout(ok, 200));
    }
  }
  return () => procesos.forEach((p) => p.kill());
}

async function snapshot(nombre) {
  const partes = op.solo.split(',');
  const rara = partes.find((p) => !PARTES.includes(p));
  if (rara) throw new Error(`--solo no conoce «${rara}»: ${PARTES.join(', ')}`);
  const salida = carpetaDe(nombre);
  mkdirSync(salida, { recursive: true });

  if (!op['sin-build']) {
    execFileSync(
      'npx',
      [
        'nx',
        'run-many',
        '-t',
        'build',
        '-p',
        'app,landingpage',
        '--configuration=production',
        '--output-style=static',
      ],
      // Railway compila con NODE_ENV=production; sin él, el CSS sale distinto.
      {
        cwd: RAIZ,
        stdio: 'inherit',
        env: { ...process.env, NODE_ENV: 'production' },
      },
    );
    for (const app of ['app', 'landingpage'])
      await precomprimir(path.join(RAIZ, 'dist/apps', app, 'browser'));
  }

  const fichero = path.join(salida, 'metricas.json');
  const metricas = existsSync(fichero) ? leerJson(fichero) : {};
  const guardar = () =>
    writeFileSync(fichero, JSON.stringify(metricas, null, 2));
  Object.assign(metricas, {
    nombre,
    fecha: hoyEnMadrid(),
    commit: git('rev-parse', '--short', 'HEAD'),
    cambiosSinCommit: git('status', '--porcelain', '--', 'apps', 'libs') !== '',
    equipo: `${os.cpus()[0].model} · Node ${process.version}`,
    builds: { app: pesarBuild('app'), landing: pesarBuild('landingpage') },
  });
  guardar();

  const parar = await arrancar();
  try {
    if (partes.includes('capturas')) {
      let datos = await preparar(LOCAL.app);
      let hoy = hoyEnMadrid();
      let previo = null;
      if (op.datos) {
        const guardado = leerJson(path.join(carpetaDe(op.datos), 'datos.json'));
        datos = { ...datos, ...guardado.recorrido };
        ({ hoy, respuestas: previo } = guardado);
      }
      console.log('\n── Capturas');
      await capturar({ urls: LOCAL, datos, salida, previo, hoy });
    }
    const repeticiones = Number(op.repeticiones);
    // De una en una: a la vez, se quitarían CPU y red.
    if (partes.includes('metricas')) {
      console.log('\n── Métricas del build local');
      const datos = await preparar(LOCAL.app);
      metricas.local = await medir({ urls: LOCAL, datos, repeticiones });
      guardar();
    }
    if (partes.includes('produccion')) {
      console.log('\n── Métricas de producción');
      const datos = await preparar(PRODUCCION.app);
      metricas.produccion = await medir({
        urls: PRODUCCION,
        datos,
        repeticiones,
      });
      guardar();
    }
    if (partes.includes('lighthouse')) {
      console.log('\n── Lighthouse');
      metricas.lighthouse = await medirLighthouse(LOCAL);
      guardar();
    }
  } finally {
    parar();
  }
  for (const f of [
    ...(metricas.local?.fallos ?? []),
    ...(metricas.produccion?.fallos ?? []),
  ])
    console.log(`  ✗ ${f}`);
  writeFileSync(path.join(salida, 'tablas.md'), tablasMarkdown(metricas));
  console.log(`\n${await escribirGaleria(salida)}`);
}

if (op.comparar) {
  const [antes, despues] = positionals;
  if (!antes || !despues)
    throw new Error('Uso: pnpm run snapshot --comparar <antes> <despues>');
  console.log(await escribirGaleria(carpetaDe(despues), carpetaDe(antes)));
} else {
  if (positionals.length !== 1 || !/^[\w.-]+$/.test(positionals[0]))
    throw new Error(
      'Uso: pnpm run snapshot <nombre> (letras, números y guiones)',
    );
  await snapshot(positionals[0]);
}
