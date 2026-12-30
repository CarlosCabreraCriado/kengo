import { ConvexError, v } from "convex/values";
import { MutationCtx } from "../_generated/server";
import { mutation } from "../_helpers/mutationWithTriggers";
import { internal } from "../_generated/api";
import { Doc, Id } from "../_generated/dataModel";
import { getAuthenticatedUser } from "../_helpers/permissions";
import { getClinicIdForPatient } from "../_helpers/expectedExercises";
import {
  cerrarSiDiaTerminado,
  openOrResumeImpl,
  recomputeAggregatesAndCheckAutoCloseImpl,
} from "../sessions/internal";
import { getCurrentDateInTz } from "../_helpers/datetime";
import { tzOf } from "../_helpers/patientTz";

/** Antigüedad máxima de un registro enviado tarde (D6, plan `prelanzamiento`). */
export const REALIZADO_EN_MAX_ATRASO_MS = 48 * 60 * 60 * 1000;
/** Tolerancia hacia el futuro por relojes de dispositivo algo adelantados. */
export const REALIZADO_EN_MAX_ADELANTO_MS = 5 * 60 * 1000;
/** Código del `ConvexError` que el cliente usa para descartar el registro. */
export const REGISTRO_CADUCADO = "REGISTRO_CADUCADO";

/** Longitud máxima de la nota del paciente; lo que exceda se recorta. */
export const NOTA_PACIENTE_MAX = 2000;
/** Máximo de entradas por llamada en las mutations por lotes. */
export const LOTE_MAX = 200;
export const VALOR_FUERA_DE_RANGO = "VALOR_FUERA_DE_RANGO";
export const LOTE_DEMASIADO_GRANDE = "LOTE_DEMASIADO_GRANDE";

function assertEscala(campo: string, valor: number | undefined): void {
  if (valor === undefined) return;
  if (!Number.isInteger(valor) || valor < 0 || valor > 10) {
    throw new ConvexError({
      code: VALOR_FUERA_DE_RANGO,
      message: `${campo} debe ser un entero entre 0 y 10.`,
    });
  }
}

/**
 * Valida el feedback de una ejecución y devuelve la entrada saneada. Las
 * escalas fuera de 0–10 se rechazan (generarían alertas de dolor falsas; la
 * UI solo ofrece 0–10). La nota NO se rechaza por larga: el textarea del
 * feedback no tiene `maxLength` y las apps publicadas pueden enviar más, así
 * que se recorta a `NOTA_PACIENTE_MAX` para no dejar el registro atascado en
 * la cola de reintentos del cliente.
 */
function sanearFeedback<
  T extends {
    dolorEscala?: number;
    esfuerzoEscala?: number;
    notaPaciente?: string;
  },
>(entrada: T): T {
  assertEscala("dolorEscala", entrada.dolorEscala);
  assertEscala("esfuerzoEscala", entrada.esfuerzoEscala);
  if (
    entrada.notaPaciente !== undefined &&
    entrada.notaPaciente.length > NOTA_PACIENTE_MAX
  ) {
    return {
      ...entrada,
      notaPaciente: entrada.notaPaciente.slice(0, NOTA_PACIENTE_MAX),
    };
  }
  return entrada;
}

function assertTamanoLote(n: number): void {
  if (n > LOTE_MAX) {
    throw new ConvexError({
      code: LOTE_DEMASIADO_GRANDE,
      message: `Como máximo ${LOTE_MAX} registros por envío.`,
    });
  }
}

/**
 * La fecha civil de una execution se deriva SIEMPRE en servidor con la zona
 * horaria persistida del paciente (`users.timezone`, fallback Europe/Madrid).
 * La `fecha` que envíe el cliente es solo telemetría — así el sistema es
 * inmune a builds nativas desactualizadas y a clientes con zona mal
 * configurada.
 *
 * El instante es el de llegada salvo que el cliente envíe `realizadoEn`
 * (D6): la hora real del ejercicio, fijada al hacerlo y conservada en la cola
 * de reintentos. Se acepta si cae entre «ahora − 48 h» y «ahora + 5 min»;
 * fuera de esa ventana se rechaza con `ConvexError({ code:
 * "REGISTRO_CADUCADO" })` para que el cliente lo descarte. Las apps
 * instaladas sin el campo siguen fechándose con la hora de llegada.
 *
 * Devuelve la fecha que se debe persistir.
 */
