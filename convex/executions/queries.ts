import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { query } from "../_generated/server";
import { Id } from "../_generated/dataModel";
import { getAuthenticatedUser } from "../_helpers/permissions";
import {
  clinicaPermitida,
  resolveAndAssertPacienteAndClinic,
} from "../_helpers/patientAccess";
import { getPatientToday } from "../_helpers/patientTz";
import { diffDaysYMD } from "../_helpers/datetime";

/** Rango máximo (días, inclusivo) de `listByPacienteInRange`. */
export const RANGO_MAX_DIAS = 366;
/** Tope de ejecuciones de la rama sin paginar de `listByPacienteInRange`. */
export const RANGO_MAX_RESULTADOS = 5000;
/** Tope de `paginationOpts.numItems` en `listByPacienteInRange`. */
export const RANGO_MAX_PAGINA = 500;

/**
 * Lista las ejecuciones de un paciente en una fecha (YYYY-MM-DD).
 * Sustituye al equivalente legacy `records.queries.listByPacienteAndDate`.
 *
 * Aislamiento por clínica: si se pasa `clinicId`, sólo devuelve ejecuciones de
 * esa clínica. Sin `clinicId`, el paciente ve todas las suyas y un fisio solo
 * las de las clínicas que comparte con él.
 */
export const listByPacienteAndDate = query({
  args: {
    pacienteId: v.optional(v.string()),
    clinicId: v.optional(v.id("clinics")),
    fecha: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const { pacienteId: targetUserId, clinicIdsPermitidas: permitidas } =
      await resolveAndAssertPacienteAndClinic(
        ctx,
        args.pacienteId,
        args.clinicId,
        user._id,
      );

    const executions = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_pacienteId_fecha", (q) =>
        q.eq("pacienteId", targetUserId).eq("fecha", args.fecha),
      )
      .collect();

    return executions.filter((e) => clinicaPermitida(e.clinicId, permitidas));
  },
});

/**
 * Lista las ejecuciones de un paciente entre dos fechas (inclusivas).
 * Si no se pasa `hasta`, devuelve hasta hoy (en la TZ del paciente).
 *
 * Para rangos largos (>30 días) usar `paginationOpts`.
 */
export const listByPacienteInRange = query({
  args: {
    pacienteId: v.optional(v.string()),
    clinicId: v.optional(v.id("clinics")),
    desde: v.string(),
    hasta: v.optional(v.string()),
    soloCompletados: v.optional(v.boolean()),
    paginationOpts: v.optional(paginationOptsValidator),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const { pacienteId: targetUserId, clinicIdsPermitidas: permitidas } =
      await resolveAndAssertPacienteAndClinic(
        ctx,
        args.pacienteId,
        args.clinicId,
        user._id,
      );
    const visible = (e: { clinicId?: Id<"clinics">; completado: boolean }) =>
      clinicaPermitida(e.clinicId, permitidas) &&
      (!args.soloCompletados || e.completado);
    const hasta = args.hasta ?? (await getPatientToday(ctx, targetUserId));
    // Topes (S04, plan `rendimiento`): el cliente pide ~15 días.
    if (diffDaysYMD(args.desde, hasta) + 1 > RANGO_MAX_DIAS) {
      throw new ConvexError({
        code: "RANGO_EXCEDIDO",
        message: `El rango de fechas no puede superar ${RANGO_MAX_DIAS} días.`,
      });
    }

    if (args.paginationOpts) {
      const result = await ctx.db
        .query("exerciseExecutions")
        .withIndex("by_pacienteId_fecha", (q) =>
          q
            .eq("pacienteId", targetUserId)
            .gte("fecha", args.desde)
            .lte("fecha", hasta),
        )
        .paginate({
          ...args.paginationOpts,
          numItems: Math.min(
            Math.max(1, args.paginationOpts.numItems),
            RANGO_MAX_PAGINA,
          ),
        });
      if (permitidas || args.soloCompletados) {
        return { ...result, page: result.page.filter(visible) };
      }
      return result;
    }

    const records = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_pacienteId_fecha", (q) =>
        q
          .eq("pacienteId", targetUserId)
          .gte("fecha", args.desde)
          .lte("fecha", hasta),
      )
      .take(RANGO_MAX_RESULTADOS);

    return records.filter(visible);
  },
});

/**
 * Lista las ejecuciones de un paciente en una fecha con datos enriquecidos
 * (planExercise + exercise + plan). Sustituye al equivalente legacy
 * `records.queries.listByPacienteAndDateExpanded`.
 *
 * A diferencia del legacy, los nombres NO están denormalizados en
 * `exerciseExecutions`: se obtienen mediante lookups.
 */
export const listByPacienteAndDateExpanded = query({
  args: {
    pacienteId: v.optional(v.string()),
    clinicId: v.optional(v.id("clinics")),
    fecha: v.string(),
    soloCompletados: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const { pacienteId: targetUserId, clinicIdsPermitidas: permitidas } =
      await resolveAndAssertPacienteAndClinic(
        ctx,
        args.pacienteId,
        args.clinicId,
        user._id,
      );

    const executions = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_pacienteId_fecha", (q) =>
        q.eq("pacienteId", targetUserId).eq("fecha", args.fecha),
      )
      .collect();

    const byClinic = executions.filter((e) =>
      clinicaPermitida(e.clinicId, permitidas),
    );
    const filtered = args.soloCompletados
      ? byClinic.filter((e) => e.completado)
      : byClinic;

    return await Promise.all(
      filtered.map(async (e) => {
        const planExercise = await ctx.db.get(e.planExerciseId);
        const [exercise, plan] = await Promise.all([
          planExercise
            ? ctx.db.get(planExercise.exerciseId)
            : Promise.resolve(null),
          ctx.db.get(e.planId),
        ]);
        return {
          _id: e._id,
          fechaHora: e.fechaHora,
          completado: e.completado,
          repeticionesRealizadas: e.repeticionesRealizadas,
          duracionRealSeg: e.duracionRealSeg,
          dolorEscala: e.dolorEscala,
          esfuerzoEscala: e.esfuerzoEscala,
          notaPaciente: e.notaPaciente,
          sessionId: e.sessionId,
          planExercise: planExercise
            ? {
                _id: planExercise._id,
                sort: planExercise.sort,
                series: planExercise.series,
                repeticiones: planExercise.repeticiones,
                duracionSeg: planExercise.duracionSeg,
                instruccionesPaciente: planExercise.instruccionesPaciente,
                exercise: exercise
                  ? {
                      _id: exercise._id,
                      nombreEjercicio: exercise.nombreEjercicio,
                      portada: exercise.portada,
                    }
                  : null,
                plan: plan
                  ? {
                      _id: plan._id,
                      titulo: plan.titulo,
                    }
                  : null,
              }
            : null,
        };
      }),
    );
  },
});
