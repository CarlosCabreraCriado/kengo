import { v } from "convex/values";
import { internalMutation, MutationCtx, QueryCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import {
  CLINIC_REF_TZ,
  getDateOffsetInTz,
  anioMes,
  diffDaysYMD,
  previousAnioMes,
} from "../_helpers/datetime";
import { getPatientToday, getPatientTz } from "../_helpers/patientTz";
import {
  computeRiskScore,
  computeRachaActual,
} from "../_helpers/rollupComputation";
import { pacienteTienePlanEnCurso } from "../_helpers/planStatus";
import { getReferenciaInactividad } from "../_helpers/inactividad";
import { syncPatientAggregateValue } from "../_helpers/syncPatientAggregateValue";
import { executionsByPacienteDolor } from "../aggregates/executionsByPacienteDolor";
import { patientsByClinicAdherencia } from "../aggregates/patientsByClinicAdherencia";
import { patientsByClinicRiskScore } from "../aggregates/patientsByClinicRiskScore";
import { patientsByClinicDolor } from "../aggregates/patientsByClinicDolor";
import { patientsWithActivePlanByClinic } from "../aggregates/patientsWithActivePlanByClinic";
import { plansByClinicActive } from "../aggregates/plansByClinicActive";
import { sessionsByClinic } from "../aggregates/sessionsByClinic";

type Ventana = "7d" | "15d" | "30d";
export const VENTANAS: Ventana[] = ["7d", "15d", "30d"];
const ventanaValidator = v.union(
  v.literal("7d"),
  v.literal("15d"),
  v.literal("30d"),
);

function ventanaDays(ventana: Ventana): number {
  if (ventana === "7d") return 7;
  if (ventana === "15d") return 15;
  return 30;
}

/**
 * Recompute idempotente de `patientMetricsSnapshot` para un paciente y todas
 * las ventanas indicadas (default: 7d, 15d, 30d).
 *
 * Tras la partición por clínica (fase 3a), el snapshot pasa a ser
 * `(pacienteId, clinicId, ventana)`: si el paciente está en varias clínicas
 * con planes, se generan N snapshots por ventana. Se itera sobre las clínicas
 * donde el paciente tiene rol `paciente` y al menos un plan activo.
 */
export const recomputePatient = internalMutation({
  args: {
    pacienteId: v.id("users"),
    ventanas: v.optional(v.array(ventanaValidator)),
  },
  handler: async (ctx, args): Promise<void> => {
    const ventanas = args.ventanas ?? VENTANAS;
    const clinicIds = await getPacienteClinicIdsWithActivePlans(
      ctx,
      args.pacienteId,
    );
    for (const clinicId of clinicIds) {
      for (const ventana of ventanas) {
        await recomputePatientForWindow(
          ctx,
          args.pacienteId,
          clinicId,
          ventana,
        );
      }
    }
  },
});

/**
 * Devuelve las clínicas donde el paciente tiene al menos un plan activo
 * (vigente). Es el conjunto que justifica un snapshot por clínica.
 */
async function getPacienteClinicIdsWithActivePlans(
  ctx: MutationCtx,
  pacienteId: Id<"users">,
): Promise<Id<"clinics">[]> {
  const planesActivos = await ctx.db
    .query("plans")
    .withIndex("by_pacienteId_estado", (q) =>
      q.eq("pacienteId", pacienteId).eq("estado", "activo"),
    )
    .collect();
  const set = new Set<Id<"clinics">>();
  for (const p of planesActivos) {
    if (p.clinicId) set.add(p.clinicId);
  }
  return [...set];
}

async function recomputePatientForWindow(
  ctx: MutationCtx,
  pacienteId: Id<"users">,
  clinicId: Id<"clinics">,
  ventana: Ventana,
): Promise<void> {
  const dias = ventanaDays(ventana);
  // Ventana anclada al "hoy" del PACIENTE (su TZ): coherente con la fecha
  // que sellan sus executions/sessions.
  const tz = await getPatientTz(ctx, pacienteId);
  const desde = getDateOffsetInTz(tz, -dias + 1);
  const hasta = getDateOffsetInTz(tz, 0);

  const dailies = await ctx.db
    .query("dailyPatientRollup")
    .withIndex("by_pacienteId_clinicId_fecha", (q) =>
      q
        .eq("pacienteId", pacienteId)
        .eq("clinicId", clinicId)
        .gte("fecha", desde)
        .lte("fecha", hasta),
    )
    .collect();

  // Iteramos dailies una sola vez: derivamos ultimaActividad, dailyByFecha
  // (para rachaActual) y los conteos canónicos de adherencia.
  //
  // Adherencia: misma fórmula que `cumplimiento.service.ts:buildCumplimientoResponse`
  // y que `aggregateDailies` en `rollups/internal.ts`:
  //   diasProgramados = completado + parcial + fallido
  //   adherencia = round(diasCompletados / diasProgramados * 100)
  // El cálculo previo leía `executionsByPaciente.sum/count`, que solo cuenta
  // ejecuciones reales y tiende a 100% cuando el paciente abre la app
  // esporádicamente pero completa todo lo que abre — divergiendo del detalle.
  let ultimaActividad: string | undefined;
  const dailyByFecha = new Map<string, Doc<"dailyPatientRollup">>();
  let diasProgramados = 0;
  let diasCompletados = 0;

  for (const d of dailies) {
    dailyByFecha.set(d.fecha, d);
    // Última actividad: solo días con ejercicios realmente completados.
    // `fallido` (día con plan y 0 completados) NO es actividad — equivale a
    // un día perdido. Mismo criterio que `cumplimiento.service.ts`.
    if (d.totalCompletados > 0) {
      if (!ultimaActividad || d.fecha > ultimaActividad) {
        ultimaActividad = d.fecha;
      }
    }
    if (
      d.estadoDia === "completado" ||
      d.estadoDia === "parcial" ||
      d.estadoDia === "fallido"
    ) {
      diasProgramados += 1;
      if (d.estadoDia === "completado") diasCompletados += 1;
    }
  }

  const adherencia =
    diasProgramados > 0
      ? Math.round((diasCompletados / diasProgramados) * 100)
      : undefined;

  // Dolor sigue leyéndose del aggregate por ejecución: el KPI de dolor del
  // detalle consume el mismo snapshot (no recalcula), así que no hay
  // discrepancia visible que arreglar aquí.
  const aggNamespace: [Id<"users">, Id<"clinics">] = [pacienteId, clinicId];
  const aggBounds = {
    lower: { key: desde, inclusive: true },
    upper: { key: hasta, inclusive: true },
  } as const;
  const dolorCount = await executionsByPacienteDolor.count(ctx, {
    namespace: aggNamespace,
    bounds: aggBounds,
  });
  const dolorSum = await executionsByPacienteDolor.sum(ctx, {
    namespace: aggNamespace,
    bounds: aggBounds,
  });
  const dolorPromedio =
    dolorCount > 0
      ? Math.round((dolorSum / dolorCount) * 100) / 100
      : undefined;

  // `inactividadDias` mide inactividad honesta:
  //  - con actividad en la ventana: días desde la última actividad real.
  //  - sin actividad: días desde que el paciente estaba REALMENTE obligado a
  //    tener actividad (el más reciente entre inicio del plan en curso y su
  //    fecha de alta en la clínica), acotado a la ventana. Antes se asumía la
  //    ventana completa (7d), lo que marcaba como inactivos a pacientes recién
  //    dados de alta o con plan recién asignado. La referencia solo se consulta
  //    en la rama sin actividad (la cohorte afectada), evitando lecturas extra.
  let inactividadDias: number;
  if (ultimaActividad) {
    inactividadDias = Math.max(0, diffDaysYMD(ultimaActividad, hasta));
  } else {
    const refInicio = await getReferenciaInactividad(
      ctx,
      pacienteId,
      clinicId,
      hasta,
      tz,
    );
    inactividadDias = Math.min(
      dias,
      Math.max(0, diffDaysYMD(refInicio, hasta)),
    );
  }

  // Racha actual: serie de los últimos N días en orden cronológico (TZ paciente).
  const fechas: string[] = [];
  for (let i = -dias + 1; i <= 0; i++) {
    fechas.push(getDateOffsetInTz(tz, i));
  }
  const rachaActual = computeRachaActual(
    fechas.map((f) => dailyByFecha.get(f)?.estadoDia ?? "sin_plan"),
  );

  // Tendencia (solo afecta a riskScore): mes actual vs anterior, de esta clínica.
  const mesActual = anioMes(hasta);
  const monthlyActual = await ctx.db
    .query("monthlyPatientRollup")
    .withIndex("by_pacienteId_clinicId_anioMes", (q) =>
      q
        .eq("pacienteId", pacienteId)
        .eq("clinicId", clinicId)
        .eq("anioMes", mesActual),
    )
    .unique();
  const tendenciaAdherencia = monthlyActual?.tendenciaAdherencia;

  // Para riskScore tratamos "sin adherencia medible" como 0%: el paciente
  // no ha tenido días con plan y su riesgo lo determina `inactividadDias`.
  const riskScore = computeRiskScore({
    inactividadDias,
    adherencia: adherencia ?? 0,
    tendenciaAdherencia,
  });

  // Resolver fisioId desde un plan de esta clínica (activo o, en su defecto,
  // cualquiera). Buscamos primero el plan activo de la clínica.
  const planesActivosClinica = await ctx.db
    .query("plans")
    .withIndex("by_pacienteId_estado", (q) =>
      q.eq("pacienteId", pacienteId).eq("estado", "activo"),
    )
    .collect();
  const planActivoClinica = planesActivosClinica.find(
    (p) => p.clinicId === clinicId,
  );
  let fisioId = planActivoClinica?.fisioId;
  if (!fisioId) {
    const planesPaciente = await ctx.db
      .query("plans")
      .withIndex("by_pacienteId", (q) => q.eq("pacienteId", pacienteId))
      .collect();
    fisioId = planesPaciente.find((p) => p.clinicId === clinicId)?.fisioId;
  }
  if (!fisioId) return; // sin fisio en esta clínica → no snapshoteable

  // El snapshot existente puede haber sido escrito por la versión antigua
  // (sin distinguir clínica). Si el snapshot de esta `(paciente, ventana)`
  // tiene un `clinicId` distinto, lo dejamos en paz y creamos uno nuevo
  // (el backfill normalizará el modelo).
  const existing = await ctx.db
    .query("patientMetricsSnapshot")
    .withIndex("by_pacienteId_ventana", (q) =>
      q.eq("pacienteId", pacienteId).eq("ventana", ventana),
    )
    .filter((q) => q.eq(q.field("clinicId"), clinicId))
    .first();

  const payload = {
    pacienteId,
    clinicId,
    fisioId,
    ventana,
    adherencia,
    dolorPromedio,
    ultimaActividad,
    inactividadDias,
    rachaActual,
    riskScore,
    actualizadoEn: Date.now(),
  };

  if (existing) {
    await ctx.db.patch(existing._id, payload);
  } else {
    await ctx.db.insert("patientMetricsSnapshot", payload);
  }

  // Mantener DirectAggregates sincronizados con los valores del snapshot.
  // Sync 100% idempotente: usamos `insertIfDoesNotExist` también cuando el
  // valor no cambia, para reconciliar el aggregate si fue purgado
  // externamente por `_syncPatientActiveStateInClinic` (cascada plan
  // completado/cancelado/expirado). El sync anterior hacía no-op cuando
  // `oldValue === newValue`, permitiendo drift permanente: si entre dos
  // recomputes el paciente quedó transitoriamente inactivo y la cascada
  // purgó las entries, al volver activo con la misma adherencia el aggregate
  // seguía vacío (ver AUDITORIA_AGGREGATES_CONVEX.md Bug 3).
  const dirNS: [Id<"clinics">, Ventana] = [clinicId, ventana];
  await syncPatientAggregateValue(
    ctx,
    patientsByClinicAdherencia,
    dirNS,
    pacienteId,
    existing?.adherencia,
    adherencia,
    true,
  );
  await syncPatientAggregateValue(
    ctx,
    patientsByClinicRiskScore,
    dirNS,
    pacienteId,
    existing?.riskScore,
    riskScore,
    false,
  );
  await syncPatientAggregateValue(
    ctx,
    patientsByClinicDolor,
    dirNS,
    pacienteId,
    existing?.dolorPromedio,
    dolorPromedio,
    true,
  );
}

/**
 * Recompute idempotente de `clinicMetricsSnapshot` para una clínica y todas
 * las ventanas indicadas.
 */
export const recomputeClinic = internalMutation({
  args: {
    clinicId: v.id("clinics"),
    ventanas: v.optional(v.array(ventanaValidator)),
  },
  handler: async (ctx, args): Promise<void> => {
    const ventanas = args.ventanas ?? VENTANAS;
    for (const ventana of ventanas) {
      await recomputeClinicForWindow(ctx, args.clinicId, ventana);
    }
  },
});

/** Retraso del recálculo diferido: agrupa los cierres de una ráfaga. */
export const RECOMPUTE_CLINIC_DELAY_MS = 5_000;

/**
 * Programa el recálculo de `clinicMetricsSnapshot` de una clínica sin hacerlo
 * en la transacción del llamador (plan `rendimiento`, S05). Si ya hay uno
 * pendiente (marca en `clinicMetricsRecomputePending`), no hace nada: N
 * cierres seguidos producen un único recálculo. `recomputeClinicPendiente`
 * borra la marca en la misma transacción en que recalcula, así que un cierre
 * que llega después programa otro y la clínica nunca queda sin recalcular.
 */
export async function programarRecalculoClinica(
  ctx: MutationCtx,
  clinicId: Id<"clinics">,
): Promise<void> {
  const pendiente = await ctx.db
    .query("clinicMetricsRecomputePending")
    .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
    .first();
  if (pendiente) return;
  await ctx.db.insert("clinicMetricsRecomputePending", { clinicId });
  await ctx.scheduler.runAfter(
    RECOMPUTE_CLINIC_DELAY_MS,
    internal.snapshots.internal.recomputeClinicPendiente,
    { clinicId },
  );
}

/** Ejecuta el recálculo que dejó programado `programarRecalculoClinica`. */
export const recomputeClinicPendiente = internalMutation({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, args): Promise<void> => {
    const marcas = await ctx.db
      .query("clinicMetricsRecomputePending")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", args.clinicId))
      .collect();
    for (const m of marcas) await ctx.db.delete(m._id);
    // Clínica purgada mientras tanto: no se resucita su snapshot.
    if (!(await ctx.db.get(args.clinicId))) return;
    for (const ventana of VENTANAS) {
      await recomputeClinicForWindow(ctx, args.clinicId, ventana);
    }
  },
});