function derivePatientFecha(
  pacienteId: Id<"users">,
  tz: string,
  fechaRecibida: string | undefined,
  realizadoEn?: number,
): string {
  let instante = new Date();
  if (realizadoEn !== undefined) {
    const ahora = instante.getTime();
    if (
      !Number.isFinite(realizadoEn) ||
      realizadoEn < ahora - REALIZADO_EN_MAX_ATRASO_MS ||
      realizadoEn > ahora + REALIZADO_EN_MAX_ADELANTO_MS
    ) {
      throw new ConvexError({
        code: REGISTRO_CADUCADO,
        message:
          "Este registro tiene más de 48 horas y ya no se puede guardar.",
      });
    }
    instante = new Date(realizadoEn);
  }
  const fecha = getCurrentDateInTz(tz, instante);
  if (fechaRecibida && fechaRecibida !== fecha) {
    console.warn(
      `[tz_mismatch] paciente=${pacienteId} fecha_recibida=${fechaRecibida} ` +
        `fecha_derivada=${fecha} tz=${tz} — se ignora la fecha del cliente.`,
    );
  }
  return fecha;
}

/**
 * Clínica a la que se atribuye una ejecución: la del PLAN, no la primera
 * membresía del paciente. Un paciente multiclínica entrena planes de varias
 * clínicas y cada ejecución (y su sesión y alertas) debe quedar en la suya,
 * o la clínica dueña del plan deja de ver la adherencia y la otra ve datos
 * ajenos. Los planes legados sin `clinicId` recaen en la primera membresía.
 *
 * Verifica además que el plan pertenece al paciente autenticado.
 */
async function resolveClinicIdForPlan(
  ctx: MutationCtx,
  planId: Id<"plans">,
  pacienteId: Id<"users">,
): Promise<Id<"clinics">> {
  const plan = await ctx.db.get(planId);
  if (!plan) throw new Error(`plan no encontrado: ${planId}`);
  if (plan.pacienteId !== pacienteId) {
    throw new Error("No tienes acceso a este recurso");
  }
  const clinicId =
    plan.clinicId ?? (await getClinicIdForPatient(ctx, pacienteId));
  if (!clinicId) throw new Error("Paciente sin clínica asignada");
  return clinicId;
}

const exerciseExecutionArgs = {
  planExerciseId: v.id("planExercises"),
  fechaHora: v.string(),
  // Solo telemetría desde clientes ≥ fix TZ; los antiguos la siguen enviando.
  fecha: v.optional(v.string()),
  completado: v.boolean(),
  repeticionesRealizadas: v.optional(v.number()),
  duracionRealSeg: v.optional(v.number()),
  dolorEscala: v.optional(v.number()),
  esfuerzoEscala: v.optional(v.number()),
  notaPaciente: v.optional(v.string()),
  // D6: instante real del ejercicio (ms epoch). Opcional: las apps 1.2.x no
  // lo envían y se fechan con la hora de llegada.
  realizadoEn: v.optional(v.number()),
};

interface ExecutionEntrada {
  planExerciseId: Id<"planExercises">;
  fechaHora: string;
  completado: boolean;
  repeticionesRealizadas?: number;
  duracionRealSeg?: number;
  dolorEscala?: number;
  esfuerzoEscala?: number;
  notaPaciente?: string;
}

/**
 * Inserta o reutiliza la ejecución de un ejercicio dentro de una sesión.
 *
 * Idempotencia por IDENTIDAD para completadas: si ya existe una execution
 * completada para `(sessionId, planExerciseId)`, se parchea con los últimos
 * valores (solo los campos definidos — un reintento sin feedback no borra la
 * nota/dolor ya guardados) y `fechaHora` nueva, devolviendo el id canónico.
 * Así los reintentos del cliente con distinto `fechaHora` no crean filas
 * duplicadas que inflen los contadores.
 *
 * Las no-completadas mantienen el dedup por terna exacta
 * `(sessionId, planExerciseId, fechaHora)` (comportamiento previo).
 */
