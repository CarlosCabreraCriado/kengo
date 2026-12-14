# Prelanzamiento: robustez y release · Índice de sesiones

Plan en **12 sesiones, en 3 bloques**, abierto el 2026-12-14 tras una auditoría de la app y grilling con el usuario.
Objetivo: (I) hacer fiables el borrado de cuenta y los crons nocturnos, (II) corregir la pérdida de registros y los
fallos de arranque del cliente, y (III) dejar la app lista para enviar a App Store (bundle `com.kengoapp.ios`,
cuenta KENGO S.C.) y a Google Play.
**Este archivo es la ÚNICA memoria entre sesiones**. Se actualiza solo según las reglas del final.

- Detalle de cada sesión: [`sesiones/`](sesiones/).
- Para avanzar: `/planes:sesion prelanzamiento` (una sesión por invocación, en una conversación nueva).
- Referencias vivas: `docs/HANDOFF_APPLE_CUENTA_ORGANIZACION.md`, `docs/SETUP_TESTFLIGHT.md`,
  `docs/PUBLICAR_ANDROID_GOOGLE_PLAY.md`, `docs/SETUP_PUSH_NOTIFICATIONS.md`, `docs/CUENTAS_REVISION_TIENDAS.md`,
  `docs/planes/seguridad/arquitectura.md`. Planes hermanos:
  [`../seguridad/INDEX.md`](../seguridad/INDEX.md), [`../rendimiento/INDEX.md`](../rendimiento/INDEX.md).

## Contexto mínimo (fijo, no crece)

- **Estado de partida** (HEAD `538dee6b`, 2026-12-14, tras cerrar `seguridad`): versión 1.2.2
  (build/versionCode 9) en `package.json`, environments, pbxproj y `build.gradle`. Cambios sin commit en
  `apps/app/ios/App/App.xcodeproj/project.pbxproj`, `Info.plist`, cinco docs de release, y `PrivacyInfo.xcprivacy`
  sin trackear: los commitea S09 como primer paso. El borrado de cuenta es la acción Node `deleteMyAccount`
  (`convex/users/deletionActions.ts`) que llama a una única `internalMutation` `collectAndDeleteConvex`
  (`convex/migrations/deleteUserByEmailMutation.ts`) y a `purgeUser` (Better-Auth y avatar en R2). El servidor fecha
  las ejecuciones con el instante de llegada (`derivePatientFecha` en `convex/executions/mutations.ts`). Sentry está
  integrado con `SENTRY_DSN: ''` en los tres environments. `npm run test:convex` y el arnés `convex-test` existen
  (`convex/test.setup.ts`, CI en `.github/workflows/tests.yml`); los enlaces mágicos solo son de pacientes puros
  y caducan, y `convex-set-password` exige sesión (ver `seguridad/arquitectura.md`).
- **Invariantes heredados**: reglas de multiclínica de `CLAUDE.md`; reglas de autorización de
  `docs/planes/seguridad/arquitectura.md`; ningún host de la ruta crítica tras el proxy de Cloudflare;
  `npx convex ...` desde la raíz y nunca `codegen`/`dev`; textos legales solo en `libs/shared/legal`; no eliminar
  `firebase` de la raíz; nunca resolver una promesa con el proxy de un plugin de Capacitor; las apps 1.2.1/1.2.2
  instaladas deben seguir funcionando contra el backend nuevo.
- **Fuera de alcance**: precios y textos de pago visibles en nativo (D3); guardas de impersonación más allá del
  borrado de cuenta (D5); paginación, bundle, validaciones y limpieza de migraciones (plan `rendimiento`); altas en
  App Store Connect, Developer Portal, Firebase y Play Console (las hace el usuario); source maps de Sentry.

## Ejecución

- **Rama**: `master`. Una sesión = mínimo un commit, con el código y este INDEX juntos, y `git push` al terminar en
  verde.
- **Commit**: `/commit`: `<tipo>(<scope>): <descripción en español> (SXX)`. Trailers de atribución: no. Hasta que
  S09 los commitee, **el árbol tiene cambios previos sin commit** en `apps/app/ios/**` y en cinco docs de `docs/`:
  cada sesión añade al commit solo los archivos que ha tocado, nunca `git add -A`.
