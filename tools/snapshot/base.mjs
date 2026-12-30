/** Piezas comunes de `capturas.mjs` y `metricas.mjs`. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { instalarFiltro } from './filtro-convex.mjs';

export const RAIZ = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
export const HOST_CONVEX = 'convex.kengoapp.com';
export const ZONA = 'Europe/Madrid';

export const DISPOSITIVOS = {
  movil: {
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36',
  },
  escritorio: {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  },
};

/** Personas inventadas: una por miembro de la clínica, en orden de id. */
const PERSONAS =
  `Lucía Romero Gil|Marcos Vidal Peña|Elena Soto Rivas|Hugo Medina Cano|Sara Núñez Prado|Diego Lara Fuentes|Nuria Campos Rey|Iván Serra Molina|Alba Cortés Vega|Óscar Ibáñez Luna|Marta Reyes Pardo|Rubén Santos Mora|Irene Bravo Costa|Javier Ortega Sanz|Clara Benítez Roca|Adrián Flores Nieto|Paula Herrera Rubio|Samuel Crespo Díez|Noelia Pastor León|Álvaro Gallego Ruiz|Carmen Duarte Solís|Mario Esteban Cruz|Laura Vega Santos|Tomás Aguilar Marín|Eva Lozano Parra|Pablo Rincón Sáez|Julia Moya Beltrán|Andrés Pascual Oliva|Rocío Arias Tena|Gabriel Montes Haro|Inés Calvo Barrios|Daniel Vera Quintana`
    .split('|')
    .map((completo2) => {
      const [nombre2, ...resto] = completo2.split(' ');
      const email = completo2
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .split(' ')
        .slice(0, 2)
        .join('.');
      return {
        nombre2,
        apellidos2: resto.join(' '),
        completo2,
        email2: `${email}@ejemplo.com`,
      };
    });

export function leerCredenciales() {
  const env = {};
  for (const linea of readFileSync(path.join(RAIZ, '.env.e2e'), 'utf8').split(
    '\n',
  )) {
    const m = /^(E2E_\w+)=(.*)$/.exec(linea.trim());
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  if (!env.E2E_USER_EMAIL || !env.E2E_USER_PASSWORD)
    throw new Error('Faltan E2E_USER_EMAIL y E2E_USER_PASSWORD en .env.e2e');
  return { email: env.E2E_USER_EMAIL, clave: env.E2E_USER_PASSWORD };
}

export function hoyEnMadrid() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(
    new Date(),
  );
}

export function configFiltro(parcial = {}) {
  return {
    host: HOST_CONVEX,
    vista: 'fisio',
    hoy: hoyEnMadrid(),
    anonimizar: true,
    grabar: false,
    alias: [],
    pool: PERSONAS,
    planBase: null,
    usuarioId: null,
    datos: null,
    ...parcial,
  };
}

/** El modo y la clínica activa se recuerdan en el navegador: se ajustan. */
export function estadoPara(vista, estado) {
  const copia = structuredClone(estado);
  for (const origen of copia.origins) {
    origen.localStorage = origen.localStorage.filter(
      ({ name }) =>
        !['kengo:user-cache:v1', 'kengo:modo'].includes(name) &&
        !(name === 'kengo:clinica-activa' && vista.endsWith('clinicas')),
    );
    origen.localStorage.push({
      name: 'kengo:modo',
      value: vista === 'paciente' ? 'paciente' : 'fisio',
    });
  }
  return copia;
}

/** Contexto nuevo: sin caché, sin service worker y con el filtro puesto. */
export async function abrirContexto(
  navegador,
  { dispositivo, filtro, estado },
) {
  const contexto = await navegador.newContext({
    ...DISPOSITIVOS[dispositivo],
    locale: 'es-ES',
    timezoneId: ZONA,
    serviceWorkers: 'block',
    ...(estado ? { storageState: estado } : {}),
  });
  // Un elemento que no aparece no puede frenar toda la pasada.
  contexto.setDefaultTimeout(6000);
  contexto.setDefaultNavigationTimeout(30000);
  await contexto.addInitScript(instalarFiltro, filtro);
  return contexto;
}

/**
 * Espera a que la pantalla esté pintada: sin overlay de carga y con todas las
 * consultas respondidas durante `estable` ms seguidos.
 */
export async function esperarContenido(pagina, estable = 500) {
  await pagina.evaluate(() => (window.__estableDesde = null));
  await pagina.waitForFunction(
    (ms) => {
      const w = window;
      const lista =
        document.querySelector('app-root')?.childElementCount > 0 &&
        !document.querySelector('.ui2-page-loader-overlay') &&
        // Con sesión, la primera consulta tarda en salir: no basta con que
        // no haya ninguna pendiente.
        (w.__convex.vista === 'publica' || w.__convex.consultas.length > 1) &&
        w.__convex.consultas.every((q) => q.recibida !== null);
      if (!lista) w.__estableDesde = null;
      else w.__estableDesde ??= performance.now();
      return lista && performance.now() - w.__estableDesde >= ms;
    },
    estable,
    { timeout: 30000, polling: 50 },
  );
}