/**
 * Tope de alertas pendientes que se cuentan en el snapshot de la clínica: por
 * encima, el valor se satura (la UI lista las 50 más recientes, D8).
 */
export const ALERTAS_PENDIENTES_TOPE = 1000;

async function recomputeClinicForWindow(
  ctx: MutationCtx,
  clinicId: Id<"clinics">,
  ventana: Ventana,
): Promise<void> {
  // pacientesActivos (F7-close): pacientes ÚNICOS con al menos un plan en
  // curso, leído del DirectAggregate `patientsWithActivePlanByClinic`. La
  // unicidad la garantiza el aggregate (id=pacienteId); el sync vive en
  // `_syncPatientActiveStateInClinic` (mutations de planes + sweep diario).
  const pacientesActivos = await patientsWithActivePlanByClinic.count(ctx, {
    namespace: clinicId,
  });

  // Adherencia (PR H6b): se lee del DirectAggregate
  // `patientsByClinicAdherencia` vía sum()/count(). Tras H6c los aggregates
  // solo contienen pacientes con plan activo en la clínica, por lo que
  // sum/count representa correctamente la "salud actual" sin necesidad de
  // iterar snapshots ni filtrar por enCurso. Los valores almacenados en el
  // aggregate vienen ahora de `dailyPatientRollup` (diasCompletados /
  // diasProgramados); ver `recomputePatientForWindow`.
  const adherenciaPromedio = await loadAdherenciaPromedio(
    ctx,
    clinicId,
    ventana,
  );

  // Dolor (PR H6): se lee del DirectAggregate `patientsByClinicDolor`, que se
  // mantiene en sync desde `recomputePatientForWindow`. Sustituye la iteración
  // previa sobre snapshots.
  const dolorMedio = await loadDolorMedio(ctx, clinicId, ventana);

  // Sesiones últimos 7 días en la clínica (PR H6): se leen del aggregate
  // `sessionsByClinic`. Su `sumValue = esSintetica ? 0 : 1`, por lo que sum()
  // cuenta sólo sesiones reales — el legacy contaba TODO en el rango
  // (incluidas sintéticas). Cambio semántico aceptado.
  //
  // TZ: agregado a nivel CLÍNICA → referencia única intencional
  // (mezcla pacientes de varias TZ; desalineación máx. ±1 día, cosmética).
  const desde7 = getDateOffsetInTz(CLINIC_REF_TZ, -6);
  const hasta = getDateOffsetInTz(CLINIC_REF_TZ, 0);
  const sesionesUltimos7d = await loadSesionesUltimos7d(
    ctx,
    clinicId,
    desde7,
    hasta,
  );

  // Alertas pendientes, con tope (no `.collect()` de toda la clínica).
  const alertasPendientes = (
    await ctx.db
      .query("physioAlerts")
      .withIndex("by_clinicId_estado", (q) =>
        q.eq("clinicId", clinicId).eq("estado", "pendiente"),
      )
      .take(ALERTAS_PENDIENTES_TOPE)
  ).length;

  const existing = await ctx.db
    .query("clinicMetricsSnapshot")
    .withIndex("by_clinicId_ventana", (q) =>
      q.eq("clinicId", clinicId).eq("ventana", ventana),
    )
    .unique();

  const payload = {
    clinicId,
    ventana,
    pacientesActivos,
    adherenciaPromedio,
    dolorMedio,
    sesionesUltimos7d,
    alertasPendientes,
    actualizadoEn: Date.now(),
  };

  if (existing) {
    await ctx.db.patch(existing._id, payload);
  } else {
    await ctx.db.insert("clinicMetricsSnapshot", payload);
  }
}