- **Verificación de cada sesión**: si toca `convex/`: `npx tsc -p convex/tsconfig.json --noEmit` y
  `npm run test:convex`; si toca `apps/app/`: `npx tsc --noEmit -p apps/app/tsconfig.app.json`,
  `npx nx test app --watch=false --browsers=ChromeHeadless`, `npm run check:perf` y `npx eslint <rutas tocadas>`
  (hay ~99 errores de lint preexistentes: no se usa `nx lint`). La skill `/verify` solo arranca la app para
  navegarla. Ninguna sesión se completa con errores nuevos.
- **Codegen / deploy**: lo lanza Claude con `npm run convex:deploy` desde la raíz, una vez pasa la verificación. La
  web se redespliega sola en Railway con el push.
- **Lecturas obligatorias en cada sesión**: `CLAUDE.md` raíz y, si toca `apps/app/`, `apps/app/CLAUDE.md`.
- **Qué manda en cada ámbito**: el doc de sesión, en el alcance; este INDEX, en las decisiones; `CLAUDE.md`, en
  arquitectura y reglas de código.
- **Invariantes del plan**: compatibilidad con los clientes instalados (se mantienen firmas y formas de respuesta);
  cada cambio de backend lleva test; ninguna sesión ejecuta migraciones, purgas ni escrituras sobre datos reales de
  producción; ninguna sesión compila a dispositivo ni archiva.
- **Gates**: S10 exige el Team ID y el SHA-256 de Play; S11 exige además el plist de Firebase, el APNs y el DSN
  (ver «⏳ Pendiente del usuario»). Las reparaciones de datos se escriben como `internalMutation` con modo de
  inspección y las lanza el usuario.
- **Lo lanza el usuario**: migraciones y purgas; Archive y subida en Xcode; `bundleRelease` y subida a Play; altas
  en consolas externas; QA en dispositivo.
- **QA manual**: al final del plan.
- **QA autónomo**: sí, sin escribir datos reales: tests `convex-test` en memoria y de Karma; tras un deploy, llamadas de solo lectura contra producción; cliente con la skill `/verify` y Playwright limitado a navegación y lectura (las credenciales de prueba son un fisio real de la clínica Kengo: nada de crear pacientes, planes ni sesiones).
- **Planes de sesión**: aceptar automáticamente.
- **Idioma de los docs**: español.

## Decisiones

| #   | Tema                                   | Estado         | Resolución (1 línea)                                                                                                                             |
| --- | -------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | Estructura                             | ✅ Resuelta    | Tres planes encadenados: `seguridad` → `prelanzamiento` → `rendimiento` — usuario 2026-12-14                                                     |
| D2  | Convenciones y autonomía               | ✅ Resuelta    | `master`, `/commit` sin atribución con `(SXX)`, push por sesión, deploy de Convex por Claude, QA manual al final, planes de sesión automáticos, QA autónomo sin escribir datos reales — usuario 2026-12-14 |
| D3  | Precios y textos de pago en nativo     | ✅ Resuelta    | No se tocan; el usuario argumenta 3.1.3(b) en las notas de revisión — usuario 2026-12-14                                                         |
| D4  | Planes al borrar la cuenta de un fisio | ✅ Resuelta    | Se conservan los de clínicas vivas y su `fisioId` pasa al propietario; el borrado va por lotes en segundo plano — usuario 2026-12-14             |
| D5  | Impersonación                          | ✅ Resuelta    | Solo se bloquea el borrado de cuenta durante una impersonación; el resto es riesgo aceptado — usuario 2026-12-14                                 |
| D6  | Registros enviados tarde               | ✅ Resuelta    | El cliente envía la hora real del ejercicio y el servidor la acepta si tiene menos de 48 horas — usuario 2026-12-14                              |
| D7  | Versión mínima de iOS                  | ✅ Resuelta    | `IPHONEOS_DEPLOYMENT_TARGET` 16.0, alineado con `.browserslistrc` — usuario 2026-12-14                                                           |
| D8  | Copia de seguridad en Android          | ✅ Resuelta    | `android:allowBackup="false"` — usuario 2026-12-14                                                                                               |
| D9  | Versión de salida                      | ✅ Resuelta    | 1.2.3 (build y versionCode 10), porque el código cambia respecto a la 1.2.2 (9) — usuario 2026-12-14                                             |
| D10 | Sentry en la web                       | ✅ Superada    | La sustituye D12                                                                                                                                 |
| D11 | Acceso durante un borrado en curso     | ✅ Resuelta | Mientras haya un `accountDeletions` abierto, `getAuthenticatedUser` rechaza al usuario y el email no puede volver a registrarse — usuario 2026-12-14 |
| D12 | Sentry solo en nativo                  | ✅ Resuelta    | DSN solo en `environment.native.ts`: `initSentry()` no arranca en web y activarlo allí exige código nuevo; la web queda fuera de este plan — usuario 2026-12-14 |