export async function iniciarSesion(pagina, url, { email, clave }) {
  await pagina.goto(`${url}/login`);
  await pagina.getByLabel('Email', { exact: true }).fill(email);
  await pagina.getByLabel('Contraseña', { exact: true }).fill(clave);
  await pagina.getByRole('button', { name: 'Iniciar sesión' }).click();
  await pagina.waitForURL(/\/inicio/, { timeout: 30000 });
  await esperarContenido(pagina);
}

/**
 * Entra una vez con la cuenta de prueba y elige con qué datos se recorre la
 * app. Las respuestas reales solo se leen en memoria: no se guardan.
 */
export async function preparar(url) {
  const navegador = await chromium.launch();
  try {
    const contexto = await abrirContexto(navegador, {
      dispositivo: 'escritorio',
      filtro: configFiltro({ anonimizar: false, grabar: true }),
    });
    const pagina = await contexto.newPage();
    await iniciarSesion(pagina, url, leerCredenciales());
    const estado = await contexto.storageState();

    const leer = (udf, p = pagina) =>
      p.evaluate((nombre) => {
        const r = window.__convex.respuestas;
        const k = Object.keys(r).find((x) => x.split('|')[1] === nombre);
        return k ? r[k] : null;
      }, udf);
    const abrirYLeer = async (ruta, udf) => {
      const p = await contexto.newPage();
      await p.goto(`${url}${ruta}`);
      await esperarContenido(p);
      return leer(udf, p);
    };

    const yo = await leer('users/queries:me');
    const planes = await leer('plans/queries:listByFisio');
    const miembros = await leer('clinics/queries:getMembers');

    const rutinas = await leer('routines/queries:list');
    const conversaciones = await leer(
      'conversations/queries:listMyConversations',
    );

    const [enCurso, ...detalles] = await Promise.all([
      abrirYLeer(
        '/mis-pacientes',
        'plans/queries:listEnCursoPacientesInClinics',
      ),
      // Los planes propios de la cuenta de prueba, del más reciente al más antiguo.
      ...planes
        .filter((p) => p.pacienteId === yo._id)
        .sort((a, b) => b._creationTime - a._creationTime)
        .slice(0, 6)
        .map((p) => abrirYLeer(`/planes/${p._id}`, 'plans/queries:getById')),
    ]);
    const conEjercicios = detalles.filter((p) => p?.ejercicios.length);
    if (!conEjercicios.length)
      throw new Error(
        'La cuenta de prueba no tiene ningún plan con ejercicios',
      );

    // La sesión del paciente junta cuatro ejercicios distintos de esos planes,
    // el último por tiempo: así salen el contador de series y el temporizador.
    const distintos = new Map();
    for (const p of conEjercicios)
      for (const e of p.ejercicios) distintos.set(e.exerciseId, e);
    const planBase = {
      ...conEjercicios[0],
      ejercicios: [...distintos.values()].slice(0, 4).map((e, i, todos) => ({
        ...e,
        sort: i,
        series: 2,
        descansoSeg: 30,
        diasSemana: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
        ...(i === todos.length - 1
          ? { duracionSeg: 30, repeticiones: undefined, tipo: 'duracion' }
          : { repeticiones: 10, duracionSeg: undefined }),
      })),
    };

    // Un paciente con plan en curso, para que la ficha tenga contenido.
    const [planesPaciente, dias] = await Promise.all([
      abrirYLeer(
        `/mis-pacientes/${enCurso[0]}`,
        'plans/queries:listByPaciente',
      ),
      abrirYLeer(
        `/mis-pacientes/${enCurso[0]}`,
        'rollups/queries:getDailyByPaciente',
      ),
    ]);

    const alias = [...miembros]
      .sort((a, b) => a._id.localeCompare(b._id))
      .map((m, i) => ({
        id: m._id,
        completo: `${m.firstName} ${m.lastName}`,
        email: m.email,
        ...PERSONAS[i % PERSONAS.length],
      }));

    return {
      estado,
      usuarioId: yo._id,
      alias,
      planBase,
      planId: conEjercicios[0]._id,
      pacienteId: enCurso[0],
      planActivoId: planesPaciente?.find((p) => p.estado === 'activo')?._id,
      fechaSesion: dias?.filter((d) => d.totalCompletados > 0).at(-1)?.fecha,
      rutinaId: rutinas[0]?._id,
      conversacionId: conversaciones[0]?._id,
      ejercicioId: planBase.ejercicios[0].exerciseId,
      primerEjercicio: planBase.ejercicios[0].ejercicio.nombreEjercicio,
    };
  } finally {
    await navegador.close();
  }
}