/**
 * Recompute completo de todos los pacientes con plan activo. Invocado por
 * `daily-maintenance`. Genera un snapshot por (paciente, clínica, ventana).
 *
 * F8-simplify: el set de trabajo se descubre iterando los namespaces del
 * aggregate `plansByClinicActive` (clínicas con ≥1 plan activo) y, por
 * clínica, leyendo planes vía `by_clinicId_estado`. Equivalente semántico al
 * `.collect() by_estado` previo, sin el riesgo de chocar contra el límite de
 * lectura por mutation cuando la tabla `plans` crece.
 */
/** Planes activos leídos por lote en los sweeps del mantenimiento diario. */
const SNAPSHOT_PATIENT_BATCH = 25;
const SYNC_ACTIVE_BATCH = 100;

/**
 * Recompute de snapshots de todos los pares `(paciente, clínica)` con plan
 * en estado "activo". Invocado por `daily-maintenance`.
 *
 * Pagina `plans` por `by_estado` = activo en lotes de
 * `SNAPSHOT_PATIENT_BATCH` y devuelve `cursor` mientras queden páginas: cada
 * lote corre en su propia transacción (ver `compliance.internal`). Un par
 * con varios planes activos repartidos en páginas distintas se recomputa
 * más de una vez — idempotente, coste aceptable.
 */