async function upsertExecutionImpl(
  ctx: MutationCtx,
  params: {
    sessionId: Id<"sessions">;
    pacienteId: Id<"users">;
    planId: Id<"plans">;
    clinicId: Id<"clinics">;
    fecha: string;
    entrada: ExecutionEntrada;
  },
): Promise<Id<"exerciseExecutions">> {
  const { sessionId, pacienteId, planId, clinicId, fecha, entrada } = params;

  const existentes = await ctx.db
    .query("exerciseExecutions")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .filter((q) => q.eq(q.field("planExerciseId"), entrada.planExerciseId))
    .collect();

  if (entrada.completado) {
    const previa = existentes.find((e) => e.completado);
    if (previa) {
      const patch: Partial<{
        fechaHora: string;
        repeticionesRealizadas: number;
        duracionRealSeg: number;
        dolorEscala: number;
        esfuerzoEscala: number;
        notaPaciente: string;
      }> = { fechaHora: entrada.fechaHora };
      if (entrada.repeticionesRealizadas !== undefined)
        patch.repeticionesRealizadas = entrada.repeticionesRealizadas;
      if (entrada.duracionRealSeg !== undefined)
        patch.duracionRealSeg = entrada.duracionRealSeg;
      if (entrada.dolorEscala !== undefined)
        patch.dolorEscala = entrada.dolorEscala;
      if (entrada.esfuerzoEscala !== undefined)
        patch.esfuerzoEscala = entrada.esfuerzoEscala;
      if (entrada.notaPaciente !== undefined)
        patch.notaPaciente = entrada.notaPaciente;
      await ctx.db.patch(previa._id, patch);
      return previa._id;
    }
  } else {
    const dup = existentes.find((e) => e.fechaHora === entrada.fechaHora);
    if (dup) return dup._id;
  }

  return await ctx.db.insert("exerciseExecutions", {
    sessionId,
    planExerciseId: entrada.planExerciseId,
    pacienteId,
    planId,
    clinicId,
    fecha,
    fechaHora: entrada.fechaHora,
    completado: entrada.completado,
    repeticionesRealizadas: entrada.repeticionesRealizadas,
    duracionRealSeg: entrada.duracionRealSeg,
    dolorEscala: entrada.dolorEscala,
    esfuerzoEscala: entrada.esfuerzoEscala,
    notaPaciente: entrada.notaPaciente,
  });
}

/**
 * Inserta una ejecución del paciente autenticado. Crea/reanuda la sesión
 * del día, recompute agregados (auto-cierra si completa todo), genera
 * alerta de comentario si hay nota.
 *
 * Idempotente por IDENTIDAD `(sessionId, planExerciseId)` para completadas
 * (ver `upsertExecutionImpl`); por terna con `fechaHora` para el resto.
 */
export const create = mutation({
  args: exerciseExecutionArgs,
  handler: async (ctx, args): Promise<Id<"exerciseExecutions">> => {
    const user = await getAuthenticatedUser(ctx);
    return await createImpl(ctx, user, sanearFeedback(args));
  },
});

/**
 * Versión batch optimizada: inserta varias ejecuciones, hace 1 sola
 * recomputación al final por (sesión) y 1 trigger de alerta por nota.
 */
export const createBatch = mutation({
  args: {
    entradas: v.array(v.object(exerciseExecutionArgs)),
  },
  handler: async (ctx, args): Promise<Id<"exerciseExecutions">[]> => {
    const user = await getAuthenticatedUser(ctx);
    if (args.entradas.length === 0) return [];
    assertTamanoLote(args.entradas.length);
    const entradas = args.entradas.map(sanearFeedback);

    const ids: Id<"exerciseExecutions">[] = [];
    const sesionesAfectadas = new Set<Id<"sessions">>();

    // Caches locales para evitar lookups repetidos: planExerciseId → planId
    // y planId → clínica del plan.
    const planIdCache = new Map<Id<"planExercises">, Id<"plans">>();
    const clinicIdCache = new Map<Id<"plans">, Id<"clinics">>();

    for (const entrada of entradas) {
      let planId = planIdCache.get(entrada.planExerciseId);
      if (!planId) {
        const planExercise = await ctx.db.get(entrada.planExerciseId);
        if (!planExercise) {
          throw new Error(
            `planExercise no encontrado: ${entrada.planExerciseId}`,
          );
        }
        planId = planExercise.planId;
        planIdCache.set(entrada.planExerciseId, planId);
      }

      let clinicId = clinicIdCache.get(planId);
      if (!clinicId) {
        clinicId = await resolveClinicIdForPlan(ctx, planId, user._id);
        clinicIdCache.set(planId, clinicId);
      }

      const fecha = derivePatientFecha(
        user._id,
        tzOf(user),
        entrada.fecha,
        entrada.realizadoEn,
      );
      const sessionId = await openOrResumeImpl(ctx, user._id, fecha, clinicId);

      const executionId = await upsertExecutionImpl(ctx, {
        sessionId,
        pacienteId: user._id,
        planId,
        clinicId,
        fecha,
        entrada,
      });
      ids.push(executionId);
      sesionesAfectadas.add(sessionId);

      // Alerta de comentario si hay nota.
      if (entrada.completado && entrada.notaPaciente?.trim()) {
        await ctx.runMutation(internal.alerts.internal.createCommentAlert, {
          pacienteId: user._id,
          sessionId,
          exerciseExecutionId: executionId,
          texto: entrada.notaPaciente,
        });
      }
    }

    // 1 recompute por sesión afectada al final del batch.
    for (const sessionId of sesionesAfectadas) {
      await recomputeAggregatesAndCheckAutoCloseImpl(ctx, sessionId);
      await cerrarSiDiaTerminado(ctx, sessionId, tzOf(user));
    }

    return ids;
  },
});

