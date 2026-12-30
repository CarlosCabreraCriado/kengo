# Rendimiento y endurecimiento · Índice de sesiones

Plan en **10 sesiones**, abierto el 2026-12-14 tras la misma auditoría que originó
[`../prelanzamiento/INDEX.md`](../prelanzamiento/INDEX.md) y grilling con el usuario. Objetivo: resolver los
hallazgos de severidad MEDIA y BAJA: consultas reactivas que leen tablas enteras, listados sin paginar, validaciones
ausentes, JavaScript inicial del cliente y código de migración ya aplicado. **Aparcado hasta que cierre
`prelanzamiento`** (que a su vez espera a [`../seguridad/INDEX.md`](../seguridad/INDEX.md)).
**Este archivo es la ÚNICA memoria entre sesiones**. Se actualiza solo según las reglas del final.

- Detalle de cada sesión: [`sesiones/`](sesiones/).
- Para avanzar: `/planes:sesion rendimiento` (una sesión por invocación, en una conversación nueva), tras
  `/planes:multiplan reabrir rendimiento`.
- Referencias vivas: `docs/CONVEX_RAILWAY_MEMORIA.md`, `docs/planes/seguridad/arquitectura.md` y
  `docs/planes/prelanzamiento/arquitectura.md` (cuando existan).

## Contexto mínimo (fijo, no crece)

- **Estado de partida** (HEAD `5d302ea9`, 2026-12-14, tras cerrar `prelanzamiento`):
  `conversations.queries.listMessages` y `exercises.queries.listExercises` hacen `.collect()` completo y reactivo;
  el dashboard del fisio hace consultas secuenciales por paciente; el JS inicial del cliente ronda los 964 KB sin
  comprimir por la importación del barrel `shared/ui-v2` en `app.component.ts`; `convex/migrations/` tiene 49
  archivos, la mayoría ya aplicados. Se da por hecho que existen `npm run test:convex`, el arnés de tests y el CI
  (`seguridad` S01), las reglas de aislamiento (`seguridad` S06) y el cierre nocturno por lotes
  (`prelanzamiento` S04). `prelanzamiento` añadió el borrado por lotes (`accountDeletions`) y crons
  paginados con el mismo patrón: ver `docs/planes/prelanzamiento/arquitectura.md`.
- **Invariantes heredados**: los de `seguridad` y `prelanzamiento` (multiclínica, compatibilidad con apps instaladas, `convex`
  desde la raíz, no eliminar `firebase` de la raíz, sin hosts críticos tras Cloudflare) y las reglas de
  autorización que esos planes dejan documentadas en sus `arquitectura.md`.
- **Fuera de alcance**: precios y textos de pago en nativo; cambio de email verificado; guardas de impersonación;
  modo offline; source maps de Sentry; reescritura de la caché de rutas.

## Ejecución

- **Rama**: `master`. Una sesión = mínimo un commit, con el código y este INDEX juntos, y `git push` al terminar en
  verde.
- **Commit**: `/commit`: `<tipo>(<scope>): <descripción en español> (SXX)`. Trailers de atribución: no.
- **Verificación de cada sesión**: si toca `convex/`: `npx tsc -p convex/tsconfig.json --noEmit` y
  `npm run test:convex`; si toca `apps/app/`: `npx tsc --noEmit -p apps/app/tsconfig.app.json`,
  `npx nx test app --watch=false --browsers=ChromeHeadless`, `npm run check:perf` y `npx eslint <rutas tocadas>`
  (hay ~99 errores de lint preexistentes: no se usa `nx lint`). La skill `/verify` solo arranca la app para
  navegarla. Ninguna sesión se completa con errores nuevos.
- **Codegen / deploy**: lo lanza Claude con `npm run convex:deploy` desde la raíz tras verificar. **Nunca**
  `npx convex codegen` ni `npx convex dev`. La web se redespliega sola con el push.
- **Lecturas obligatorias en cada sesión**: `CLAUDE.md` raíz y, si toca `apps/app/`, `apps/app/CLAUDE.md`.
- **Qué manda en cada ámbito**: el doc de sesión, en el alcance; este INDEX, en las decisiones; `CLAUDE.md`, en
  arquitectura y reglas de código.
