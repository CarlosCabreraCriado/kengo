# Prelanzamiento: robustez y release · Arquitectura

Referencia viva del borrado de cuenta, los crons nocturnos, la cola de la sesión de ejercicios, el arranque del
cliente y el proceso de release nativa, cierre del plan [`INDEX.md`](INDEX.md) (S01-S12, 2026-12-14 → 2026-12-14).
Los símbolos citados se han comprobado contra HEAD `5d302ea9` (2026-12-14). Documentos vecinos:
[`../seguridad/arquitectura.md`](../seguridad/arquitectura.md), `docs/CHECKLIST_ENVIO_STORES.md`,
`docs/SETUP_TESTFLIGHT.md`, `docs/SETUP_PUSH_NOTIFICATIONS.md`, `docs/CUENTAS_REVISION_TIENDAS.md`.

**Idea en una línea**: todo trabajo que crece con los datos (borrar una cuenta o una clínica, cerrar sesiones,
alertas, recordatorios) avanza por lotes acotados que reconsultan por índice lo que les queda y se reprograman, con un
cron que reanuda lo estancado; el cliente nunca pierde un registro (cola persistente con hora real) ni se queda
colgado al arrancar; y la release nativa sale de la cuenta de organización con la AASA desplegada antes de firmar.

## Flujo

### Borrado de cuenta (S01-S03)

1. `users/deletionActions.ts` · `deleteMyAccount` (acción pública, firma intacta para las apps instaladas): rechaza
   la sesión impersonada (`deletionInternal.isImpersonatedSession`, D5) y llama a
   `users/deletionPhases.ts` · `startAccountDeletion`, que abre una fila en `accountDeletions` y programa la primera
   fase.
2. `runPhase` avanza por `FASES` (`clinicas` → `reasignarClinicas` → datos personales → chat → actividad como
   paciente → `planes` → `rutinas` → `asignaciones` → `membresias` → `usuario` → `externo`) tocando como mucho
   `LOTE` (200) documentos por invocación, guarda `fase` y `ultimoAvanceEn` y se reprograma. **Sin cursor**: cada
   fase reconsulta por índice lo que le queda, así que reejecutarla es idempotente.
3. La fase `clinicas` va primera: purga las clínicas cuyo único propietario es el usuario
   (`deletionInternal.purgarClinicaDelPropietario` → `migrations/deleteClinicCascade.ts` · `purgeClinicStep`, en
   lotes de `LOTE_CLINICA`). La clínica se borra solo cuando el paso ve todo vacío. Si fuera después,
   `reasignarClinicas` la traspasaría a otro admin y la purga abortaría.
4. En `externo` la fila `users` ya no existe; la acción Node `purgeUserById` borra Better-Auth y el avatar de R2 y
   `markFinished` pone `terminadoEn`.
5. El cron `resume-stalled-account-deletions` (cada hora, min 15) ejecuta `resumeStalledDeletions`: relanza los
   borrados sin avance en `ESTANCADO_MS` (30 min) hasta `MAX_REANUDACIONES` (5); después anota el error y no insiste.
6. Mientras haya un `accountDeletions` abierto (`_helpers/permissions.ts` · `borradoAbierto`),
   `getAuthenticatedUser` rechaza al usuario y el alta del mismo email se rechaza en `convex/auth.ts` (D11).

**Qué se conserva** (D4): los planes que el usuario lleva como fisio en clínicas vivas pasan al propietario
(`fisioId`); solo se borran los de clínicas sin propietario vivo. `consents` y `clinicOwnershipAudit` nunca se borran
(prueba del consentimiento, art. 7.1 RGPD, y auditoría de propiedad). Todo borrado de `sessions`, `plans` y
`exerciseExecutions` pasa por `internalMutation` de `_helpers/mutationWithTriggers` para mantener los agregados.

### Crons nocturnos (S04-S05)