export const recomputeAllPatients = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (
    ctx,
    args,
  ): Promise<{ procesados: number; cursor?: string }> => {
    const page = await ctx.db
      .query("plans")
      .withIndex("by_estado", (q) => q.eq("estado", "activo"))
      .paginate({
        cursor: args.cursor ?? null,
        numItems: SNAPSHOT_PATIENT_BATCH,
      });

    const pares = new Set<string>();
    for (const p of page.page) {
      if (!p.clinicId) continue;
      pares.add(`${p.pacienteId}|${p.clinicId}`);
    }
    for (const key of pares) {
      const [pid, cid] = key.split("|") as [Id<"users">, Id<"clinics">];
      for (const ventana of VENTANAS) {
        await recomputePatientForWindow(ctx, pid, cid, ventana);
      }
    }
    return {
      procesados: pares.size,
      cursor: page.isDone ? undefined : page.continueCursor,
    };
  },
});

/**
 * Sweep diario que reevalúa `patientsWithActivePlanByClinic` para todos
 * los pares `(pacienteId, clinicId)` con plan en estado "activo".
 * Necesario porque `isPlanEnCurso` depende de la fecha actual (un plan
 * con `fechaInicio` futura entra "en curso" al amanecer; uno con
 * `fechaFin` vencida sale). Las mutations de `plans` sincronizan el
 * aggregate cuando cambia `estado`/`fechas`, pero no pueden anticiparse
 * al cambio de día.
 *
 * Idempotente: el helper hace `insertIfDoesNotExist` / `deleteIfExists`.
 * Pagina `plans` por `by_estado` = activo en lotes de `SYNC_ACTIVE_BATCH`
 * (devuelve `cursor` mientras queden páginas); dentro de un lote, los pares
 * repetidos se procesan una sola vez.
 *
 * Invocado por `compliance.dailyMaintenance` después de
 * `expireOverduePlansImpl` (que ya sincronizó los planes que vencen
 * hoy) y antes de `recomputeAllClinics` (que leerá el aggregate fresco).
 */
export const syncActivePatientsAllClinics = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (
    ctx,
    args,
  ): Promise<{ procesados: number; cursor?: string }> => {
    const page = await ctx.db
      .query("plans")
      .withIndex("by_estado", (q) => q.eq("estado", "activo"))
      .paginate({ cursor: args.cursor ?? null, numItems: SYNC_ACTIVE_BATCH });

    const paresVistos = new Set<string>();
    let procesados = 0;
    for (const p of page.page) {
      if (!p.clinicId) continue;
      const key = `${p.pacienteId}|${p.clinicId}`;
      if (paresVistos.has(key)) continue;
      paresVistos.add(key);
      await _syncPatientActiveStateInClinic(ctx, p.pacienteId, p.clinicId);
      procesados += 1;
    }
    return {
      procesados,
      cursor: page.isDone ? undefined : page.continueCursor,
    };
  },
});