Estados: `✅ Resuelta` · `⬜ Abierta` · `⬜ Por defecto` (propuesta pendiente de confirmar en la sesión que la aplica)
· `✅ Superada` (indicar «La sustituye Dn»). Toda resolución termina con quién y cuándo (`— usuario 2026-10-05`,
`— análisis`, `— handoff`, `— Claude, validado por <evidencia> <fecha>`). Las filas solo se añaden; nunca se
reescribe una resuelta: se supera con otra.

## Estado de sesiones

| #   | Sesión                                                                                       | Depende de | Estado       | Notas |
| --- | -------------------------------------------------------------------------------------------- | ---------- | ------------ | ----- |
| S01 | [Borrado de cuenta: reglas correctas](sesiones/S01-borrado-reglas.md)                        | —          | ✅ Completada · 2026-12-14 | `_purgeClinic` deja de borrar `clinicOwnershipAudit` (regla de la sesión) |
| S02 | [Borrado de cuenta: usuario por lotes](sesiones/S02-borrado-usuario-lotes.md)                | S01        | ✅ Completada · 2026-12-14 | Clínicas a purgar como primera fase (si no, la reasignación de propietario las salvaba); sin cursor: cada fase reconsulta por índice lo que le queda; `collectAndDeleteConvex` retirado |
| S03 | [Borrado de cuenta: clínica por lotes](sesiones/S03-borrado-clinica-lotes.md)                | S02        | ✅ Completada · 2026-12-14 | Sin fase ni cursor de la clínica en `accountDeletions`: cada paso reconsulta lo que le queda y la clínica se borra solo al ver todo vacío; `purgeClinicForAccountDeletion` retirada |
| S04 | [Cierre nocturno por lotes](sesiones/S04-cierre-nocturno.md)                                 | —          | ✅ Completada · 2026-12-14 | Deploy de Convex denegado por el clasificador de auto mode: queda al usuario |
| S05 | [Alertas, recordatorios y sincronización](sesiones/S05-crons-resto.md)                       | —          | ✅ Completada · 2026-12-14 | Clínicas por `by_id` sin `paginate` (uno por función) y cursor JSON con lo acumulado; deploy de Convex denegado por el clasificador: queda al usuario |
| S06 | [Sesión de ejercicios sin pérdida de registros](sesiones/S06-sesion-sin-perdida.md)          | —          | ✅ Completada · 2026-12-14 | Aviso en toast + tarjeta del inicio (`sesion-completada` es código muerto); el feedback pendiente se fusiona en su `crear`; deploy de Convex denegado: el push espera al deploy |
| S07 | [Cliente: suscripciones, guards y modo](sesiones/S07-cliente-suscripciones-guards.md)        | —          | ✅ Completada · 2026-12-14 |       |
| S08 | [Cliente: arranque sin red y sesión nativa](sesiones/S08-cliente-arranque-sesion.md)         | —          | ✅ Completada · 2026-12-14 | Timeout de `cargarMiUsuario` = overlay de reintento conservando usuario y caché, no vacía la sesión |
| S09 | [Ajustes nativos de código](sesiones/S09-ajustes-nativos.md)                                 | —          | ✅ Completada · 2026-12-14 | `Package.swift` no se toca: la CLI deriva `.iOS(.v16)` del pbxproj en `cap sync`; diagnósticos de Sentry declarados sin vincular (`beforeSend` borra `event.user`) |
| S10 | [Release: enlaces universales y documentación](sesiones/S10-release-enlaces-docs.md)         | S09        | ✅ Completada · 2026-12-14 | Notas de revisión con 3.1.3(b) solo en `CUENTAS_REVISION_TIENDAS.md` §3; `APP_STORE_CONNECT_COPY.md` §9.6 remite allí; `.well-known` en commit propio para desplegar antes |
| S11 | [Release: firma, push, Sentry y build](sesiones/S11-release-build.md)                        | S01–S10    | ✅ Completada · 2026-12-14 | Versión 1.2.3 también en la raíz de `package-lock.json` |
| S12 | [Cierre del plan](sesiones/S12-cierre.md)                                                    | S01–S11    | ✅ Completada · 2026-12-14 | Logs de los crons sin noche aún tras el deploy: seguimiento 2026-12-15 |