| Hora UTC | Cron · función | Lote |
| -------- | -------------- | ---- |
| 02:00 | `nightly-session-close` · `sessions/internal.ts` · `closeOpenSessionsAtEndOfDay` | `NIGHTLY_CLOSE_BATCH` (50); las pospuestas por TZ no atascan al resto; un `recomputeClinic` por clínica |
| 03:00 | `daily-maintenance` · `compliance/internal.ts` · `dailyMaintenance` → `runMaintenanceStep` | cada paso con cursor; un lote fallido se reintenta `MAX_INTENTOS_POR_LOTE` (3) con espera creciente y luego pasa al siguiente paso |
| — | alertas diarias (`alerts/internal.ts`, `ALERTS_BATCH` 100), uso de ejercicios (`snapshots/internal.ts`, `EXERCISE_USAGE_BATCH` 2000) | pasos del mantenimiento; clínicas por `by_id` sin `paginate` y cursor JSON con lo acumulado |
| 17:00 | `daily-patient-reminder` · `push/crons.ts` · `sendDailyPatientReminders` (`push/queries.ts`, `REMINDER_BATCH` 200) | paginado, un push por paciente |

**Guarda de la sync de Directus** (`sync/internal.ts` · `conjuntoVivoSospechoso`): si Directus devuelve 0 ejercicios
vivos o menos del 50 % de los actuales, `archiveMissingExercises` y `removeMissingExerciseCategories` no archivan ni
borran nada.

### Sesión de ejercicios sin pérdida (S06)

- Cliente: `features/sesion/data-access/sesion-cola.service.ts` guarda en `localStorage` (`SESION_COLA_STORAGE_KEY`)
  cada operación pendiente con su hora real y la reenvía en orden crear → feedback → completar
  (`SESION_COLA_TIMEOUT_MS` 10 s por intento). El feedback pendiente se fusiona en su `crear`. Aviso en toast y
  tarjeta «Reintentar» del inicio.
- Servidor: `executions/mutations.ts` acepta `realizadoEn` opcional y fecha la ejecución en la TZ del paciente si
  cae entre ahora − `REALIZADO_EN_MAX_ATRASO_MS` (48 h) y ahora + `REALIZADO_EN_MAX_ADELANTO_MS` (5 min) (D6). Sin
  el campo se comporta como antes (apps instaladas). Si la sesión de ese día ya se cerró, se recierra con su rollup.

### Cliente: suscripciones, guards y arranque (S07-S08)

- `core/convex/convex.service.ts` · `watchQuery` se da de baja con el `DestroyRef` del contexto que la crea (o
  `options.injector`), al cambiar de args y al cerrar sesión.
- `core/guards/onboarding.guard.ts` y `core/guards/clinica-activa.guard.ts` esperan a `iniciarApp()` antes de
  decidir; el modo `fisio` guardado sobrevive a un arranque con usuario null.
- `core/auth/services/session.service.ts` · `cargarMiUsuario` corta a `CARGAR_USUARIO_TIMEOUT_MS` (8 s) mostrando
  el overlay «No podemos conectar» y **conserva** usuario, caché y cookie.

### Release nativa (S09-S11)

- iOS se publica desde la cuenta de organización KENGO S.C. (team `56524JNTAP`, bundle `com.kengoapp.ios`); Android
  sigue en `com.kengoapp.app`. Orden obligatorio: **desplegar y verificar la AASA** (`apps/app/public/.well-known/`,
  con `curl -i` mirando el body) → cambiar el team → Archive. Detalle en `docs/CHECKLIST_ENVIO_STORES.md`.
- La versión vive en `package.json` (y la raíz de `package-lock.json`), los environments (`APP_VERSION`), el pbxproj
  (`MARKETING_VERSION` / `CURRENT_PROJECT_VERSION`) y `android/app/build.gradle`. Salida actual: 1.2.3 (10) (D9).
- Sentry solo en nativo (D12): DSN únicamente en `environments/environment.native.ts`; `core/telemetry/sentry.ts`
  · `initSentry` no arranca en web y `beforeSend` (`limpiarEvento`) borra `event.user`.
- Ajustes nativos: `IPHONEOS_DEPLOYMENT_TARGET` 16.0 (D7; `cap sync` deriva `.iOS(.v16)` en `Package.swift`),
  `android:allowBackup="false"` (D8), PDF abierto en el navegador del sistema (`core/services/external-browser.service.ts`).

## Flags y variables de entorno

| Variable | Dónde | Efecto |
| -------- | ----- | ------ |
| `SENTRY_DSN` | `environment.native.ts` (vacío en web y prod web) | Activa Sentry en las apps nativas |
| `APP_VERSION` | los tres environments | Release de Sentry (`kengo-app@<versión>`) y versión visible |