/**
 * Aplica feedback (dolor/esfuerzo/nota) a `exerciseExecutions` ya existentes
 * y recomputa los agregados de cada sesión afectada una sola vez al final.
 *
 * Diseñado para el cierre de la sesión cuando el frontend ya insertó las
 * executions al instante (sin feedback) y ahora aplica los datos del paciente
 * en un solo round-trip. Convex ejecuta la mutation en una transacción, así
 * que si una entrada falla, todas las anteriores se revierten.
 */
export const applyFeedbackBatch = mutation({
  args: {
    entradas: v.array(
      v.object({
        executionId: v.id("exerciseExecutions"),
        dolorEscala: v.optional(v.number()),
        esfuerzoEscala: v.optional(v.number()),
        notaPaciente: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args): Promise<Id<"exerciseExecutions">[]> => {
    const user = await getAuthenticatedUser(ctx);
    if (args.entradas.length === 0) return [];
    assertTamanoLote(args.entradas.length);
    const entradas = args.entradas.map(sanearFeedback);

    const sesionesAfectadas = new Set<Id<"sessions">>();
    const ids: Id<"exerciseExecutions">[] = [];

    for (const entrada of entradas) {
      const execution = await ctx.db.get(entrada.executionId);
      if (!execution) {
        throw new Error(`execution no encontrada: ${entrada.executionId}`);
      }
      if (execution.pacienteId !== user._id) {
        throw new Error(
          `unauthorized: execution ${entrada.executionId} no pertenece al paciente autenticado`,
        );
      }

      const tieneNotaPrevia = !!execution.notaPaciente?.trim();
      const notaNueva = !tieneNotaPrevia && !!entrada.notaPaciente?.trim();

      const patch: {
        dolorEscala?: number;
        esfuerzoEscala?: number;
        notaPaciente?: string;
      } = {};
      if (entrada.dolorEscala !== undefined)
        patch.dolorEscala = entrada.dolorEscala;
      if (entrada.esfuerzoEscala !== undefined)
        patch.esfuerzoEscala = entrada.esfuerzoEscala;
      if (entrada.notaPaciente !== undefined)
        patch.notaPaciente = entrada.notaPaciente;

      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(entrada.executionId, patch);
      }

      sesionesAfectadas.add(execution.sessionId);
      ids.push(entrada.executionId);

      // Alerta de comentario solo si la nota es nueva y la execution está
      // marcada como completada. `createCommentAlert` ya es idempotente por
      // `exerciseExecutionId`, pero comprobamos aquí para evitar el round-trip.
      if (notaNueva && execution.completado) {
        await ctx.runMutation(internal.alerts.internal.createCommentAlert, {
          pacienteId: user._id,
          sessionId: execution.sessionId,
          exerciseExecutionId: entrada.executionId,
          texto: entrada.notaPaciente!,
        });
      }
    }

    for (const sessionId of sesionesAfectadas) {
      await recomputeAggregatesAndCheckAutoCloseImpl(ctx, sessionId);
    }

    return ids;
  },
});

async function createImpl(
  ctx: MutationCtx,
  paciente: Doc<"users">,
  args: {
    planExerciseId: Id<"planExercises">;
    fechaHora: string;
    fecha?: string;
    completado: boolean;
    repeticionesRealizadas?: number;
    duracionRealSeg?: number;
    dolorEscala?: number;
    esfuerzoEscala?: number;
    notaPaciente?: string;
    realizadoEn?: number;
  },
): Promise<Id<"exerciseExecutions">> {
  const pacienteId = paciente._id;
  const planExercise = await ctx.db.get(args.planExerciseId);
  if (!planExercise) throw new Error("planExercise no encontrado");
  const planId = planExercise.planId;

  const clinicId = await resolveClinicIdForPlan(ctx, planId, pacienteId);

  const fecha = derivePatientFecha(
    pacienteId,
    tzOf(paciente),
    args.fecha,
    args.realizadoEn,
  );

  const sessionId = await openOrResumeImpl(ctx, pacienteId, fecha, clinicId);

  const executionId = await upsertExecutionImpl(ctx, {
    sessionId,
    pacienteId,
    planId,
    clinicId,
    fecha,
    entrada: args,
  });

  await recomputeAggregatesAndCheckAutoCloseImpl(ctx, sessionId);
  await cerrarSiDiaTerminado(ctx, sessionId, tzOf(paciente));

  if (args.completado && args.notaPaciente?.trim()) {
    await ctx.runMutation(internal.alerts.internal.createCommentAlert, {
      pacienteId,
      sessionId,
      exerciseExecutionId: executionId,
      texto: args.notaPaciente,
    });
  }

  return executionId;
}