/**
 * Recompute de todas las clínicas con planes activos. Invocado por
 * `daily-maintenance`.
 *
 * F8-simplify — trade-off: iteramos sólo namespaces de `plansByClinicActive`,
 * es decir, clínicas con al menos un plan en estado "activo". Una clínica que
 * pierde su último plan activo NO entra al cron hasta que reaparezca un plan;
 * su `clinicMetricsSnapshot` queda con los últimos valores (pacientesActivos
 * puede mostrar el conteo de ayer). Si en el futuro la UI muestra clínicas
 * "vacías", añadir un cron de limpieza o forzar recompute en el trigger de
 * `plans` cuando el último activo cae.
 */
export const recomputeAllClinics = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ procesados: number; cursor?: string }> => {
    let procesados = 0;
    for await (const clinicId of plansByClinicActive.iterNamespaces(ctx)) {
      for (const ventana of VENTANAS) {
        await recomputeClinicForWindow(ctx, clinicId, ventana);
      }
      procesados += 1;
    }
    return { procesados };
  },
});

/** Ejecuciones por lote en `recomputeExerciseUsage` (una transacción por lote). */
export const EXERCISE_USAGE_BATCH = 2000;

/** Acumulado de un ejercicio en la clínica en curso (serializable en el cursor). */
interface UsoEjercicioAcumulado {
  completado: number;
  parcial: number;
  dolorSuma: number;
  dolorCuenta: number;
  dolorMax?: number;
  pacientes: Id<"users">[];
}

/**
 * Cursor del paso `exerciseUsage`: la clínica en curso, el cursor de sus
 * ejecuciones del mes y lo acumulado en los lotes anteriores. Una clínica que
 * cabe en un lote viaja con `acumulado` vacío.
 */
interface CursorUsoEjercicios {
  clinicId: Id<"clinics">;
  execCursor: string | null;
  acumulado: Record<string, UsoEjercicioAcumulado>;
  /** Mes en curso del recorrido; ausente en cursores anteriores a S05. */
  anioMes?: string;
  /** Meses que quedan por recorrer después de `anioMes`. */
  mesesPendientes?: string[];
}

/**
 * Días del mes (en `CLINIC_REF_TZ`) en que el recálculo diario repasa también
 * el mes anterior: a las 03:00 UTC del día 1 el último día del mes aún no ha
 * terminado en las TZ americanas, y la `fecha` de cada ejecución es la local
 * del paciente. Con el día 2 se cubren todas las TZ (hasta UTC−12).
 */
const DIAS_REPASO_MES_ANTERIOR = 2;

/** Meses que recorre una pasada del recálculo diario, en orden. */
export function mesesUsoEjercicios(hoy: string): string[] {
  const actual = anioMes(hoy);
  const dia = Number(hoy.slice(8, 10));
  return dia <= DIAS_REPASO_MES_ANTERIOR
    ? [previousAnioMes(actual), actual]
    : [actual];
}

function parseCursorUso(
  cursor: string | undefined,
): CursorUsoEjercicios | null {
  if (!cursor) return null;
  try {
    const c = JSON.parse(cursor) as CursorUsoEjercicios;
    return c && typeof c.clinicId === "string" ? c : null;
  } catch {
    // Cursor de la versión anterior (paginación de clínicas): se recomienza.
    return null;
  }
}

/** Siguiente clínica por `_id`, sin `paginate` (Convex admite uno por función). */
async function siguienteClinica(
  ctx: MutationCtx,
  despuesDe: Id<"clinics"> | null,
): Promise<Id<"clinics"> | null> {
  const clinic = despuesDe
    ? await ctx.db
        .query("clinics")
        .withIndex("by_id", (q) => q.gt("_id", despuesDe))
        .first()
    : await ctx.db.query("clinics").withIndex("by_id").first();
  return clinic?._id ?? null;
}

/**
 * Recompute de `exerciseUsageRollup` para un mes (default: mes en curso).
 * Idempotente.
 *
 * Por lotes: una clínica por invocación y, dentro de ella, las ejecuciones
 * del mes por páginas de `tamLote`. Si la clínica no cabe en un lote, lo
 * acumulado viaja en el cursor y el rollup se escribe al terminar la clínica.
 */