- **Invariantes del plan**: compatibilidad con los clientes nativos ya publicados — una query que cambia de forma
  (p. ej. pasa a paginada) se añade con nombre nuevo y la antigua se mantiene, acotada, hasta que la versión
  publicada deje de usarla; todo índice nuevo se añade sin borrar los existentes; cada optimización conserva el
  resultado funcional (test antes y después).
- **Gates**: S09 no borra ni promueve nada sin que el usuario confirme, con las consultas de inspección, que los
  backfills están completos. Ninguna sesión ejecuta migraciones sobre producción.
- **Lo lanza el usuario**: migraciones y backfills; QA en dispositivo.
- **QA manual**: al final del plan.
- **QA autónomo**: sí, sin escribir datos reales: tests `convex-test` en memoria y la app en local con la skill `/verify` y Playwright limitado a navegación y lectura.
- **Planes de sesión**: aceptar automáticamente.
- **Idioma de los docs**: español.

## Decisiones

| #   | Tema                         | Estado         | Resolución (1 línea)                                                                                              |
| --- | ---------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------- |
| D1  | Alcance                      | ✅ Resuelta    | Hallazgos MEDIA y BAJA de la auditoría del 2026-12-14 — usuario 2026-12-14                                        |
| D2  | Orden respecto a la release  | ✅ Resuelta    | Tercero de tres planes encadenados: `seguridad` → `prelanzamiento` → `rendimiento` — usuario 2026-12-14           |
| D3  | Convenciones y autonomía     | ✅ Resuelta    | Las mismas de los otros dos planes: `master`, `/commit` con `(SXX)`, push por sesión, deploy de Convex por Claude, QA manual al final, planes de sesión automáticos, QA autónomo sin escribir datos reales — usuario 2026-12-14 |
| D4  | Tamaño de página del chat    | ✅ Resuelta    | 50 mensajes por página — usuario 2026-12-14                                                                       |
| D5  | Catálogo de ejercicios       | ✅ Superada    | La sustituye D9. Carga completa en cliente: 579 visibles (602 con archivados), 22 categorías, ~368 KB en `listExercises`; suscrita solo con una pantalla del catálogo montada — usuario 2026-12-14 (medida con `exercises/inspeccion:medirCatalogo`) |
| D6  | Presupuesto del bundle       | ✅ Resuelta | Inicial con aviso a 950 KB y error a 1 MB, sobre la medida de 900 KB — usuario 2026-12-14 |
| D7  | Orígenes `localhost` en producción | ✅ Resuelta | Se mantienen `localhost:4200/4210` en los orígenes de confianza de Better-Auth y en el CORS, porque `/verify` y el QA autónomo corren la app local contra producción — usuario 2026-12-14 |
| D8  | Paginación de alertas del fisio | ✅ Resuelta | `alerts.listForCurrentFisio` respeta `paginationOpts.numItems` (50 en el cliente, máx. 200): lista y badge quedan en las 50 pendientes más recientes — usuario 2026-12-14 |
| D9  | Catálogo paginado en servidor | ✅ Resuelta | Sustituye a D5: `exercises.listExercisesPage` filtra, ordena y pagina en Convex, y cada cambio de filtro es una petición nueva (~13 KB por página frente a ~376 KB); `listExercises` se conserva para las apps ya instaladas — usuario 2026-12-30 (hallazgo 1 de `docs/snapshots/2026-12-30-base.md`) |

Estados: `✅ Resuelta` · `⬜ Abierta` · `⬜ Por defecto` (propuesta pendiente de confirmar en la sesión que la aplica)
· `✅ Superada` (indicar «La sustituye Dn»). Toda resolución termina con quién y cuándo (`— usuario 2026-10-05`,
`— análisis`, `— handoff`, `— Claude, validado por <evidencia> <fecha>`). Las filas solo se añaden; nunca se
reescribe una resuelta: se supera con otra.

## Estado de sesiones