Estados: `⬜ Pendiente` · `🔄 En curso · YYYY-MM-DD` (se marca AL EMPEZAR, por si la sesión se interrumpe) ·
`✅ Completada · YYYY-MM-DD` · `⬜ Sin fecha` (aplazada fuera de la ruta crítica).

**Ruta crítica**: (S01 → S02 → S03) ∥ S04 ∥ S05 ∥ S06 ∥ S07 ∥ S08 ∥ (S09 → S10) → S11 → S12. Prerrequisito
transversal: plan `seguridad` cerrado.

**Parada digna: fin de S03.** El borrado de cuenta, que Apple prueba en la revisión, deja de poder fallar por tamaño
y deja de destruir historia clínica de otras clínicas. Se pierde: crons paginados, robustez del cliente y la release
(que seguiría pudiendo enviarse a mano con los pasos de `docs/HANDOFF_APPLE_CUENTA_ORGANIZACION.md`).

## ⏳ Pendiente del usuario

- [x] Cerrar el plan `seguridad` y ejecutar `/planes:multiplan reabrir prelanzamiento` → S01
- [x] Team ID de la cuenta de organización KENGO S.C. (Developer Portal → Membership): `56524JNTAP` (S10) → S10
- [x] SHA-256 del certificado de firma de la app en Play Console → Integridad de la app → Firma de apps: `A1:44:BE:48:97:B8:79:F8:0C:44:E0:3C:05:B9:92:3F:A8:36:4A:A6:CC:51:93:61:FA:F8:C5:81:DD:5A:5A:75` (S10) → S10
- [x] Dar de alta la app iOS `com.kengoapp.ios` en el proyecto Firebase `kengo-7e804`, descargar su `GoogleService-Info.plist` y subir la clave APNs `.p8` del team nuevo (S11) → S11 — hecho 2026-12-14; al empezar S11, indicar la ruta del plist descargado
- [x] DSN del proyecto de Sentry: org `kengo` (región UE), proyecto `kengo-app` (capacitor), `https://c2454eac1efe2e6e6144ea16b09adb47@o4512601273925632.ingest.de.sentry.io/4512601278709840`; en el proyecto, limpieza de datos y de IPs activada (S11) → S11
- [x] DPA de Sentry aceptado (org `kengo`) y «Prevent Storing of IP Addresses» activado en la organización — 2026-12-14 (S11) → S11
- [ ] Seguimiento, antes del envío a revisión: Pegar en App Store Connect → App Review Information → Notes el texto de `docs/CUENTAS_REVISION_TIENDAS.md` §3, que ya incluye el argumento 3.1.3(b) de los importes visibles en nativo (D3); orden completo del envío en `docs/CHECKLIST_ENVIO_STORES.md`
- [ ] Seguimiento antes del 2026-12-31: Borrar 8 rollups huérfanos de borrados antiguos (`clinicId` inexistente): 4 de `weeklyPatientRollup` y 4 de `monthlyPatientRollup`; listarlos con `npx convex run migrations/inspectDeletionOrphans:inspect '{"tabla":"weeklyPatientRollup","cursor":null}'` (y `monthlyPatientRollup`, paginando) y borrarlos desde el Dashboard (S01)
- [x] QA: reglas del borrado (planes del fisio al propietario, purga de la clínica del propietario único, agregados coherentes, rechazo en impersonación) — verificado por Claude (`convex-test`, `convex/users/deletion.vitest.ts`) (S01)
- [x] QA: borrar la cuenta de un fisio de prueba no propietario y comprobar que sus pacientes conservan el plan con el propietario como fisio y que la suscripción baja una plaza; intentar borrar la cuenta desde una impersonación de soporte y ver el rechazo — probado por el usuario 2026-12-14 (S01)
- [x] Desplegar Convex con el borrado por lotes (schema `accountDeletions`, cron `resume-stalled-account-deletions`): `npm run convex:deploy` desde la raíz — el clasificador de auto mode denegó el deploy a Claude (S02)
- [x] QA: borrar una cuenta de prueba de paciente y otra de fisio desde un dispositivo, comprobar que no se puede volver a entrar ni registrar el email mientras dura y que la fila de `accountDeletions` acaba con `terminadoEn` — probado por el usuario 2026-12-14 (S02)
- [x] QA: borrado por lotes de un usuario con más documentos que el lote, reanudación por el cron tras cortar la cadena, tope de 5 reanudaciones, rechazo de `getAuthenticatedUser` y del alta durante el borrado — verificado por Claude (`convex-test`, `convex/users/deletion.vitest.ts`) (S02)
- [x] Desplegar Convex con la purga de clínica por lotes (`purgeClinicBatch`, `inspectHuerfanosClinica`): el mismo `npm run convex:deploy` de S02 la incluye — el clasificador de auto mode volvió a denegarlo (S03)
- [x] Tras el deploy, listar restos de purgas antiguas: `npx convex run migrations/inspectHuerfanosClinica:inspect '{"cursor":null}'` (paginando con `continueCursor`); si aparecen, la reparación se escribe aparte (S03)
- [ ] Seguimiento antes del 2026-12-31: Reparar restos de la clínica borrada `jx7986s7f881h99mr5qr29v3tx8jfg5q` (lanzado 2026-12-14): 3 `clinicMetricsSnapshot` (`n973j7747c8j4t01m2qmsdv6418kcsrw`, `n97cvma4x6vcvfdjbvkpgtz6z98kcd6z`, `n97abpgqqc0h5ww7jqbt9396ys8kc5kw`), borrables desde el Dashboard, y su namespace en el agregado `plansByClinicActive` sin ningún plan detrás (se vacía con `plansByClinicActive.clear` en una `internalMutation` aparte) (S03)
- [x] QA: purga por lotes de una clínica grande al borrar a su propietario único, reanudación por el cron recogiendo lo creado entre pasos, otra clínica del propietario intacta, vía de soporte `run` por lotes e inspección de huérfanos — verificado por Claude (`convex-test`, `convex/users/deletion.vitest.ts`) (S03)
- [x] QA: borrar desde un dispositivo una cuenta de prueba propietaria de una clínica de pruebas con datos (pacientes, planes, sesiones, chat) y comprobar que la clínica desaparece y los pacientes siguen pudiendo entrar a sus otras clínicas — probado por el usuario 2026-12-14 (S03)
- [x] Desplegar Convex con el cierre nocturno por lotes y los reintentos del mantenimiento: `npm run convex:deploy` desde la raíz — el clasificador de auto mode denegó el deploy a Claude (S04)
- [ ] Seguimiento 2026-12-15: tras la primera noche con el deploy, revisar en el panel de Convex los logs de `nightly-session-close` (línea final con `cerradas=`, `pospuestas=`, `lotes=`, `clinicas=`) y de `[maintenance]` (ningún `ERROR` con `intento=3/3`) (S04)
- [x] QA: cierre nocturno con más sesiones que el lote, pospuestas por TZ que no atascan al resto, un `recomputeClinic` por clínica, idempotencia al reejecutar y reintentos del orquestador — verificado por Claude (`convex-test`, `convex/sessions/nightlyClose.vitest.ts` y `convex/compliance/maintenance.vitest.ts`) (S04)
- [x] Desplegar Convex con alertas, recordatorios y uso de ejercicios por lotes y la guarda de la sync de Directus: `npm run convex:deploy` desde la raíz (el mismo deploy cubre S04) — el clasificador de auto mode denegó el deploy a Claude (S05)
- [ ] QA (seguimiento 2026-12-15; `npx convex logs --history` no trae aún ninguna noche tras el deploy — Claude, 2026-12-14): tras la primera noche con el deploy, revisar en el panel de Convex los logs de `[maintenance:alerts]` y `[maintenance:exerciseUsage]` (lotes sin `ERROR`), `[Push] Recordatorios diarios para N pacientes (M páginas)` a las 17:00 UTC y `[sync]` sin errores de «se aborta» (S05)
- [x] QA: alertas diarias por lotes iguales a una pasada y sin duplicados al reejecutar; recordatorio paginado con un push por paciente; uso de ejercicios con una clínica mayor que el lote igual a una pasada; sync con respuesta vacía o < 50 % sin archivar ni borrar y con respuesta normal archivando — verificado por Claude (`convex-test`: `convex/alerts/dailyRules.vitest.ts`, `convex/push/reminders.vitest.ts`, `convex/snapshots/exerciseUsage.vitest.ts`, `convex/sync/guard.vitest.ts`) (S05)
- [x] Desplegar Convex con `realizadoEn` y el recierre de sesiones de días terminados: `npm run convex:deploy` desde la raíz (cubre también S04-S05) y **después** `git push` del commit de S06 — al revés, la web enviaría `realizadoEn` a un servidor que lo rechaza y los registros se quedarían en cola; el clasificador de auto mode denegó el deploy a Claude; el push de cualquier sesión siguiente arrastra este commit (S06) → S07
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): sesión en modo avión en un dispositivo, cerrar la app, reabrir con red y comprobar en la ficha del paciente que la sesión aparece en su día; ver la tarjeta «Reintentar» en el inicio mientras no hay red (S06)
- [x] QA: fecha por `realizadoEn` en la TZ del paciente, rechazo fuera de 48 h / +5 min, compatibilidad sin el campo, recierre de la sesión de ayer con rollup correcto y sin duplicar al reintentar — verificado por Claude (`convex-test`, `convex/executions/lateExecution.vitest.ts`); cola persistida tras fallo o timeout, rehidratación al reabrir, orden crear → feedback → completar, feedback fusionado (también en vuelo), descarte por antigüedad y cierre sin limpiar con cola pendiente — verificado por Claude (Karma, `sesion-cola.service.spec.ts` y `sesion-state.service.spec.ts`) (S06)
- [x] QA: `watchQuery` se da de baja al destruir el contexto que la creó (o `options.injector`), al cambiar de args y al cerrar sesión; `OnboardingGuard` y `ClinicaActivaGuard` deciden tras `iniciarApp()` con el usuario aún sin cargar; el modo `fisio` guardado sobrevive al arranque con usuario null — verificado por Claude (Karma, `convex.service.spec.ts`, `onboarding.guard.spec.ts`, `clinica-activa.guard.spec.ts`, `session.service.spec.ts`); login, recarga en `/inicio/fisio` y en `/mis-pacientes`, recarga sin caché de usuario conservando el modo fisio y perfil → inicio → perfil sin errores nuevos en consola — verificado por Claude (Playwright headless, solo lectura) (S07)
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): en un dispositivo, fisio con varias clínicas tras borrar los datos de la app: al volver a entrar debe pedir clínica (`/seleccionar-clinica`) y entrar en modo fisio (S07)
- [x] QA: `cargarMiUsuario` resuelve a los 8 s sin purgar la sesión, la sonda de assets sin `AbortSignal.timeout` y la copia a Preferences tras renovar el token como mucho una vez por hora — verificado por Claude (Karma, `session.service.spec.ts`, `asset-host.service.spec.ts`, `better-auth.service.spec.ts`); con el WebSocket de Convex colgado y sin caché de usuario, la recarga muestra «No podemos conectar» a los 8,4 s conservando la cookie — verificado por Claude (Playwright headless, solo lectura) (S08)
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): arranque en frío en modo avión en iOS y Android: el splash desaparece en menos de 10 s y queda el estado sin conexión (S08)
- [ ] QA (seguimiento: 7 días después de instalar el build 1.2.3 (10)): sesión nativa viva tras más de 7 días sin volver a iniciar sesión, usando la app a diario (S08)
- [x] Antes del Archive de S11, `npm run cap:sync` desde la raíz para regenerar `ios/App/CapApp-SPM/Package.swift` con `.iOS(.v16)` (S09)
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): descargar e imprimir el PDF de un plan en iOS y Android: se abre en el navegador del sistema y desde ahí se guarda, comparte o imprime; en web, descargar e imprimir siguen igual — Claude no pudo abrirlo: el navegador de Playwright estaba ocupado por otra sesión (S09)
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): con la app cerrada, pulsar una notificación de chat y de plan nuevo: abre la pantalla correspondiente (S09)
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): tras reinstalar en Android no se restaura la sesión (allowBackup=false) y el teclado sigue sin tapar los inputs (S09)
- [x] QA: AASA (`56524JNTAP.com.kengoapp.ios` + `LTZK7CBKWL.com.kengoapp.app`) y `assetlinks.json` (huella de Play App Signing + subida) servidos en `kengoapp.com` con body JSON válido y `Content-Type: application/json`; la CDN de Apple ya sirve la AASA nueva — verificado por Claude (`curl -i`, `python3 -m json.tool`) (S10)
- [x] QA: con el build de TestFlight del team nuevo, el enlace mágico y la invitación abiertos desde el correo abren la app en iOS; en Android `adb shell pm get-app-links com.kengoapp.app` dice `verified` con el AAB de Play — probado por el usuario 2026-12-14 (S10)
- [ ] Seguimiento, antes del envío a revisión: Archive y subida a App Store Connect desde Xcode siguiendo `docs/CHECKLIST_ENVIO_STORES.md` §2 (team `56524JNTAP`, 1.2.3 (10)); si el código cambia antes, `npm run cap:sync` desde la raíz (S11)
- [ ] Seguimiento, antes del envío a revisión: `cd apps/app/android && ./gradlew bundleRelease` y subida del AAB 1.2.3 (10) a pruebas internas de Play (`docs/CHECKLIST_ENVIO_STORES.md` §3) (S11)
- [x] QA: team `56524JNTAP` en Debug y Release, plist de Firebase con `BUNDLE_ID` `com.kengoapp.ios` (`plutil -lint` OK), 1.2.3 (10) en `package.json`, environments, pbxproj y `build.gradle`; ambos `cap:sync` sin errores con `SentryCapacitor` y `.iOS(.v16)` en `Package.swift`, `errorPath` en `capacitor.config.json` y la versión y el DSN en los bundles copiados — verificado por Claude (`grep`, `plutil`, `cap sync`) (S11)
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): el Archive pasa sin avisos de firma y el build llega a «Ready to Test» en TestFlight; se instala en un iPhone (S11)
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): el AAB se instala desde el enlace de prueba interna de Play (S11)
- [ ] QA (seguimiento: al instalar el build 1.2.3 (10) de TestFlight / prueba interna): push de chat y de plan nuevo llegan en iOS (app de Firebase nueva + APNs del team nuevo) y en Android (S11)
- [x] QA: el enlace mágico y la invitación desde el correo abren la app en iOS y en Android — probado por el usuario 2026-12-14 (S11)
- [x] QA: un error de prueba en el build nativo llega al proyecto `kengo-app` de Sentry con release `kengo-app@1.2.3` y sin datos del usuario — probado por el usuario 2026-12-14 (S11)
- [x] QA: borrar una cuenta de prueba desde el perfil en el build nativo — probado por el usuario 2026-12-14 (S11)

## Reglas de actualización de este INDEX

Al cerrar una sesión se tocan ÚNICAMENTE:

- Su fila: `✅ Completada · YYYY-MM-DD`.
- Notas: vacía si se siguió el plan. Si hubo desviaciones, una línea telegráfica por cada una, con un máximo de 3.
- Las filas de «Decisiones» que la sesión resuelva o abra.
- La lista «⏳ Pendiente del usuario»: añadir lo que deja pendiente (con `→ SYY` si bloquea la siguiente y `QA:`
  si es una prueba manual; ya marcada si la sesión la verificó sola) y marcar lo ya resuelto.

Si una desviación afecta a una sesión FUTURA, se edita el doc de esa sesión en el punto mínimo.

Prohibido: código, diffs, listas de archivos, secciones nuevas, changelogs o recuentos de progreso (git ya lo
cuenta).