export const recomputeExerciseUsage = internalMutation({
  args: {
    anioMes: v.optional(v.string()),
    cursor: v.optional(v.string()),
    // Override para tests; por defecto `EXERCISE_USAGE_BATCH`.
    tamLote: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ procesados: number; cursor?: string }> => {
    // TZ: rollup a nivel clínica → mes en curso según la referencia única
    // intencional para agregados multi-paciente. Los primeros días del mes
    // se repasa antes el anterior (ver `mesesUsoEjercicios`).
    const meses = args.anioMes
      ? [args.anioMes]
      : mesesUsoEjercicios(getDateOffsetInTz(CLINIC_REF_TZ, 0));

    const estado: CursorUsoEjercicios | null =
      parseCursorUso(args.cursor) ??
      (await (async () => {
        const primera = await siguienteClinica(ctx, null);
        return primera
          ? {
              clinicId: primera,
              execCursor: null,
              acumulado: {},
              anioMes: meses[0],
              mesesPendientes: meses.slice(1),
            }
          : null;
      })());
    if (!estado) return { procesados: 0 };
    const clinicId = estado.clinicId;
    // Cursor anterior a S05 (sin `anioMes`): mes en curso, sin más meses.
    const targetAnioMes = estado.anioMes ?? meses[meses.length - 1];
    const mesesPendientes = estado.mesesPendientes ?? [];
    const desde = `${targetAnioMes}-01`;
    const hasta = `${targetAnioMes}-31`; // approx; comparación es lexicográfica YYYY-MM-DD

    const page = await ctx.db
      .query("exerciseExecutions")
      .withIndex("by_clinicId_fecha", (q) =>
        q.eq("clinicId", clinicId).gte("fecha", desde).lte("fecha", hasta),
      )
      .paginate({
        cursor: estado.execCursor,
        numItems: args.tamLote ?? EXERCISE_USAGE_BATCH,
      });

    // Agrupar por exerciseId (resolviendo desde planExerciseId).
    // Cache planExerciseId → exerciseId para evitar lookups repetidos.
    const peCache = new Map<Id<"planExercises">, Id<"exercises">>();
    const stats = new Map<
      Id<"exercises">,
      Omit<UsoEjercicioAcumulado, "pacientes"> & { pacientes: Set<Id<"users">> }
    >();
    for (const [exerciseId, acc] of Object.entries(estado.acumulado)) {
      stats.set(exerciseId as Id<"exercises">, {
        ...acc,
        pacientes: new Set(acc.pacientes),
      });
    }

    for (const ex of page.page) {
      let exerciseId = peCache.get(ex.planExerciseId);
      if (!exerciseId) {
        const pe = await ctx.db.get(ex.planExerciseId);
        if (!pe) continue;
        exerciseId = pe.exerciseId;
        peCache.set(ex.planExerciseId, exerciseId);
      }
      let s = stats.get(exerciseId);
      if (!s) {
        s = {
          completado: 0,
          parcial: 0,
          dolorSuma: 0,
          dolorCuenta: 0,
          pacientes: new Set(),
        };
        stats.set(exerciseId, s);
      }
      if (ex.completado) s.completado += 1;
      else s.parcial += 1;
      if (ex.dolorEscala !== undefined) {
        s.dolorSuma += ex.dolorEscala;
        s.dolorCuenta += 1;
        if (s.dolorMax === undefined || ex.dolorEscala > s.dolorMax) {
          s.dolorMax = ex.dolorEscala;
        }
      }
      s.pacientes.add(ex.pacienteId);
    }

    if (!page.isDone) {
      // La clínica no cabe en un lote: se arrastra lo acumulado.
      const acumulado: Record<string, UsoEjercicioAcumulado> = {};
      for (const [exerciseId, s] of stats.entries()) {
        acumulado[exerciseId] = { ...s, pacientes: [...s.pacientes] };
      }
      const siguiente: CursorUsoEjercicios = {
        clinicId,
        execCursor: page.continueCursor,
        acumulado,
        anioMes: targetAnioMes,
        mesesPendientes,
      };
      return { procesados: 0, cursor: JSON.stringify(siguiente) };
    }

    // vecesPrescrito = count de planExercises activos con ese exerciseId
    // en los planes activos de la clínica. Por simplicidad, lo dejamos en
    // 0 si no hay datos (puede mejorarse en una iteración futura).
    let procesados = 0;
    for (const [exerciseId, s] of stats.entries()) {
      const dolorMedio =
        s.dolorCuenta > 0
          ? Math.round((s.dolorSuma / s.dolorCuenta) * 100) / 100
          : undefined;

      const existing = await ctx.db
        .query("exerciseUsageRollup")
        .withIndex("by_clinicId_anioMes", (q) =>
          q.eq("clinicId", clinicId).eq("anioMes", targetAnioMes),
        )
        .filter((q) => q.eq(q.field("exerciseId"), exerciseId))
        .unique();

      const payload = {
        clinicId,
        exerciseId,
        anioMes: targetAnioMes,
        vecesPrescrito: 0,
        vecesCompletado: s.completado,
        vecesParcial: s.parcial,
        dolorMedio,
        dolorMax: s.dolorMax,
        pacientesUnicos: s.pacientes.size,
        actualizadoEn: Date.now(),
      };
      if (existing) {
        await ctx.db.patch(existing._id, payload);
      } else {
        await ctx.db.insert("exerciseUsageRollup", payload);
      }
      procesados += 1;
    }

    const proxima = await siguienteClinica(ctx, clinicId);
    if (proxima) {
      const siguiente: CursorUsoEjercicios = {
        clinicId: proxima,
        execCursor: null,
        acumulado: {},
        anioMes: targetAnioMes,
        mesesPendientes,
      };
      return { procesados, cursor: JSON.stringify(siguiente) };
    }
    // Fin de las clínicas de este mes: se empieza el siguiente, si queda.
    const [mesSiguiente, ...resto] = mesesPendientes;
    const primera = mesSiguiente ? await siguienteClinica(ctx, null) : null;
    if (!mesSiguiente || !primera) return { procesados };
    const siguiente: CursorUsoEjercicios = {
      clinicId: primera,
      execCursor: null,
      acumulado: {},
      anioMes: mesSiguiente,
      mesesPendientes: resto,
    };
    return { procesados, cursor: JSON.stringify(siguiente) };
  },
});

async function loadDolorMedio(
  ctx: QueryCtx,
  clinicId: Id<"clinics">,
  ventana: Ventana,
): Promise<number | undefined> {
  const ns: [Id<"clinics">, Ventana] = [clinicId, ventana];
  const count = await patientsByClinicDolor.count(ctx, { namespace: ns });
  const sum = await patientsByClinicDolor.sum(ctx, { namespace: ns });
  return count > 0 ? Math.round((sum / count) * 100) / 100 : undefined;
}

