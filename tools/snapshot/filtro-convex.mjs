/**
 * Filtro del WebSocket de Convex, dentro de la página.
 *
 * El backend de local es producción. `instalarFiltro` se pasa a
 * `addInitScript` y, antes de que cargue la app:
 *
 * - descarta toda mutación y acción: nada se escribe en producción;
 * - sustituye los datos personales de las respuestas (`cfg.anonimizar`);
 * - adapta las respuestas a la vista pedida (`cfg.vista`), porque las cuentas
 *   de prueba son fisios de una sola clínica;
 * - repite las respuestas de un snapshot anterior (`cfg.datos`);
 * - apunta cada consulta con sus tiempos en `window.__convex`.
 *
 * Se serializa: no puede usar nada de fuera de la función.
 */
export function instalarFiltro(cfg) {
  const consultas = new Map(); // queryId → registro
  const registro = {
    vista: cfg.vista,
    consultas: [],
    bloqueadas: [],
    respuestas: {},
    bytesRecibidos: 0,
  };
  window.__convex = registro;

  // ───────────── Datos personales ─────────────

  const porId = new Map(cfg.alias.map((a) => [a.id, a]));
  const normal = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const porNombre = new Map(cfg.alias.map((a) => [normal(a.completo), a]));
  const POOL = cfg.pool;

  function aliasDe(clave) {
    let h = 7;
    for (const c of clave) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return POOL[h % POOL.length];
  }
  const aliasNombre = (s) => porNombre.get(normal(s)) ?? aliasDe(normal(s));

  // Longitudes parecidas a las reales, para que el diseño se vea igual.
  const FRASES = [
    'Todo bien hoy.',
    'He terminado la sesión sin molestias.',
    'Al principio noté algo de tensión, pero se pasó al calentar.',
    'Hoy he hecho todos los ejercicios. El último me costó un poco más que la semana pasada.',
    'He notado una molestia leve al final del movimiento. Bajé las repeticiones de la última serie y fue mucho mejor que otros días.',
  ];
  function frase(s) {
    return FRASES.reduce((mejor, f) =>
      Math.abs(f.length - s.length) < Math.abs(mejor.length - s.length)
        ? f
        : mejor,
    );
  }

  const TEXTO_LIBRE =
    /^(texto|text|lastMessageText|notaPaciente|nota|observaciones\w*|comentario\w*|notasFisio)$/;
  // Los fisios suelen titular los planes con el nombre de pila del paciente.
  const TITULO = /titulo$|^descripcion$|^nombre$/i;
  const sinTildes = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const pila = new Map(
    cfg.alias.map((a) => [
      sinTildes(normal(a.completo).split(' ')[0]),
      a.nombre2,
    ]),
  );
  // La descripción que propone el editor de planes lleva dos nombres completos.
  const PLAN_PARA =
    /(específicamente para ).+?( por nuestro equipo de fisioterapeutas \().+?(\))/;
  const sinNombres = (s) =>
    s
      .replace(
        PLAN_PARA,
        (_, a, b, c) =>
          `${a}${POOL[6].completo2}${b}${POOL.at(-6).completo2}${c}`,
      )
      .replace(/\p{L}+/gu, (p) => pila.get(sinTildes(p.toLowerCase())) ?? p);
  const NOMBRE_COMPLETO = /^(paciente|fisio|autor|owner|titular|emisor)Nombre$/;
  const FIJOS = {
    telefono: '600 000 000',
    direccion: 'Calle de Ejemplo, 1',
    postal: '38001',
    dni: '',
    token: 'ejemplo',
    tokenPreview: '...ejemplo0',
    codigo: 'EJEMPLO1',
    numeroColegiado: '0000',
    searchableText: '',
  };

  function anonimizar(v) {
    if (Array.isArray(v)) return v.map(anonimizar);
    if (!v || typeof v !== 'object') return v;
    // La clínica es pública (aviso legal) y su marca se ve en toda la app.
    if ('colorPrimario' in v && 'nombre' in v)
      return { ...v, email: v.email && 'clinica@ejemplo.com' };
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (typeof x !== 'string' || x === '') out[k] = anonimizar(x);
      else if (TEXTO_LIBRE.test(k)) out[k] = frase(x);
      else if (NOMBRE_COMPLETO.test(k)) out[k] = aliasNombre(x).completo2;
      else if (/avatar$/i.test(k)) out[k] = null;
      else if (/email/i.test(k)) out[k] = 'persona@ejemplo.com';
      else if (k in FIJOS) out[k] = FIJOS[k];
      // Las cuentas sin activar llevan aquí el email.
      else if (k === 'externalId')
        out[k] = x.replace(/^(pending-)?.*/, '$1ejemplo');
      // Un enlace mágico abre la cuenta de un paciente (y se ve en su QR).
      else if (/[?&]t=/.test(x))
        out[k] = x.replace(/([?&]t=)[^&]+/, '$1ejemplo');
      else if (TITULO.test(k)) out[k] = sinNombres(x);
      else out[k] = x;
    }
    for (const [n, a] of [
      ['firstName', 'lastName'],
      ['otherFirstName', 'otherLastName'],
      ['fisioNombre', 'fisioApellido'],
    ]) {
      if (typeof v[n] !== 'string' || !(a in v)) continue;
      const completo = `${v[n]} ${v[a] ?? ''}`;
      const alias =
        porId.get(v._id) ?? porId.get(v.otherUserId) ?? aliasNombre(completo);
      out[n] = alias.nombre2;
      out[a] = alias.apellidos2;
      if ('email' in out) out.email = alias.email2;
    }
    return out;
  }

  // ───────────── Vistas ─────────────

  const DIA_MS = 86400000;
  const ymd = (desplazamiento) =>
    new Date(Date.parse(`${cfg.hoy}T12:00:00Z`) + desplazamiento * DIA_MS)
      .toISOString()
      .slice(0, 10);
  const DIAS = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
  const diaSemana = (f) => DIAS[new Date(`${f}T12:00:00Z`).getUTCDay()];

  /** Sesión del paciente en curso: la crean las mutaciones, sin servidor. */
  const sesion = { id: null, ejecuciones: [] };

  function planPaciente(yo) {
    return {
      ...cfg.planBase,
      pacienteId: yo,
      pacienteNombre: 'Paciente Demo',
      pacienteEmail: 'persona@ejemplo.com',
      fisioNombre: 'Laura Vega Santos',
      titulo: 'Recuperación de hombro',
      descripcion: 'Movilidad y fuerza para volver a tu actividad habitual.',
      estado: 'activo',
      fechaInicio: ymd(-21),
      fechaFin: ymd(21),
      fechaCierre: undefined,
      planSucesor: null,
      sucesorExiste: false,
    };
  }

  // Un día de cada siete sin sesión y uno parcial: gráficas con contenido.
  function resumenDia(d) {
    const fecha = ymd(-d);
    const total = cfg.planBase.ejercicios.length;
    const hechos = d % 7 === 3 ? 0 : d % 7 === 5 ? Math.ceil(total / 2) : total;
    return {
      _id: `dia${d}`,
      fecha,
      totalEsperados: total,
      totalCompletados: hechos,
      dolorPromedio: hechos ? Math.min(7, 2 + Math.floor(d / 5)) : undefined,
      estadoDia:
        hechos === 0 ? 'fallido' : hechos < total ? 'parcial' : 'completado',
      sessionIds: hechos ? [`sesion${d}`] : [],
      planAggregates: [
        { planId: cfg.planBase._id, esperados: total, completados: hechos },
      ],
    };
  }

  function vistaPaciente(udf, args, real) {
    const yo = args.pacienteId ?? cfg.usuarioId;
    const plan = planPaciente(yo);
    switch (udf) {
      case 'users/queries:me':
        return {
          ...real,
          esFisio: false,
          esPaciente: true,
          clinicas: real.clinicas.map((c) => ({ ...c, puesto: 'paciente' })),
        };
      case 'clinics/queries:myClinicsList':
        return real.map((c) => ({ ...c, puesto: 'paciente' }));
      case 'plans/queries:getActiveForPatientToday':
      case 'plans/queries:getActiveAndFuture':
      case 'plans/queries:listByPaciente':
        return [plan];
      case 'plans/queries:getById':
        return plan;
      case 'plans/queries:getNextSessionForPatient':
        return {
          fecha: ymd(1),
          diaSemana: diaSemana(ymd(1)),
          planTitulo: plan.titulo,
          totalEjercicios: plan.ejercicios.length,
        };
      case 'executions/queries:listByPacienteAndDate':
        return sesion.ejecuciones;
      case 'sessions/queries:getByPacienteAndDateWithExecutions':
        return [];
      case 'assignments/queries:getFisioResponsable':
        return {
          _id: 'asignacion',
          _creationTime: 0,
          pacienteId: yo,
          fisioId: 'fisio',
          clinicId: args.clinicId,
          fisioNombre: 'Laura',
          fisioApellido: 'Vega Santos',
          fisioEmail: 'laura@ejemplo.com',
          fisioAvatar: null,
        };
      case 'rollups/queries:getDailyByPaciente': {
        const out = [];
        for (let d = 20; d >= 1; d--) out.push(resumenDia(d));
        return out.filter(
          (r) => r.fecha >= args.desde && r.fecha <= args.hasta,
        );
      }
      case 'rollups/queries:getWeeklyByPaciente':
        return [51, 52, 53].map((s, i) => ({
          _id: `semana${s}`,
          anioSemana: `${cfg.hoy.slice(0, 4)}-W${s}`,
          adherencia: [72, 81, 88][i],
          rachaMaxima: [2, 3, 4][i],
          dolorMedio: [5, 3.5, 2][i],
        }));
      case 'rollups/queries:getMonthlyByPaciente':
        return [
          {
            _id: 'mes',
            anioMes: cfg.hoy.slice(0, 7),
            adherencia: 82,
            tendenciaAdherencia: 9,
            dolorMedio: 3.2,
          },
        ];
      case 'sessions/queries:listRecentByPaciente': {
        const out = [];
        for (let d = 1; d <= 6; d++) {
          const r = resumenDia(d);
          if (!r.totalCompletados) continue;
          out.push({
            sessionId: `sesion${d}`,
            fecha: r.fecha,
            fechaInicio: `${r.fecha}T17:30:00.000Z`,
            fechaFin: `${r.fecha}T17:52:00.000Z`,
            estado: 'completada',
            totalEsperados: r.totalEsperados,
            totalCompletados: r.totalCompletados,
            duracionTotalSeg: 1320,
            dolorPromedio: r.dolorPromedio,
            planTitulo: plan.titulo,
          });
        }
        return out;
      }
      case 'conversations/queries:listMyConversations':
        return real.slice(0, 1).map((c) => ({
          ...c,
          iAmFisio: false,
          otherIsMyResponsable: true,
          otherFirstName: 'Laura',
          otherLastName: 'Vega Santos',
        }));
      default:
        return real;
    }
  }

  function vista(udf, args, real) {
    if (cfg.vista === 'paciente') return vistaPaciente(udf, args, real);
    if (udf === 'users/queries:me' && real) {
      if (cfg.vista === 'sin-clinica')
        return { ...real, esFisio: false, clinicas: [] };
      if (cfg.vista === 'varias-clinicas')
        return {
          ...real,
          clinicas: [
            ...real.clinicas,
            {
              clinicId: 'clinica-demo',
              nombre: 'Clínica Demo',
              // Con un solo puesto de fisio, la app elige esa clínica sola.
              puesto: 'fisio',
            },
          ],
        };
    }
    if (cfg.vista === 'sin-clinica' && udf === 'clinics/queries:myClinicsList')
      return [];
    if (
      cfg.vista === 'varias-clinicas' &&
      udf === 'clinics/queries:myClinicsList' &&
      real
    )
      return [
        ...real,
        {
          ...real[0],
          _id: 'clinica-demo',
          nombre: 'Clínica Demo',
          nombreComercial: 'Clínica Demo',
          logo: null,
          imagenes: [],
          puesto: 'fisio',
        },
      ];
    return real;
  }

  // ───────────── Respuestas guardadas ─────────────

  function clave(udf, args) {
    const a = { ...args };
    // `id` es un contador del cliente: cambia en cada carga.
    if (a.paginationOpts) a.paginationOpts = { ...a.paginationOpts, id: 0 };
    return `${cfg.vista}|${udf}|${JSON.stringify(a)}`;
  }

  // Cambia dentro del propio recorrido de la sesión: ni se guarda ni se repite.
  const VIVA = 'executions/queries:listByPacienteAndDate';

  function transformar(q, mod) {
    const k = clave(q.udf, q.args);
    if (cfg.datos && k in cfg.datos)
      return {
        type: 'QueryUpdated',
        queryId: mod.queryId,
        value: cfg.datos[k],
        logLines: [],
        journal: mod.journal ?? null,
      };
    const fallo = mod.type === 'QueryFailed';
    if (fallo && cfg.vista === 'fisio') {
      q.error = true;
      return mod;
    }
    let value = fallo ? null : mod.value;
    if (cfg.anonimizar) value = anonimizar(value);
    value = vista(q.udf, q.args, value);
    if (fallo && value === null) {
      q.error = true;
      return mod;
    }
    if (cfg.grabar && q.udf !== VIVA) registro.respuestas[k] = value;
    return {
      type: 'QueryUpdated',
      queryId: mod.queryId,
      value,
      logLines: [],
      journal: mod.journal ?? null,
    };
  }

  // ───────────── WebSocket ─────────────

  const Original = window.WebSocket;
  const CERO = 'AAAAAAAAAAA=';

  window.WebSocket = class extends Original {
    #trozos = [];
    #version = null;
    #alRecibir = null;

    set onmessage(fn) {
      this.#alRecibir = fn;
      super.onmessage = fn && ((e) => this.#recibir(e, fn));
    }
    get onmessage() {
      return this.#alRecibir;
    }

    send(datos) {
      if (!this.url.includes(cfg.host)) return super.send(datos);
      const m = JSON.parse(datos);
      if (m.type === 'Mutation' || m.type === 'Action') {
        registro.bloqueadas.push(`${m.type} ${m.udfPath}`);
        const r = this.#simular(m);
        if (r !== undefined) setTimeout(() => this.#responder(m, r), 30);
        return undefined;
      }
      if (m.type === 'ModifyQuerySet')
        for (const x of m.modifications)
          if (x.type === 'Add') {
            const q = {
              udf: x.udfPath,
              args: x.args[0] ?? {},
              enviada: performance.now(),
              recibida: null,
              bytes: 0,
            };
            consultas.set(x.queryId, q);
            registro.consultas.push(q);
          }
      return super.send(datos);
    }

    /** Solo la sesión del paciente necesita respuesta para avanzar. */
    #simular(m) {
      if (cfg.vista !== 'paciente') return undefined;
      const a = m.args[0] ?? {};
      if (m.udfPath === 'sessions/mutations:create')
        return (sesion.id = 'sesion-demo');
      if (m.udfPath === 'executions/mutations:create') {
        const _id = `ejecucion${sesion.ejecuciones.length}`;
        sesion.ejecuciones.push({ ...a, _id });
        return _id;
      }
      if (
        m.udfPath === 'executions/mutations:applyFeedbackBatch' ||
        m.udfPath === 'sessions/mutations:complete'
      )
        return null;
      return undefined;
    }

    #responder(m, result) {
      const enviar = (data) =>
        this.#alRecibir?.(
          new MessageEvent('message', { data: JSON.stringify(data) }),
        );
      enviar({
        type: 'MutationResponse',
        requestId: m.requestId,
        success: true,
        result,
        ts: CERO,
        logLines: [],
      });
      // El cliente resuelve la mutación con la siguiente transición.
      if (this.#version)
        enviar({
          type: 'Transition',
          startVersion: this.#version,
          endVersion: this.#version,
          modifications: [],
        });
    }

    #recibir(e, fn) {
      if (!this.url.includes(cfg.host)) return fn(e);
      registro.bytesRecibidos += e.data.length;
      let m = JSON.parse(e.data);
      if (m.type === 'TransitionChunk') {
        this.#trozos.push(m.chunk);
        if (this.#trozos.length < m.totalParts) return undefined;
        m = JSON.parse(this.#trozos.join(''));
        this.#trozos = [];
      }
      if (m.type !== 'Transition') return fn(e);
      this.#version = m.endVersion;
      const ahora = performance.now();
      m.modifications = m.modifications.map((mod) => {
        const q = consultas.get(mod.queryId);
        if (!q || mod.type === 'QueryRemoved') return mod;
        q.recibida ??= ahora;
        q.bytes ||= JSON.stringify(mod.value ?? null).length;
        return transformar(q, mod);
      });
      return fn(new MessageEvent('message', { data: JSON.stringify(m) }));
    }
  };
}