No hay variables nuevas en Convex. El proyecto no tiene `.env.example`.

## Reglas y permisos

- Borrar la cuenta durante una impersonación de soporte está prohibido; el resto de la impersonación es riesgo
  aceptado (D5).
- Precios y textos de pago visibles en nativo no se tocan; se argumenta 3.1.3(b) en las notas de revisión (D3).
- Ninguna reparación de datos se ejecuta desde una sesión: se escribe como `internalMutation` con modo de inspección
  (`migrations/inspectDeletionOrphans.ts`, `migrations/inspectHuerfanosClinica.ts`) y la lanza el usuario.

## Telemetría y verificación

- Tests: `convex/users/deletion.vitest.ts`, `convex/sessions/nightlyClose.vitest.ts`,
  `convex/compliance/maintenance.vitest.ts`, `convex/alerts/dailyRules.vitest.ts`, `convex/push/reminders.vitest.ts`,
  `convex/snapshots/exerciseUsage.vitest.ts`, `convex/sync/guard.vitest.ts`, `convex/executions/lateExecution.vitest.ts`
  (`npm run test:convex`); Karma: `sesion-cola.service.spec.ts`, `sesion-state.service.spec.ts`,
  `convex.service.spec.ts`, `onboarding.guard.spec.ts`, `clinica-activa.guard.spec.ts`, `session.service.spec.ts`.
- Logs: `[deleteUser]` (reanudaciones), `nightly-session-close` (`cerradas=`, `pospuestas=`, `lotes=`, `clinicas=`),
  `[maintenance:<paso>] lote=… intento=n/3 ERROR`, `[Push] Recordatorios diarios para N pacientes (M páginas)`,
  `[sync]`. El estado de un borrado se mira en la tabla `accountDeletions` (`fase`, `reanudaciones`, `terminadoEn`).

## Trampas

- Las clínicas a purgar deben ir **antes** de reasignar la propiedad: si no, se traspasan y la purga aborta.
- No añadir cursor a las fases del borrado: el diseño depende de reconsultar por índice; un cursor rompería la
  idempotencia tras una transacción descartada.
- Desplegar Convex **antes** de pushear un cliente que envía campos nuevos (`realizadoEn`): al revés, el servidor los
  rechaza y los registros se quedan en cola.
- `express.static` ignora `.well-known` por defecto: verificar la AASA con `curl -i` mirando el body
  (`apps/app/server.js` ya lo resuelve).
- `cap sync` regenera `Package.swift`: no editarlo a mano; el target sale del pbxproj.

## Deuda conocida

- Paginación del resto de queries, bundle, validaciones y limpieza de migraciones: plan `rendimiento`.
- Source maps de Sentry y Sentry en la web: fuera de alcance (D12).

## QA manual (usuario)

Probado y correcto (usuario, 2026-12-14): borrado de un fisio no propietario con rechazo en impersonación (S01);
borrado de paciente y fisio en dispositivo con bloqueo de acceso y `terminadoEn` (S02); borrado del propietario de
una clínica de pruebas (S03); borrado desde el build nativo (S11); enlace mágico e invitación abren la app en iOS y
Android (S10, S11); error de prueba en Sentry `kengo-app` sin datos del usuario (S11).

Pendiente (sin probar aún, depende del build de las tiendas): ver «Seguimiento».

## Seguimiento y pendientes

Viven en «⏳ Pendiente del usuario» del [`INDEX.md`](INDEX.md):

- **2026-12-15**: logs de la primera noche tras el deploy (`nightly-session-close`, `[maintenance:*]`, `[Push]` a las
  17:00 UTC, `[sync]`); éxito = sin `ERROR` con `intento=3/3` ni «se aborta».
- **Al subir el build 1.2.3 (10)** (Archive a TestFlight y AAB a prueba interna): push de chat y plan con la app
  cerrada, PDF en el navegador del sistema, reinstalar Android, arranque en frío en modo avión, sesión en modo avión,
  fisio multiclínica tras borrar datos.
- **7 días después de instalar el build**: sesión nativa viva sin volver a iniciar sesión.
- Datos: 8 rollups huérfanos (S01) y restos de la clínica `jx7986s7f881h99mr5qr29v3tx8jfg5q` (S03), a borrar por el
  usuario; notas de revisión 3.1.3(b) en App Store Connect.