async function loadSesionesUltimos7d(
  ctx: QueryCtx,
  clinicId: Id<"clinics">,
  desde7: string,
  hasta: string,
): Promise<number> {
  return await sessionsByClinic.sum(ctx, {
    namespace: clinicId,
    bounds: {
      lower: { key: desde7, inclusive: true },
      upper: { key: hasta, inclusive: true },
    },
  });
}

async function loadAdherenciaPromedio(
  ctx: QueryCtx,
  clinicId: Id<"clinics">,
  ventana: Ventana,
): Promise<number> {
  const ns: [Id<"clinics">, Ventana] = [clinicId, ventana];
  const count = await patientsByClinicAdherencia.count(ctx, { namespace: ns });
  if (count === 0) return 0;
  const sum = await patientsByClinicAdherencia.sum(ctx, { namespace: ns });
  return Math.round(sum / count);
}

/**
 * Purga los `patientMetricsSnapshot` de un paciente en una clínica concreta
 * (las 3 ventanas) junto con sus entradas en los DirectAggregates
 * particionados por `(clinicId, ventana)`:
 *   - `patientsByClinicAdherencia`
 *   - `patientsByClinicRiskScore`
 *   - `patientsByClinicDolor`
 *
 * Pensado para invocarse desde la cascada de `clinicMemberships.remove`
 * cuando un paciente sale de una clínica: sin esta purga, los snapshots
 * y aggregates quedan huérfanos y desvían el `dolorMedio`/adherencia que
 * lee `recomputeClinicForWindow`.
 *
 * Usa el mismo patrón de mutación de aggregates que
 * `recomputePatientForWindow`: las métricas opcionales (`adherencia`,
 * `dolorPromedio`) solo se eliminan del aggregate si están definidas en
 * el snapshot; `riskScore` siempre está (es obligatorio en schema).
 */
async function _deletePatientSnapshotsForClinic(
  ctx: MutationCtx,
  pacienteId: Id<"users">,
  clinicId: Id<"clinics">,
): Promise<{ deletedSnapshots: number; ventanasProcesadas: Ventana[] }> {
  const ventanasProcesadas: Ventana[] = [];
  let deletedSnapshots = 0;

  for (const ventana of VENTANAS) {
    const snap = await ctx.db
      .query("patientMetricsSnapshot")
      .withIndex("by_pacienteId_ventana", (q) =>
        q.eq("pacienteId", pacienteId).eq("ventana", ventana),
      )
      .filter((q) => q.eq(q.field("clinicId"), clinicId))
      .first();
    if (!snap) continue;

    const dirNS: [Id<"clinics">, Ventana] = [clinicId, ventana];

    if (snap.adherencia != null) {
      await patientsByClinicAdherencia.deleteIfExists(ctx, {
        namespace: dirNS,
        key: snap.adherencia,
        id: pacienteId,
      });
    }

    await patientsByClinicRiskScore.deleteIfExists(ctx, {
      namespace: dirNS,
      key: snap.riskScore,
      id: pacienteId,
    });

    if (snap.dolorPromedio != null) {
      await patientsByClinicDolor.deleteIfExists(ctx, {
        namespace: dirNS,
        key: snap.dolorPromedio,
        id: pacienteId,
      });
    }

    await ctx.db.delete(snap._id);
    deletedSnapshots += 1;
    ventanasProcesadas.push(ventana);
  }

  return { deletedSnapshots, ventanasProcesadas };
}

export { _deletePatientSnapshotsForClinic };

/**
 * Variante "clínica entera" del helper anterior: purga TODOS los
 * `patientMetricsSnapshot` de una clínica junto con sus entradas en los
 * 3 DirectAggregates particionados por `(clinicId, ventana)`, como mucho
 * `max` por llamada.
 *
 * Pensado para invocarse desde `migrations/deleteClinicCascade.purgeClinicStep`
 * en lugar de borrar la tabla a pelo, para no dejar entradas huérfanas en los
 * aggregates (mismo bug que `clinicMemberships.remove` antes de la
 * cascada).
 *
 * Iteramos por el índice `by_clinicId_ventana_riskScore`, que cubre TODOS
 * los snapshots de la clínica en una sola query independientemente del
 * paciente. Por cada snapshot encontrado purgamos sus entradas en los 3
 * aggregates con el mismo criterio que `_deletePatientSnapshotsForClinic`
 * (las métricas opcionales solo se borran si están definidas).
 */
async function _deleteAllPatientSnapshotsForClinic(
  ctx: MutationCtx,
  clinicId: Id<"clinics">,
  max: number,
): Promise<{ deletedSnapshots: number }> {
  // Acotado a `max`: la purga por lotes de la clínica la llama hasta que
  // devuelve 0 (plan `prelanzamiento`, S03).
  const snaps = await ctx.db
    .query("patientMetricsSnapshot")
    .withIndex("by_clinicId_ventana_riskScore", (q) =>
      q.eq("clinicId", clinicId),
    )
    .take(max);

  for (const snap of snaps) {
    const dirNS: [Id<"clinics">, Ventana] = [clinicId, snap.ventana];

    if (snap.adherencia != null) {
      await patientsByClinicAdherencia.deleteIfExists(ctx, {
        namespace: dirNS,
        key: snap.adherencia,
        id: snap.pacienteId,
      });
    }

    await patientsByClinicRiskScore.deleteIfExists(ctx, {
      namespace: dirNS,
      key: snap.riskScore,
      id: snap.pacienteId,
    });

    if (snap.dolorPromedio != null) {
      await patientsByClinicDolor.deleteIfExists(ctx, {
        namespace: dirNS,
        key: snap.dolorPromedio,
        id: snap.pacienteId,
      });
    }

    await ctx.db.delete(snap._id);
  }

  return { deletedSnapshots: snaps.length };
}