| #   | Sesión                                                                      | Depende de | Estado       | Notas |
| --- | --------------------------------------------------------------------------- | ---------- | ------------ | ----- |
| S01 | [Chat paginado](sesiones/S01-chat-paginado.md)                              | —          | ✅ Completada · 2026-12-14 | Cliente paginado con la API experimental de paginación del cliente Convex 1.40 |
| S02 | [Catálogo de ejercicios](sesiones/S02-catalogo-ejercicios.md)               | —          | ✅ Completada · 2026-12-14 | `listCategories` y `getExerciseById` también exigen sesión; QA con script Playwright headless (MCP ocupado) |
| S03 | [Panel del fisio y alertas](sesiones/S03-panel-y-alertas.md)                | —          | ✅ Completada · 2026-12-14 | `getPatientMetrics` limita a los asignados del fisio (antes veía toda la clínica); `listForCurrentFisio` respeta `numItems` (D8) |
| S04 | [Listados y búsqueda de pacientes](sesiones/S04-listados-y-busqueda.md)     | —          | ✅ Completada · 2026-12-14 | `listEnCursoPacientesInClinics` no usa el agregado como prefiltro (deriva hasta el sweep diario y solo cuenta la clínica propia): acota por los extremos de «hoy» UTC−12/UTC+14 y solo lee la TZ si el veredicto depende de ella; `cargarMetricas` también cancela la petición anterior |
| S05 | [Recalculados y rollups](sesiones/S05-recalculados-rollups.md)              | —          | ✅ Completada · 2026-12-14 | Marca transitoria `clinicMetricsRecomputePending` para deduplicar el recálculo (5 s); alertas pendientes con tope 1000; el uso mensual repasa el mes anterior los días 1 y 2 |
| S06 | [Validaciones, push y códigos](sesiones/S06-validaciones-push-codigos.md)   | —          | ✅ Completada · 2026-12-14 | La nota larga se recorta a 2.000 en vez de rechazarse (el textarea no tiene `maxLength`); validación también en `applyFeedbackBatch`; fecha vacía = ausente |
| S07 | [HTTP, Stripe y subidas](sesiones/S07-http-stripe-subidas.md)               | —          | ✅ Completada · 2026-12-14 | Empate de segundo por rango de tipo (deleted > updated/invoice > created); mismo rango sigue en orden de llegada; IP solo de `X-Real-IP` (sin ella, solo bucket de email); `orgId` de facturas también validado |
| S08 | [Bundle y render del cliente](sesiones/S08-bundle-cliente.md)               | —          | ✅ Completada · 2026-12-14 | Inicial 1,07 MB → 900 KB (260 → 233 KB transferidos); el carrito del shell va en `@defer (on idle)`; el SW pasa a `lazy` todos los `.js` salvo `main`/`polyfills` (los chunks iniciales también se llaman `chunk-*`) |
| S09 | [Limpieza de migraciones y esquema](sesiones/S09-limpieza-migraciones.md)   | S01–S07    | ✅ Completada · 2026-12-14 | `tipo` no se promueve: 171 `planExercises` + 14 `routineExercises` sin él (las escrituras nuevas ya lo fijan); `routines.clinicId` no es promovible (las privadas no llevan clínica); se quedan 4 migraciones vivas y 6 con trabajo o diagnóstico |
| S10 | [Cierre del plan](sesiones/S10-cierre.md)                                   | S01–S09    | ⬜ Pendiente |       |

Estados: `⬜ Pendiente` · `🔄 En curso · YYYY-MM-DD` (se marca AL EMPEZAR, por si la sesión se interrumpe) ·
`✅ Completada · YYYY-MM-DD` · `⬜ Sin fecha` (aplazada fuera de la ruta crítica).

**Ruta crítica**: (S01 ∥ S02 ∥ S03 ∥ S04 ∥ S05 ∥ S06 ∥ S07 ∥ S08) → S09 → S10. Prerrequisito transversal: planes
`seguridad` y `prelanzamiento` cerrados (por eso las sesiones no listan dependencias internas: el gate está en
«⏳ Pendiente del usuario»).

**Parada digna: fin de S04.** Quedan resueltas las fuentes principales de lectura masiva reactiva (chat, catálogo,
panel del fisio y listados) y el fallo de la búsqueda de pacientes. Se pierde: recalculados diferidos, validaciones,
robustez de la capa HTTP, reducción del bundle y limpieza.

## ⏳ Pendiente del usuario

