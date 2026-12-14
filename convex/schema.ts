import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { diaSemana, tipoEjercicio } from "./_helpers/validators";

export default defineSchema({
  // === USUARIOS ===
  users: defineTable({
    externalId: v.string(),
    email: v.string(),
    emailVerified: v.boolean(),
    firstName: v.string(),
    lastName: v.string(),
    // R2 key: `avatars/<uuid>.<ext>` (formato heredado: `<uuid>.webp` en raíz del bucket)
    avatar: v.optional(v.string()),
    telefono: v.optional(v.string()),
    direccion: v.optional(v.string()),
    postal: v.optional(v.string()),
    numeroColegiado: v.optional(v.string()),
    dni: v.optional(v.string()),
    fechaNacimiento: v.optional(v.string()),
    sexo: v.optional(
      v.union(v.literal("M"), v.literal("F"), v.literal("otro")),
    ),
    // Texto denormalizado (lower-cased) para búsqueda full-text. Se mantiene
    // sincronizado en upsertFromAuth, updateProfile, updatePatient.
    searchableText: v.optional(v.string()),
    // Zona horaria IANA del dispositivo del usuario (ej. "Atlantic/Canary").
    // Define su "día" para sessions/executions/rollups. Sin valor → fallback
    // Europe/Madrid (apps antiguas). Sincronizada vía users.syncTimezone.
    timezone: v.optional(v.string()),
    timezoneUpdatedAt: v.optional(v.number()),
    // Guard de la reparación histórica de fechas (migrations/repairTimezoneFechas):
    // se ejecuta UNA vez por usuario, al conocer su primera TZ no-Madrid.
    tzRepairDoneAt: v.optional(v.number()),
  })
    .index("by_externalId", ["externalId"])
    .index("by_email", ["email"])
    .searchIndex("search_users", {
      searchField: "searchableText",
    }),

  // === PUSH TOKENS (FCM) ===
  // Un registro por (usuario, dispositivo). El cliente Capacitor obtiene un
  // FCM token unificado iOS/Android vía @capacitor-firebase/messaging y lo
  // upserta aquí en cada arranque y cada vez que FCM rota el token.
  // `deviceId` proviene de `Device.getId()` y es estable por instalación.
  pushTokens: defineTable({
    userId: v.id("users"),
    token: v.string(),
    platform: v.union(v.literal("ios"), v.literal("android")),
    deviceId: v.string(),
    updatedAt: v.number(),
    lastSeenAt: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_deviceId", ["userId", "deviceId"])
    .index("by_token", ["token"])
    .index("by_deviceId", ["deviceId"]),

  // === LOG DE ENVÍOS PUSH ===
  // Un registro por invocación de `push.actions.sendPushToUser` (resultado
  // agregado del envío a todos los dispositivos del usuario). Sirve para
  // diagnosticar quejas a posteriori: los logs del Convex self-hosted apenas
  // retienen minutos. Un cron diario purga registros con más de 30 días.
  pushSendLog: defineTable({
    userId: v.id("users"),
    notificationKey: v.optional(
      v.union(
        v.literal("chat"),
        v.literal("dailyReminder"),
        v.literal("newPlan"),
      ),
    ),
    resultado: v.union(
      v.literal("ok"),
      v.literal("sin_token"),
      v.literal("prefs_off"),
      v.literal("error"),
      v.literal("stale"),
      v.literal("sin_service_account"),
    ),
    /** Detalle libre: nº de tokens ok/fallidos, status FCM, etc. */
    detalle: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_createdAt", ["createdAt"])
    .index("by_userId", ["userId"]),

  // === PREFERENCIAS DE NOTIFICACIÓN ===
  // Un registro por usuario; si no existe se asumen defaults (todo true).
  // Cada clave corresponde a una `notificationKey` aceptada por
  // `push.actions.sendPushToUser` — al añadir un nuevo tipo de push hay que
  // sumar también la clave aquí y un toggle en la UI de perfil.
  notificationPreferences: defineTable({
    userId: v.id("users"),
    chat: v.boolean(),
    dailyReminder: v.boolean(),
    newPlan: v.boolean(),
    updatedAt: v.number(),
  }).index("by_userId", ["userId"]),

  // === CLÍNICAS ===
  clinics: defineTable({
    nombre: v.string(),
    /** Nombre comercial abreviado (máx. 15 caracteres) usado en piezas de UI con espacio reducido. */
    nombreComercial: v.optional(v.string()),
    telefono: v.optional(v.string()),
    email: v.optional(v.string()),
    web: v.optional(v.string()),
    direccion: v.optional(v.string()),
    postal: v.optional(v.string()),
    nif: v.optional(v.string()),
    // R2 key: `logos/<uuid>.<ext>`
    logo: v.optional(v.string()),
    colorPrimario: v.optional(v.string()),
    colorSecundario: v.optional(v.string()),
    createdBy: v.id("users"),
    // Propietario único responsable del billing de esta clínica. Solo este
    // usuario puede iniciar Checkout, abrir Customer Portal, cancelar,
    // reactivar o ver facturas. El resto de admins gestiona equipo, pacientes
    // y configuración pero NO actúa sobre la suscripción.
    //
    // Invariantes (blindadas por schema y por `assertOwnerIsAdmin` /
    // `assertNotOwnerWithoutTransfer`):
    //   - El `userId` referenciado tiene `puesto = "admin"` en esta clínica.
    //   - Toda clínica tiene exactamente un owner — no se permite estado
    //     huérfano. Si el owner sale, debe transferir antes (`transferOwnership`).
    //   - Las clínicas nuevas reciben `ownerUserId = createdBy` en `clinics.create`.
    //
    // Histórico: el campo fue introducido como opcional para permitir el
    // backfill (`migrations/backfillClinicOwner`). Tras la migración y
    // resolución manual de clínicas sin admins, se promovió a no-opcional.
    ownerUserId: v.id("users"),
  })
    .index("by_ownerUserId", ["ownerUserId"])
    // Borrado de cuenta: localizar clínicas creadas por el usuario sin escanear.
    .index("by_createdBy", ["createdBy"]),

  clinicFiles: defineTable({
    clinicId: v.id("clinics"),
    // R2 key: `clinic-files/<uuid>.<ext>`
    fileId: v.string(),
  }).index("by_clinicId", ["clinicId"]),

  clinicMemberships: defineTable({
    userId: v.id("users"),
    clinicId: v.id("clinics"),
    puesto: v.union(
      v.literal("fisio"),
      v.literal("paciente"),
      v.literal("admin"),
    ),
    // Si está en `true`, el usuario (típicamente fisio/admin) también actúa
    // como paciente de sí mismo en esta clínica: puede autoasignarse planes,
    // ver el modo paciente y aparecer en queries de paciente. Para los
    // documentos con `puesto === "paciente"` el flag es redundante y se omite.
    tambienEsPaciente: v.optional(v.boolean()),
  })
    .index("by_userId", ["userId"])
    .index("by_clinicId", ["clinicId"])
    .index("by_userId_clinicId", ["userId", "clinicId"]),

  // === EJERCICIOS (catálogo) ===
  // Catálogo gestionado desde Directus (CMS). El cron `directus-catalog-sync`
  // (04:00 UTC, ver `convex/sync/`) replica altas/cambios/bajas detectadas por
  // `date_updated` en Directus. `directusId` enlaza con `ejercicios.id_ejercicio`
  // y `archivado` permite ocultar del catálogo sin romper FKs en planes/rutinas.
  exercises: defineTable({
    nombreEjercicio: v.string(),
    descripcion: v.optional(v.string()),
    // Discriminador de métrica por serie: "repeticiones" (por defecto) o
    // "duracion" (temporizado, p. ej. plancha isométrica). Opcional durante la
    // migración; los consumidores tratan `undefined` como "repeticiones".
    tipo: v.optional(tipoEjercicio),
    seriesDefecto: v.optional(v.number()),
    repeticionesDefecto: v.optional(v.number()),
    // Duración por defecto (segundos) sugerida para ejercicios de tipo "duracion".
    duracionDefectoSeg: v.optional(v.number()),
    video: v.optional(v.string()),
    portada: v.optional(v.string()),
    directusId: v.optional(v.number()),
    archivado: v.optional(v.boolean()),
    directusUpdatedAt: v.optional(v.number()),
  })
    .searchIndex("search_nombre", { searchField: "nombreEjercicio" })
    .index("by_directusId", ["directusId"]),

  categories: defineTable({
    nombreCategoria: v.string(),
    directusId: v.optional(v.number()),
    directusUpdatedAt: v.optional(v.number()),
  }).index("by_directusId", ["directusId"]),

  exerciseCategories: defineTable({
    exerciseId: v.id("exercises"),
    categoryId: v.id("categories"),
    directusId: v.optional(v.number()),
  })
    .index("by_exerciseId", ["exerciseId"])
    .index("by_categoryId", ["categoryId"])
    .index("by_directusId", ["directusId"]),

  exerciseFavorites: defineTable({
    userId: v.id("users"),
    exerciseId: v.id("exercises"),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_exerciseId", ["userId", "exerciseId"]),

  // === PLANES DE TRATAMIENTO ===
  // `clinicId` es obligatorio tras el backfill (ver migrations/
  // backfillPlanClinicId*.ts). Todo plan creado a partir de aquí pertenece
  // estrictamente a una clínica; las queries y mutations validan acceso
  // contra esa clínica.
  plans: defineTable({
    titulo: v.string(),
    descripcion: v.optional(v.string()),
    estado: v.union(
      v.literal("borrador"),
      v.literal("activo"),
      v.literal("completado"),
      v.literal("modificado"),
      v.literal("cancelado"),
    ),
    fechaInicio: v.optional(v.string()),
    fechaFin: v.optional(v.string()),
    pacienteId: v.id("users"),
    fisioId: v.id("users"),
    clinicId: v.id("clinics"),
    planAnterior: v.optional(v.id("plans")),
    planSucesor: v.optional(v.id("plans")),
    /**
     * `fechaFin` que tenía el plan ANTES de que `plans.version` la truncase
     * al día previo al inicio de la versión nueva. Permite deshacer el
     * versionado con exactitud si la versión nueva se elimina. `null` =
     * no tenía fechaFin; ausente = versionado antes de existir este campo
     * (legacy: al restaurar se conserva la fechaFin truncada).
     */
    fechaFinPreVersion: v.optional(v.union(v.string(), v.null())),
    /**
     * Primer día (YMD, TZ del paciente) en que el plan YA NO cuenta como
     * programado, fijado al cerrarlo (cancelar, completar antes de tiempo,
     * volver a borrador). `fechaFin` conserva la fecha planificada. Ausente =
     * el plan nunca se cerró a mano. Ver `planCuentaEnFecha` en
     * `_helpers/planStatus.ts`.
     */
    fechaCierre: v.optional(v.string()),
    version: v.number(),
  })
    .index("by_fisioId", ["fisioId"])
    .index("by_pacienteId", ["pacienteId"])
    .index("by_estado", ["estado"])
    .index("by_fisioId_estado", ["fisioId", "estado"])
    .index("by_pacienteId_estado", ["pacienteId", "estado"])
    .index("by_clinicId_estado", ["clinicId", "estado"])
    .index("by_clinicId_fisioId_estado", ["clinicId", "fisioId", "estado"]),

  planExercises: defineTable({
    planId: v.id("plans"),
    exerciseId: v.id("exercises"),
    sort: v.number(),
    // Denormalizado desde el catálogo: discriminador explícito reps/duración
    // que viaja con la prescripción y sobrevive a cambios del catálogo.
    tipo: v.optional(tipoEjercicio),
    series: v.optional(v.number()),
    repeticiones: v.optional(v.number()),
    duracionSeg: v.optional(v.number()),
    descansoSeg: v.optional(v.number()),
    diasSemana: v.optional(v.array(diaSemana)),
    instruccionesPaciente: v.optional(v.string()),
    notasFisio: v.optional(v.string()),
  })
    .index("by_planId", ["planId"])
    .index("by_planId_sort", ["planId", "sort"]),

  // === SESIONES ===
  sessions: defineTable({
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
    fecha: v.string(), // YYYY-MM-DD (Europe/Madrid)
    fechaInicio: v.string(), // ISO timestamp de apertura
    fechaFin: v.optional(v.string()),
    estado: v.union(
      v.literal("en_curso"),
      v.literal("completada"),
      v.literal("completada_parcial"),
    ),
    planIds: v.optional(v.array(v.id("plans"))),
    motivoCierre: v.optional(
      v.union(v.literal("auto_completitud"), v.literal("cron_nocturno")),
    ),
    totalEsperados: v.optional(v.number()),
    // Nº de planExercises esperados con ≥1 ejecución completada (dedup por
    // identidad; ver `_helpers/sessionCounting.ts`). Nunca > totalEsperados.
    totalCompletados: v.optional(v.number()),
    // Ejecuciones completadas (dedup) de ejercicios NO programados ese día:
    // no cuentan para la completitud.
    totalExtras: v.optional(v.number()),
    duracionTotalSeg: v.optional(v.number()),
    dolorMin: v.optional(v.number()),
    dolorMax: v.optional(v.number()),
    dolorPromedio: v.optional(v.number()),
    esfuerzoPromedio: v.optional(v.number()),
    observacionesPaciente: v.optional(v.string()),
    esSintetica: v.optional(v.boolean()),
  })
    .index("by_pacienteId", ["pacienteId"])
    .index("by_pacienteId_fecha", ["pacienteId", "fecha"])
    .index("by_clinicId_fecha", ["clinicId", "fecha"])
    .index("by_pacienteId_estado", ["pacienteId", "estado"])
    // Cierre nocturno: trae solo las sesiones `en_curso` con fecha < hoy sin
    // escanear toda la tabla (`closeOpenSessionsAtEndOfDay`).
    .index("by_estado_fecha", ["estado", "fecha"]),

  // === EJECUCIONES DE EJERCICIO (rediseño — sustituye a `planRecords`) ===
  // Cada ejecución pertenece a una sesión. Sin denormalizaciones de nombre
  // (se obtienen vía `planExercises`/`exercises` cuando hace falta).
  exerciseExecutions: defineTable({
    sessionId: v.id("sessions"),
    planExerciseId: v.id("planExercises"),
    pacienteId: v.id("users"),
    planId: v.id("plans"),
    clinicId: v.id("clinics"),
    fecha: v.string(), // YYYY-MM-DD
    fechaHora: v.string(), // ISO timestamp
    completado: v.boolean(),
    repeticionesRealizadas: v.optional(v.number()),
    duracionRealSeg: v.optional(v.number()),
    dolorEscala: v.optional(v.number()),
    esfuerzoEscala: v.optional(v.number()),
    notaPaciente: v.optional(v.string()),
  })
    .index("by_sessionId", ["sessionId"])
    .index("by_pacienteId_fecha", ["pacienteId", "fecha"])
    .index("by_planExerciseId", ["planExerciseId"])
    .index("by_planId", ["planId"])
    .index("by_clinicId_fecha", ["clinicId", "fecha"])
    .index("by_planExerciseId_fecha", ["planExerciseId", "fecha"]),

  // === ROLLUPS DIARIOS POR PACIENTE (rediseño — sustituye a `dailyCompliance`) ===
  // Particionados por clínica: un doc por (pacienteId, clinicId, fecha).
  // `clinicId` obligatorio desde la sub-fase 3c (tras backfill confirmado).
  dailyPatientRollup: defineTable({
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
    fecha: v.string(), // YYYY-MM-DD
    planAggregates: v.array(
      v.object({
        planId: v.id("plans"),
        esperados: v.number(),
        completados: v.number(),
        extras: v.optional(v.number()),
        dolorMedio: v.optional(v.number()),
      }),
    ),
    totalEsperados: v.number(),
    totalCompletados: v.number(),
    totalExtras: v.optional(v.number()),
    dolorPromedio: v.optional(v.number()),
    esfuerzoPromedio: v.optional(v.number()),
    estadoDia: v.union(
      v.literal("completado"),
      v.literal("parcial"),
      v.literal("fallido"),
      v.literal("descanso"),
      v.literal("sin_plan"),
    ),
    sessionIds: v.array(v.id("sessions")),
    actualizadoEn: v.number(),
  })
    .index("by_pacienteId_fecha", ["pacienteId", "fecha"])
    .index("by_pacienteId_clinicId_fecha", ["pacienteId", "clinicId", "fecha"])
    .index("by_clinicId_fecha", ["clinicId", "fecha"]),

  // === ROLLUPS SEMANALES POR PACIENTE ===
  // Particionados por clínica. `clinicId` obligatorio desde la sub-fase 3c.
  weeklyPatientRollup: defineTable({
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
    anioSemana: v.string(), // ISO 8601: "2026-W17"
    diasCompletados: v.number(),
    diasParciales: v.number(),
    diasFallidos: v.number(),
    diasDescanso: v.number(),
    adherencia: v.number(),
    dolorMedio: v.optional(v.number()),
    dolorMax: v.optional(v.number()),
    rachaMaxima: v.number(),
    sesionesCount: v.number(),
    actualizadoEn: v.number(),
    stale: v.boolean(),
  })
    .index("by_pacienteId_anioSemana", ["pacienteId", "anioSemana"])
    .index("by_pacienteId_clinicId_anioSemana", [
      "pacienteId",
      "clinicId",
      "anioSemana",
    ])
    .index("by_stale", ["stale"])
    // Cascada de borrado de clínica.
    .index("by_clinicId", ["clinicId"]),

  // === ROLLUPS MENSUALES POR PACIENTE ===
  // Particionados por clínica. `clinicId` obligatorio desde la sub-fase 3c.
  monthlyPatientRollup: defineTable({
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
    anioMes: v.string(), // "2026-04"
    diasCompletados: v.number(),
    diasParciales: v.number(),
    diasFallidos: v.number(),
    diasDescanso: v.number(),
    adherencia: v.number(),
    dolorMedio: v.optional(v.number()),
    dolorMax: v.optional(v.number()),
    rachaMaxima: v.number(),
    sesionesCount: v.number(),
    tendenciaAdherencia: v.optional(v.number()), // delta vs mes anterior
    actualizadoEn: v.number(),
    stale: v.boolean(),
  })
    .index("by_pacienteId_anioMes", ["pacienteId", "anioMes"])
    .index("by_pacienteId_clinicId_anioMes", [
      "pacienteId",
      "clinicId",
      "anioMes",
    ])
    .index("by_stale", ["stale"])
    // Cascada de borrado de clínica.
    .index("by_clinicId", ["clinicId"]),

  // === SNAPSHOTS POR PACIENTE (para tabla de pacientes / dashboard) ===
  // Ventanas: 7d, 15d (usada por listado y detalle de pacientes) y 30d.
  patientMetricsSnapshot: defineTable({
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
    fisioId: v.id("users"),
    ventana: v.union(v.literal("7d"), v.literal("15d"), v.literal("30d")),
    // Opcional: si en la ventana no hay días con plan (todos descanso/sin_plan)
    // no hay denominador, así que el snapshot deja el campo `undefined` y los
    // agregados de clínica lo excluyen.
    adherencia: v.optional(v.number()),
    dolorPromedio: v.optional(v.number()),
    ultimaActividad: v.optional(v.string()), // YYYY-MM-DD
    inactividadDias: v.number(),
    rachaActual: v.number(),
    riskScore: v.number(), // 0-100
    actualizadoEn: v.number(),
  })
    .index("by_clinicId_ventana_riskScore", [
      "clinicId",
      "ventana",
      "riskScore",
    ])
    .index("by_fisioId_ventana_adherencia", [
      "fisioId",
      "ventana",
      "adherencia",
    ])
    .index("by_pacienteId_ventana", ["pacienteId", "ventana"]),

  // === SNAPSHOTS POR CLÍNICA (sustituye a `clinicMetrics`) ===
  clinicMetricsSnapshot: defineTable({
    clinicId: v.id("clinics"),
    ventana: v.union(v.literal("7d"), v.literal("15d"), v.literal("30d")),
    pacientesActivos: v.number(),
    adherenciaPromedio: v.number(),
    dolorMedio: v.optional(v.number()),
    sesionesUltimos7d: v.number(),
    tendenciaAdherencia: v.optional(v.number()),
    alertasPendientes: v.number(),
    actualizadoEn: v.number(),
  }).index("by_clinicId_ventana", ["clinicId", "ventana"]),

  // Marca «recálculo de clínica programado» (plan `rendimiento` S05): el
  // cierre de una sesión no recalcula `clinicMetricsSnapshot` en línea, deja
  // esta marca y programa un único `recomputeClinicPendiente`, que la borra.
  // Transitoria: vive unos segundos.
  clinicMetricsRecomputePending: defineTable({
    clinicId: v.id("clinics"),
  }).index("by_clinicId", ["clinicId"]),

  // === USO DE EJERCICIOS POR CLÍNICA (rollup mensual) ===
  exerciseUsageRollup: defineTable({
    clinicId: v.id("clinics"),
    exerciseId: v.id("exercises"),
    anioMes: v.string(), // "2026-04"
    vecesPrescrito: v.number(),
    vecesCompletado: v.number(),
    vecesParcial: v.number(),
    dolorMedio: v.optional(v.number()),
    dolorMax: v.optional(v.number()),
    pacientesUnicos: v.number(),
    actualizadoEn: v.number(),
  })
    .index("by_clinicId_anioMes", ["clinicId", "anioMes"])
    .index("by_exerciseId_anioMes", ["exerciseId", "anioMes"]),

  // === ALERTAS PARA FISIOS (sustituye/extiende a `physioNotifications`) ===
  physioAlerts: defineTable({
    tipo: v.union(
      v.literal("comentario"),
      v.literal("dolor_alto"),
      v.literal("inactividad"),
    ),
    severidad: v.union(
      v.literal("info"),
      v.literal("warn"),
      v.literal("alta"),
    ),
    estado: v.union(
      v.literal("pendiente"),
      v.literal("revisada"),
      v.literal("descartada"),
    ),
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
    generadoPor: v.union(
      v.literal("manual"),
      v.literal("evento_sesion"),
      v.literal("regla_diaria"),
    ),
    sessionId: v.optional(v.id("sessions")),
    exerciseExecutionId: v.optional(v.id("exerciseExecutions")),
    texto: v.optional(v.string()),
    dolorEscala: v.optional(v.number()),
    inactividadDias: v.optional(v.number()),
    adherenciaPct: v.optional(v.number()),
    pacienteNombre: v.string(),
    fechaGeneracion: v.string(), // ISO
    fechaRevision: v.optional(v.string()),
    revisadaPor: v.optional(v.id("users")),
  })
    .index("by_clinicId_estado", ["clinicId", "estado"])
    .index("by_clinicId_estado_severidad", ["clinicId", "estado", "severidad"])
    .index("by_pacienteId_estado", ["pacienteId", "estado"])
    // Borrado de cuenta: limpiar `revisadaPor` sin escanear la tabla.
    .index("by_revisadaPor", ["revisadaPor"])
    // Idempotencia de alertas por evento (`alerts/internal.ts`) sin recorrer
    // el historial del paciente.
    .index("by_exerciseExecutionId", ["exerciseExecutionId"])
    .index("by_sessionId_tipo", ["sessionId", "tipo"]),

  // === RUTINAS ===
  // Reglas:
  //   - `visibilidad === "privado"` → `clinicId` debe ser `undefined`
  //     (rutina personal del autor).
  //   - `visibilidad === "clinica"` → `clinicId` es obligatorio, pero
  //     se declara opcional mientras dura el backfill (ver
  //     `convex/migrations/backfillRoutineClinicId.ts`). Las mutations son
  //     las que aplican la regla a partir del deploy de la migración.
  routines: defineTable({
    nombre: v.string(),
    descripcion: v.optional(v.string()),
    autorId: v.id("users"),
    visibilidad: v.union(v.literal("privado"), v.literal("clinica")),
    clinicId: v.optional(v.id("clinics")),
  })
    .index("by_autorId", ["autorId"])
    .index("by_visibilidad", ["visibilidad"])
    .index("by_clinicId", ["clinicId"])
    .searchIndex("search_nombre", { searchField: "nombre" }),

  routineExercises: defineTable({
    routineId: v.id("routines"),
    exerciseId: v.id("exercises"),
    sort: v.number(),
    // Denormalizado desde el catálogo (ver planExercises.tipo).
    tipo: v.optional(tipoEjercicio),
    series: v.optional(v.number()),
    repeticiones: v.optional(v.number()),
    duracionSeg: v.optional(v.number()),
    descansoSeg: v.optional(v.number()),
    diasSemana: v.optional(v.array(diaSemana)),
    instruccionesPaciente: v.optional(v.string()),
    notasFisio: v.optional(v.string()),
  })
    .index("by_routineId", ["routineId"])
    .index("by_routineId_sort", ["routineId", "sort"]),

  // === CÓDIGOS DE ACCESO ===
  accessCodes: defineTable({
    clinicId: v.id("clinics"),
    codigo: v.string(),
    tipo: v.union(v.literal("fisioterapeuta"), v.literal("paciente")),
    activo: v.boolean(),
    usosMaximos: v.optional(v.number()),
    usosActuales: v.number(),
    fechaExpiracion: v.optional(v.string()),
    email: v.optional(v.string()),
    creadoPor: v.id("users"),
  })
    .index("by_clinicId", ["clinicId"])
    .index("by_codigo", ["codigo"])
    // Borrado de cuenta.
    .index("by_creadoPor", ["creadoPor"]),

  // === ASIGNACIONES FISIO-PACIENTE ===
  assignments: defineTable({
    pacienteId: v.id("users"),
    fisioId: v.id("users"),
    clinicId: v.id("clinics"),
  })
    .index("by_clinicId", ["clinicId"])
    .index("by_pacienteId_clinicId", ["pacienteId", "clinicId"])
    .index("by_fisioId_clinicId", ["fisioId", "clinicId"]),

  // === TOKENS DE ACCESO (QR login) ===
  accessTokens: defineTable({
    userId: v.id("users"),
    token: v.string(),
    usosActuales: v.number(),
    usosMaximos: v.optional(v.number()),
    fechaExpiracion: v.optional(v.string()),
    ultimoUso: v.optional(v.string()),
    activo: v.boolean(),
    creadoPor: v.id("users"),
  })
    .index("by_token", ["token"])
    .index("by_userId", ["userId"])
    // Borrado de cuenta.
    .index("by_creadoPor", ["creadoPor"]),

  // === PERMISOS DE REVINCULACIÓN (D12, plan `seguridad` S04) ===
  // El trigger `auth.ts:onCreate` solo revincula una fila `pending-<email>` a
  // un usuario de Better-Auth recién creado si existe un permiso para ese
  // email. Lo escriben únicamente los flujos propios de activación
  // (`consume-access-token` y `convex-reset-password`); se consume al usarse.
  relinkGrants: defineTable({
    email: v.string(),
    creadoEn: v.number(),
  }).index("by_email", ["email"]),

  // === BORRADOS DE CUENTA EN CURSO (plan `prelanzamiento`, S02) ===
  // El borrado de un usuario avanza por fases acotadas en segundo plano
  // (`users/deletionPhases.ts`). Mientras `terminadoEn` esté vacío la cuenta no
  // puede usarse ni volver a registrarse (D11). Cada fase reconsulta por índice
  // lo que le queda, así que no necesita cursor: reanudar es volver a lanzarla.
  // `email`, `externalId` y `avatarKey` se copian al empezar porque la acción
  // final (Better-Auth y R2) corre cuando la fila `users` ya no existe.
  accountDeletions: defineTable({
    userId: v.id("users"),
    email: v.string(),
    externalId: v.string(),
    avatarKey: v.optional(v.string()),
    fase: v.string(),
    /** Clínicas del propietario único que se purgan, una por paso. */
    clinicasAPurgar: v.array(v.id("clinics")),
    iniciadoEn: v.number(),
    ultimoAvanceEn: v.number(),
    /** Reanudaciones hechas por el cron; a partir de 5 no se insiste. */
    reanudaciones: v.number(),
    terminadoEn: v.optional(v.number()),
    error: v.optional(v.string()),
  })
    .index("by_userId", ["userId"])
    .index("by_email", ["email"])
    .index("by_terminadoEn", ["terminadoEn"]),

  // === CÓDIGOS RECUPERACIÓN / VERIFICACIÓN ===
  recoveryCodes: defineTable({
    email: v.string(),
    codigo: v.string(),
    expiration: v.string(),
    usado: v.boolean(),
    intentos_fallidos: v.number(),
  })
    .index("by_email_codigo", ["email", "codigo"])
    .index("by_email", ["email"]),

  verificationCodes: defineTable({
    userId: v.id("users"),
    codigo: v.string(),
    expiration: v.string(),
    usado: v.boolean(),
    intentos_fallidos: v.number(),
  }).index("by_userId", ["userId"]),

  // === CONSENTIMIENTOS (RGPD) ===
  // Prueba del consentimiento prestado por el usuario. Sin este registro, la
  // casilla del formulario es cosmética: el art. 7.1 RGPD exige poder
  // *demostrar* que el interesado consintió, y el 9.2.a) exige que para datos
  // de salud ese consentimiento sea explícito.
  //
  // `version` guarda la versión del texto aceptado (`LEGAL_DOCS[...].version`
  // en `@kengo/legal`). Al publicar una revisión sustancial se sube la versión
  // y se puede exigir un nuevo consentimiento comparando contra este registro.
  consents: defineTable({
    userId: v.id("users"),
    tipo: v.union(
      // Términos y condiciones + política de privacidad.
      v.literal("terminos_privacidad"),
      // Tratamiento de datos de salud (categoría especial, art. 9 RGPD).
      v.literal("datos_salud"),
    ),
    version: v.string(),
    aceptadoEn: v.number(),
    /** Dónde se prestó: registro, invitación, re-consentimiento en la app. */
    origen: v.string(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_tipo", ["userId", "tipo"]),

  // === MENSAJERÍA (chat 1-1 fisio↔paciente dentro de una clínica) ===
  // Cuando uno de los dos participantes pierde la membresía de la clínica,
  // las cascadas en `clinicMemberships.remove`/`expelPatient`/`expelMember`
  // borran (hard-delete) la conversación y sus mensajes; si vuelve a unirse,
  // se empieza una conversación nueva.
  // `archivedAt` queda como campo deprecado por compatibilidad con documentos
  // pre-migración `migrations/dedupeUsersFromPendingMerge:cleanupArchived…`;
  // el código actual ni lo lee ni lo escribe. Se eliminará del schema en un
  // commit posterior cuando no queden documentos con valor.
  conversations: defineTable({
    pacienteId: v.id("users"),
    fisioId: v.id("users"),
    clinicId: v.id("clinics"),
    lastMessageText: v.optional(v.string()),
    lastMessageAt: v.optional(v.number()),
    lastMessageSenderId: v.optional(v.id("users")),
    pacienteUnreadCount: v.number(),
    fisioUnreadCount: v.number(),
    archivedAt: v.optional(v.number()),
  })
    .index("by_pacienteId_lastMessageAt", ["pacienteId", "lastMessageAt"])
    .index("by_fisioId_lastMessageAt", ["fisioId", "lastMessageAt"])
    .index("by_paciente_fisio_clinic", [
      "pacienteId",
      "fisioId",
      "clinicId",
    ])
    // Cascada de borrado de clínica.
    .index("by_clinicId", ["clinicId"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    senderId: v.id("users"),
    text: v.string(),
    readAt: v.optional(v.number()),
  })
    .index("by_conversationId", ["conversationId"])
    // `markAsRead` lee solo los no leídos (`readAt` ausente) del hilo.
    .index("by_conversationId_readAt", ["conversationId", "readAt"]),

  // === BILLING / SUSCRIPCIONES STRIPE ===
  // Cache local del estado de suscripción de cada clínica. El componente
  // @convex-dev/stripe persiste customer/subscription/invoices en sus propias
  // tablas; aquí guardamos campos custom (gracia local, banderas) y un espejo
  // del estado para queries rápidas y gating sin race conditions.
  clinicBilling: defineTable({
    clinicId: v.id("clinics"),
    estadoLocal: v.union(
      v.literal("trialing"),
      v.literal("active"),
      v.literal("past_due"),
      v.literal("canceled"),
      v.literal("incomplete"),
      v.literal("unpaid"),
      v.literal("none"),
      // Clínica enterprise (>9 fisios) pendiente de acuerdo con ventas: opera
      // con normalidad (no bloqueada) mientras se cierra el contrato. Ver B-9.
      v.literal("enterprise_pending"),
    ),
    stripeCustomerId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    trialEnd: v.optional(v.number()),
    currentPeriodEnd: v.optional(v.number()),
    cancelAtPeriodEnd: v.optional(v.boolean()),
    graceUntil: v.optional(v.number()),
    cantidadFisios: v.optional(v.number()),
    // Variante de pricing: "base" (con cap de pacientes) o "ilimitada".
    // Ausente = "base" (clínicas anteriores a la introducción del campo).
    variante: v.optional(v.union(v.literal("base"), v.literal("ilimitada"))),
    // Techo de asientos facturables pactado en un contrato a medida, leído de
    // la `quantity` de Stripe. Presente ⟺ la suscripción usa un price que no
    // es de autoservicio; ausente = rige `LIMITE_FISIOS_AUTOSERVICIO`.
    // En estas clínicas Stripe es la fuente de verdad de la quantity: Convex
    // la lee del webhook y nunca la reescribe.
    limiteFisios: v.optional(v.number()),
    requiereContactoVentas: v.optional(v.boolean()),
    // Timestamp del último evento Stripe aplicado (en ms). Sirve para descartar
    // eventos que llegan fuera de orden — si recibimos uno con `event.created`
    // anterior a éste, lo ignoramos.
    lastStripeEventMs: v.optional(v.number()),
    // Rango (`rangoEvento`) del último evento aplicado: desempata eventos con
    // el mismo `event.created` (resolución de 1 s).
    lastStripeEventRank: v.optional(v.number()),
    // Timestamp del envío del email de bienvenida tras el primer checkout.
    // Garantiza idempotencia: si la clínica reactiva tras un cancel, no se
    // reenvía la bienvenida.
    welcomeEmailSentAt: v.optional(v.number()),
    // Método de pago que cobra la suscripción, espejo de Stripe: el de la
    // subscription (`default_payment_method`) manda sobre el del customer
    // (`invoice_settings.default_payment_method`). Se guardan los dos en crudo
    // porque llegan en eventos distintos; el activo se deriva con
    // `defaultPaymentMethodDe` (`billing/_helpers.ts`).
    stripeSubscriptionDefaultPaymentMethodId: v.optional(v.string()),
    stripeCustomerDefaultPaymentMethodId: v.optional(v.string()),
    // Sellado cuando el titular retira la tarjeta que cobraba y la suscripción
    // sigue viva: la clínica opera hasta la siguiente renovación, pero el
    // owner tiene que añadir otro método de pago. Se limpia al adjuntarse un
    // PM nuevo o al fijarse un default vivo. Ver `clinicPaymentMethods`.
    metodoPagoPendienteDesde: v.optional(v.number()),
    metodoPagoRetiradoPorUserId: v.optional(v.id("users")),
    // Régimen fiscal aplicado en Stripe, espejo de lo que decide
    // `resolveRegimenFiscal` (`billing/_taxHelpers.ts`) sobre la dirección de
    // facturación del customer: `igic` (cliente en Canarias, Tax Rate IGIC),
    // `inversion` (resto: `tax_exempt: reverse`) o `desconocido` (Checkout
    // aún no recogió la dirección). Solo informativo para la UI; la fuente de
    // verdad sigue siendo el customer de Stripe.
    regimenFiscal: v.optional(
      v.union(
        v.literal("igic"),
        v.literal("inversion"),
        v.literal("desconocido"),
      ),
    ),
    paisFiscal: v.optional(v.string()),
    codigoPostalFiscal: v.optional(v.string()),
    regimenFiscalActualizadoEn: v.optional(v.number()),
    actualizadoEn: v.number(),
  })
    .index("by_clinicId", ["clinicId"])
    .index("by_stripeCustomerId", ["stripeCustomerId"]),

  // Titularidad de los métodos de pago de una clínica. El customer de Stripe
  // es de la clínica, pero cada tarjeta la aporta una persona (el owner del
  // momento, único que puede abrir Checkout/Portal). Registrarlo permite que
  // esa persona la retire desde su cuenta aunque ya no sea owner ni miembro,
  // y saber a quién avisar cuando la tarjeta activa desaparece. Espejo de
  // Stripe: lo escriben el webhook `payment_method.*`, la acción de retirada
  // y la reconciliación diaria; una fila detached nunca se borra.
  clinicPaymentMethods: defineTable({
    clinicId: v.id("clinics"),
    stripeCustomerId: v.string(),
    stripePaymentMethodId: v.string(),
    aportadaPorUserId: v.id("users"),
    /** Tipo de Stripe (`card`, `sepa_debit`, …). */
    tipo: v.string(),
    marca: v.optional(v.string()),
    ultimos4: v.optional(v.string()),
    caducaMes: v.optional(v.number()),
    caducaAnio: v.optional(v.number()),
    attachedAt: v.number(),
    detachedAt: v.optional(v.number()),
    detachedByUserId: v.optional(v.id("users")),
    /** `titular` desde Mi cuenta; `transfer` al ceder la propiedad; `stripe` desde Portal/Dashboard o reconciliación. */
    detachedVia: v.optional(
      v.union(v.literal("titular"), v.literal("transfer"), v.literal("stripe")),
    ),
    origen: v.union(
      v.literal("webhook"),
      v.literal("backfill"),
      v.literal("reconcile"),
    ),
    /** Idempotencia del email al owner cuando se retira la tarjeta activa. */
    avisoRetiradaEnviadoAt: v.optional(v.number()),
  })
    .index("by_clinicId", ["clinicId"])
    .index("by_aportadaPorUserId", ["aportadaPorUserId"])
    .index("by_stripePaymentMethodId", ["stripePaymentMethodId"]),

  // Bitácora de transferencias de propiedad de clínica. Cada fila registra
  // un cambio de `clinics.ownerUserId`, ya sea por el flujo normal
  // (`transferOwnership`) o por intervención de soporte
  // (`forceTransferOwnership`). Sirve como trazabilidad legal y para
  // investigar disputas entre socios de una clínica.
  clinicOwnershipAudit: defineTable({
    clinicId: v.id("clinics"),
    fromUserId: v.optional(v.id("users")),
    toUserId: v.id("users"),
    /** `"self"` cuando lo hace el owner; `"support"` cuando lo fuerza Kengo. */
    via: v.union(v.literal("self"), v.literal("support")),
    /** Motivo libre (obligatorio en `support`). */
    reason: v.optional(v.string()),
    /** Email del operador de soporte que ejecutó la acción (solo `support`). */
    executedByAdminEmail: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_clinicId", ["clinicId"])
    .index("by_toUserId", ["toUserId"]),

  // Auditoría de migraciones de reparación de datos: una fila por documento
  // reparado y migración, con el estado antes/después serializado. Permite
  // revisar qué cambió una reparación masiva (p.ej.
  // `repairSessionsIntegrity`) y revertir manualmente casos puntuales.
  dataRepairAudit: defineTable({
    migracion: v.string(),
    /** Entidad reparada: sesión (reparaciones de sesiones/TZ)... */
    sessionId: v.optional(v.id("sessions")),
    /** ...o plan (reparación de cadenas de versiones, `planChainRepair`). */
    planId: v.optional(v.id("plans")),
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
    fecha: v.string(),
    /** JSON.stringify del subconjunto de campos previos a la reparación. */
    antes: v.string(),
    /** JSON.stringify del subconjunto de campos tras la reparación. */
    despues: v.string(),
    createdAt: v.number(),
  })
    .index("by_migracion_sessionId", ["migracion", "sessionId"])
    .index("by_migracion_planId", ["migracion", "planId"]),

  // Bitácora de eventos Stripe procesados. Garantiza idempotencia del
  // `onEvent` handler en `convex/http.ts`: aunque Stripe reentregue un
  // webhook (por timeout/retry), nuestro código de efectos colaterales
  // (emails, mutaciones a clinicBilling) solo se ejecuta una vez por
  // `event.id`.
  stripeWebhookEvents: defineTable({
    eventId: v.string(),
    eventType: v.string(),
    // `event.created` de Stripe en milisegundos.
    createdMs: v.number(),
    clinicId: v.optional(v.id("clinics")),
    // Sellado en `markWebhookEventProcessed` tras procesar con éxito. Un
    // registro sin `processedAt` significa que el evento fue reclamado pero su
    // procesamiento quedó a medias (patrón de dos fases, ver billing/internal).
    processedAt: v.optional(v.number()),
    // Momento del último reclamo sin sellar. Mientras es reciente, otra
    // entrega concurrente del mismo evento no lo procesa (responde error y
    // Stripe reintenta más tarde).
    claimedAt: v.optional(v.number()),
  })
    .index("by_eventId", ["eventId"])
    .index("by_clinicId_createdMs", ["clinicId", "createdMs"]),

  // Rate limit del formulario público de contacto (`/api/contact/send`).
  // Una fila por bucket (IP): ventana deslizante simple para frenar spam vía
  // Resend. Ver `convex/contact/internal.ts`.
  contactRateLimit: defineTable({
    bucket: v.string(),
    count: v.number(),
    windowStartMs: v.number(),
  }).index("by_bucket", ["bucket"]),

  // Leads comerciales del formulario «Te llamamos» de la landing
  // (`/api/leads/send`). Se guardan aunque falle el aviso por email, y
  // `privacidadVersion` deja constancia de qué política aceptó (art. 7.1
  // RGPD). Valores admitidos en `convex/contact/_leadHelpers.ts`.
  leads: defineTable({
    nombre: v.string(),
    clinica: v.string(),
    numFisios: v.union(
      v.literal("1"),
      v.literal("2-4"),
      v.literal("5-9"),
      v.literal("10+"),
    ),
    ciudad: v.string(),
    telefono: v.string(),
    email: v.string(),
    preferenciaContacto: v.union(
      v.literal("telefono"),
      v.literal("whatsapp"),
      v.literal("email"),
    ),
    privacidadVersion: v.string(),
    origen: v.literal("demo-form"),
    estado: v.union(
      v.literal("nuevo"),
      v.literal("contactado"),
      v.literal("descartado"),
    ),
    createdAt: v.number(),
  }).index("by_createdAt", ["createdAt"]),

  // === ESTADO DE SINCRONIZACIÓN DIRECTUS ===
  // Una fila por colección Directus sincronizada. `lastSyncedAt` es la cota
  // superior (max date_updated visto) usada como filtro `_gt` en el siguiente
  // pull. Se actualiza solo si la run termina ok.
  directusSyncState: defineTable({
    collection: v.union(
      v.literal("ejercicios"),
      v.literal("categorias"),
      v.literal("ejercicios_categorias"),
    ),
    lastSyncedAt: v.number(),
    lastRunAt: v.number(),
    lastRunStatus: v.union(v.literal("ok"), v.literal("error")),
    lastError: v.optional(v.string()),
    itemsCreated: v.number(),
    itemsUpdated: v.number(),
    itemsArchived: v.number(),
  }).index("by_collection", ["collection"]),

  // === AUDITORÍA DE IMPERSONACIÓN ===
  // Bitácora de cada inicio/fin de impersonación por parte de un técnico de
  // soporte (plugin admin de Better-Auth). Es defensa en profundidad +
  // trazabilidad consultable: la sesión de Better-Auth ya lleva `impersonatedBy`
  // de forma nativa, pero aquí guardamos un registro inmutable y consultable de
  // quién impersonó a quién y cuándo. Paralelo a `clinicOwnershipAudit`.
  impersonationAudit: defineTable({
    /** Técnico que inició/terminó la impersonación (externalId de Better-Auth). */
    technicianExternalId: v.string(),
    /** Email del técnico, para lectura humana sin join. */
    technicianEmail: v.optional(v.string()),
    /** Usuario suplantado (externalId de Better-Auth). */
    targetExternalId: v.string(),
    /** Email del usuario suplantado. */
    targetEmail: v.optional(v.string()),
    action: v.union(v.literal("start"), v.literal("stop")),
    /** Motivo libre (p. ej. ticket de soporte). */
    reason: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_technician", ["technicianExternalId"])
    .index("by_target", ["targetExternalId"]),
});