export { _deleteAllPatientSnapshotsForClinic };

/**
 * F7-close — sincroniza el estado "tiene plan en curso" de un paciente en
 * una clínica con el aggregate `patientsWithActivePlanByClinic`, y purga
 * los aggregates por ventana (`patientsByClinic{Adherencia,RiskScore,Dolor}`)
 * cuando el paciente queda sin plan en curso.
 *
 * Comportamiento:
 *   - Si el paciente tiene al menos un plan en curso hoy (estado activo +
 *     fechas Madrid vigentes) → `insertIfDoesNotExist` en el aggregate
 *     Active y NO toca los 3 aggregates por ventana (sus entries se
 *     mantienen vivas mientras el paciente está activo).
 *   - Si NO tiene ningún plan en curso → `deleteIfExists` en el aggregate
 *     Active + purga las entries por ventana de los 3 aggregates legacy
 *     (idempotente). NO borra el documento `patientMetricsSnapshot` — el
 *     histórico sigue accesible vía `getPatientMetricsByPaciente`.
 *
 * Idempotente y seguro de llamar siempre tras cualquier patch de
 * `plans.estado` o `plans.fechaInicio/fechaFin`. Sustituye a
 * `_purgeAggregatesForInactivePatient` (que solo cubría el sentido
 * "inactivar"); el nuevo helper también cubre la inserción al reactivar
 * un paciente, eliminando la necesidad de recomputos sincrónicos del
 * snapshot de clínica desde mutations de planes.
 *
 * Se invoca desde `plans.{create,updateEstado,update,remove,version}` y
 * desde `expireOverduePlansImpl`. La cascada de `clinicMemberships.remove`
 * sigue usando `_deletePatientSnapshotsForClinic` (purga documento +
 * aggregates) porque el paciente sale de la clínica completamente.
 */
async function _syncPatientActiveStateInClinic(
  ctx: MutationCtx,
  pacienteId: Id<"users">,
  clinicId: Id<"clinics">,
): Promise<{ inserted: boolean; purgadas: number }> {
  // "En curso hoy" en la TZ del paciente: su último día de plan cuenta
  // completo aunque en Madrid ya sea mañana.
  const hoy = await getPatientToday(ctx, pacienteId);
  const tieneEnCurso = await pacienteTienePlanEnCurso(ctx, pacienteId, hoy);

  if (tieneEnCurso) {
    // No contabilizamos a los fisios/admins que actúan como sus propios
    // pacientes (`tambienEsPaciente`): aparecen en el listado opcional
    // "incluir equipo" pero no entran en métricas de pacientes activos
    // ni en la facturación derivada del aggregate.
    const membership = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId_clinicId", (q) =>
        q.eq("userId", pacienteId).eq("clinicId", clinicId),
      )
      .unique();
    if (membership?.puesto === "paciente") {
      await patientsWithActivePlanByClinic.insertIfDoesNotExist(ctx, {
        namespace: clinicId,
        key: null,
        id: pacienteId,
      });
      return { inserted: true, purgadas: 0 };
    }
    // Si el "paciente" es realmente un fisio/admin con plan autoasignado,
    // garantizamos que no quede una entry residual del aggregate.
    await patientsWithActivePlanByClinic.deleteIfExists(ctx, {
      namespace: clinicId,
      key: null,
      id: pacienteId,
    });
    return { inserted: false, purgadas: 0 };
  }

  await patientsWithActivePlanByClinic.deleteIfExists(ctx, {
    namespace: clinicId,
    key: null,
    id: pacienteId,
  });

  let purgadas = 0;
  for (const ventana of VENTANAS) {
    const snap = await ctx.db
      .query("patientMetricsSnapshot")
      .withIndex("by_pacienteId_ventana", (q) =>
        q.eq("pacienteId", pacienteId).eq("ventana", ventana),
      )
      .filter((q) => q.eq(q.field("clinicId"), clinicId))
      .first();
    if (!snap) continue;
    const dirNS: [Id<"clinics">, Ventana] = [clinicId, ventana];

    if (snap.adherencia != null) {
      await patientsByClinicAdherencia.deleteIfExists(ctx, {
        namespace: dirNS,
        key: snap.adherencia,
        id: pacienteId,
      });
      purgadas += 1;
    }
    await patientsByClinicRiskScore.deleteIfExists(ctx, {
      namespace: dirNS,
      key: snap.riskScore,
      id: pacienteId,
    });
    purgadas += 1;
    if (snap.dolorPromedio != null) {
      await patientsByClinicDolor.deleteIfExists(ctx, {
        namespace: dirNS,
        key: snap.dolorPromedio,
        id: pacienteId,
      });
      purgadas += 1;
    }
  }
  return { inserted: false, purgadas };
}

export { _syncPatientActiveStateInClinic };

/**
 * Wrapper invocable vía `npx convex run` para purgar manualmente los
 * snapshots huérfanos detectados en dev/prod. Reutiliza el mismo helper que
 * la cascada de `clinicMemberships.remove`.
 */
export const deletePatientSnapshotsForClinic = internalMutation({
  args: {
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
  },
  handler: (ctx, { pacienteId, clinicId }) =>
    _deletePatientSnapshotsForClinic(ctx, pacienteId, clinicId),
});