- [x] Cerrar el plan `prelanzamiento` y ejecutar `/planes:multiplan reabrir rendimiento` → S01
- [ ] QA: chat entre dos dispositivos (o web + móvil): abrir un hilo largo (>50 mensajes) y subir hasta «Cargar mensajes anteriores» sin salto de scroll; enviar, ver doble check de leído y badge a 0 al abrir. No se pudo en local: el navegador de Playwright estaba en uso por otra sesión (S01)
- [ ] QA: con la app nativa publicada (1.2.x), el chat sigue mostrando los últimos 200 mensajes vía `listMessages` (S01)
- [x] QA: catálogo con sesión (lista de 579, filtro «Hombro» → 118, detalle con categorías por caché y en carga directa vía `getExerciseById`; `listExercises` no se suscribe fuera del catálogo) — verificado por Claude (Playwright headless) (S02)
- [x] QA: inicio del fisio (KPIs, actividad reciente, planes por vencer), campana de notificaciones y `/mis-pacientes` cargan con las funciones desplegadas, sin errores de Convex en consola — verificado por Claude (Playwright headless, solo lectura) (S03)
- [x] QA: `/mis-pacientes` con búsqueda (nombre con y sin tilde, prefijo, nombre + apellido, email, sin resultados) y ficha de un paciente activo con historial, sin errores de Convex en consola — verificado por Claude (Playwright headless, solo lectura) (S04)
- [ ] QA: en un móvil, cerrar sesión e iniciar con otra cuenta; recibir un push de la cuenta nueva y ninguno de la anterior (S06)
- [ ] QA: subir una foto (avatar o logo) desde web, iOS y Android con el build nuevo (`firmarTamano`) y con la app publicada; R2 no escribe en local sin tocar producción (S07)
- [ ] Cuando las versiones publicadas envíen `firmarTamano`, hacerlo obligatorio en `storage.actions.generateUploadUrl` (S07)
- [x] QA: login de e2e (`npm run e2e:setup`) y shell con OnPush en móvil y escritorio (inicio, `/mis-pacientes`, `/ejercicios`, `/mensajes`, `/perfil`, carrito diferido montado), sin errores de Convex ni de Angular en consola — verificado por Claude (Playwright headless, solo lectura) (S08)
- [ ] QA: en un dispositivo, sesión de ejercicios completa (vídeo con pantalla completa, feedback con nota, pantalla final) y subida de imagen (avatar y galería al crear/editar clínica, quitando una imagen nueva) (S08)
- [ ] QA: en la web publicada, tras un deploy, aparece el toast «Hay una versión nueva de Kengo» y «Actualizar» recarga a la versión nueva (S08)
- [x] Confirmado por el usuario con `migrations/inspectPendientes:inspect`: 0 `conversations.archivedAt` (eliminado del esquema) y 0 rutinas de clínica sin `clinicId`; borradas 39 migraciones aplicadas (S09)
- [x] Backfill de `tipo` lanzado por el usuario (171 + 14 filas); con `inspectPendientes` a 0, `tipo` pasa a obligatorio en `exercises`, `planExercises` y `routineExercises` y se retiran ambas migraciones (S09)
- [x] `repairTimezoneFechas:validate` da 3 incoherentes de un solo paciente canario (27-jul, ya reparado una vez: historial con TZ mixta); aceptadas tal cual por el usuario 2026-12-14. `repairTimezoneFechas` no es una migración: la usa `users.syncTimezone` y se queda (S09)
- [x] Sesiones cerradas con estado incoherente con sus totales: `repairEstadoSesiones` lanzada por el usuario (10 corregidas, revalidado a 0; el validador queda en las 17 aceptadas) y retirada (S09)
- [x] `repairSessionsIntegrity:validate`: las 17 sesiones cuyos esperados difieren del cálculo actual porque los planes cambiaron después de entrenar se aceptan como historia tal cual (excepción conocida del validador) — usuario 2026-12-14 (S09)
- [x] `purgeOrphanConversations` en dry-run: 0/262 huérfanas; retirada (S09)
- [ ] Migraciones que se quedan con trabajo: `dropStaleClinicBilling` (4 clínicas de pruebas); borrarla cuando salga a 0 (S09)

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
