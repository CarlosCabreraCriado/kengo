# Mantenimiento: dependencias, entorno, calidad y entrega · Índice de sesiones

Plan en **7 sesiones**, abierto el 2026-12-30 tras una auditoría del repositorio y las decisiones del usuario.
Objetivo: framework con soporte, avisos de seguridad que afectan a producción corregidos o justificados, web servida
comprimida y un CI que impida volver a este punto. No repite el trabajo de [`../rendimiento/`](../rendimiento/INDEX.md)
(consultas de Convex y bundle).
**Este archivo es la ÚNICA memoria entre sesiones**: cada sesión lo paga al arrancar, así que solo contiene lo
vigente. Se actualiza solo según las reglas del final.

- Detalle de cada sesión: [`sesiones/`](sesiones/).
- Lo ya resuelto (pendientes marcados, detalle de desviaciones): `historial.md`, cuando exista. No se lee al arrancar.
- Para avanzar: `/planes:sesion mantenimiento` (con el slug: `rendimiento` sigue activo). Las sesiones de un mismo
  bloque comparten conversación; cada bloque empieza en una nueva.
- Referencias vivas: `docs/CONVEX_RAILWAY_MEMORIA.md`, `docs/CHECKLIST_ENVIO_STORES.md`,
  `docs/planes/seguridad/arquitectura.md`.

## Contexto mínimo (fijo, no crece)

- **Estado de partida** (HEAD `18b6897a`, 2026-12-30): Angular 20.3.26 (sin soporte desde el 2026-11-28), Nx 21.6,
  TypeScript 5.8, Capacitor 8.4.0, better-auth 1.5.3. `pnpm audit`: 428 avisos, 95 con `--prod` (7 críticos). El CI
  (`.github/workflows/tests.yml`) solo prueba Convex. ESLint: 88 errores en `apps/` y `libs/`; `convex/` no se linta
  (serían 65). Tres motores de test: Karma (224), Vitest (206) y Jest (5). Bundle inicial de la app: 899 KB en 31
  archivos, servido sin comprimir (~254 KB con brotli). En verde: tipos de los 6 proyectos, todos los tests y
  `check:perf`; OnPush en 167/167 componentes.
- **Invariantes heredados**: los de `seguridad`, `prelanzamiento` y `rendimiento`. En especial: las apps instaladas
  no se actualizan solas, `firebase` se queda en la raíz (peer dep), pnpm 11 con `nodeLinker: isolated` y los
  comandos de Convex desde la raíz.
- **Fuera de alcance**: Capacitor 9, Stripe 23, Firebase 13, ESLint 10, better-auth 1.7, pnpm 12,
  `noUncheckedIndexedAccess` (215 errores) y las consultas de Convex.

## Ejecución

- **Rama**: `master`, con `git push` al terminar en verde (despliega app, landing y media en Railway). Excepción:
  S04 va en `chore/angular-22` y **no** se fusiona hasta que el usuario haga su QA (D6); su estado en este INDEX se
  actualiza con commits solo de docs en `master`, nunca en la rama. Una sesión = mínimo un commit, con el código y este
  INDEX juntos.
- **Commit**: `/commit`: `<tipo>(<scope>): <descripción en español> (SXX)`. Trailers de atribución: no.
- **Verificación de cada sesión**: tipos de los 6 `tsconfig` (`apps/app` y `apps/landingpage`, cada uno `app` y
  `spec`; `convex/tsconfig.json` y `convex/tsconfig.vitest.json`), lint, tests de app, landing y Convex,
  `pnpm run check:perf` y `pnpm run build` con presupuestos. Desde S02 todo eso es `pnpm run check`. Las
  comprobaciones independientes se lanzan en paralelo; Karma se puede partir con
  `--include='apps/app/src/app/{core,features,shared}/**/*.spec.ts'`. Ninguna sesión se completa con errores nuevos.
- **Dependencias**: todo cambio va con su `pnpm-lock.yaml`. Se quitan de una en una, comprobando build, lint y tests.
- **Codegen / deploy**: el de Convex lo lanza Claude con `pnpm run convex:deploy` desde la raíz, con los tests en
  verde (D4). Si el control automático lo bloquea: **no se hace push**, la sesión sigue `🔄 En curso` y el deploy pasa
  a «⏳ Pendiente del usuario» con `→` a la sesión siguiente. **Nunca** `convex codegen` ni `convex dev`: despliegan a
  producción (manda esto sobre lo que diga `CLAUDE.md`).
- **Lecturas obligatorias en cada sesión**: ninguna además de los `CLAUDE.md`.
- **Qué manda en cada ámbito**: el doc de sesión, en el alcance; este INDEX, en las decisiones; `CLAUDE.md`, en
  arquitectura y reglas de código.
- **Invariantes del plan**: no se silencia una regla de lint ni se sube un presupuesto para pasar en verde; el número
  de tests no baja; un aviso de `pnpm audit` solo se ignora con su motivo escrito al lado.
- **Gates**: S03 no sube better-auth hasta que el usuario haya lanzado la migración de D11. S04 para y pregunta si se
  rompe el soporte de Chrome 99 (Huawei). S06 confirma D10 con la medida real.
- **Lo lanza el usuario**: migraciones y exportaciones de Convex, Archive y AAB, cambios en los paneles de Railway y GitHub, merge de S04 y QA en dispositivo.
- **QA manual**: al final del plan.
- **QA autónomo**: sí, solo lectura: tests en memoria y la app en local con la skill `/verify` y Playwright limitado a navegación y lectura.
- **Planes de sesión**: aceptar automáticamente.
- **Idioma de los docs**: español.

## Decisiones

| # | Tema | Estado | Resolución (1 línea) |
| --- | --- | --- | --- |
| D1 | Angular | ✅ Resuelta | Hasta la 22 pasando por la 21, un commit verificado por major — usuario 2026-12-30 |
| D2 | Capacitor | ✅ Superada | Parche dentro de la 8.x antes del Archive de 1.2.3 (10) — usuario 2026-12-30. La sustituye D12 |
| D3 | Ejecución | ✅ Resuelta | Plan multisesión — usuario 2026-12-30 |
| D4 | Deploy de Convex | ✅ Resuelta | Lo lanza Claude con los tests en verde — usuario 2026-12-30 |
| D5 | better-auth | ✅ Resuelta | 1.6.x (≥ 1.6.35) con `@convex-dev/better-auth` 0.12.x; no la 1.7, que migra el esquema de cuentas — usuario 2026-12-30 |
| D6 | Rama de los majors | ✅ Resuelta | S04 en `chore/angular-22`; el merge lo hace el usuario tras su QA — usuario 2026-12-30 |
| D7 | Nx | ✅ Resuelta | Se queda con `nx`, `@nx/angular` y `@nx/eslint` a la misma versión; fuera `@nx/workspace`, `js`, `web`, `jest` y `eslint-plugin` como dependencias directas — usuario 2026-12-30 |
| D8 | Formato | ✅ Resuelta | `singleQuote: true`, con comillas dobles en `convex/**`; un commit solo de formato en `.git-blame-ignore-revs` — usuario 2026-12-30 |
| D9 | Motor de tests | ✅ Resuelta | Vitest como único motor — usuario 2026-12-30 |
| D10 | Zoneless | ✅ Resuelta | Sí, con la medida real de S06 — usuario 2026-12-30 |
| D11 | Efecto de better-auth 1.6 | ✅ Resuelta | Antes de subirlo, marcar como verificados en better-auth a quienes ya demostraron su email en Kengo; la migración la lanza el usuario, primero en simulación — usuario 2026-12-30 |
| D12 | Release nativa | ✅ Resuelta | 1.2.3 (10) no se publica: tras las optimizaciones sale directamente una versión nueva, preparada y etiquetada en S06; Capacitor sigue en la 8.x — usuario 2026-12-30 |
| D13 | Número de la release nativa | ✅ Resuelta | 1.3.0 (11) — usuario 2026-12-30 |
| D14 | Publicación en las tiendas | ✅ Resuelta | Se aplaza: antes se harán más mejoras en el proyecto; el plan se cierra sin ella — usuario 2026-12-30 |

Estados: `✅ Resuelta` · `⬜ Abierta` · `⬜ Por defecto` (propuesta pendiente de confirmar en la sesión que la aplica)
· `✅ Superada` (indicar «La sustituye Dn»). Toda resolución termina con quién y cuándo. Las filas solo se añaden;
nunca se reescribe una resuelta: se supera con otra.

## Estado de sesiones

| # | Sesión | Bloque | Depende de | Estado | Notas |
| --- | --- | --- | --- | --- | --- |
| S01 | [Parches, entrega web y Capacitor](sesiones/S01-parches-entrega-capacitor.md) | A | — | ✅ Completada · 2026-12-30 | `pnpm audit`: 428 → 387; `--prod`: 95 → 62 (4 críticos: better-auth y `websocket-driver`, para S03). Sin etiqueta nativa (D12). La landing avisa por presupuesto: 353 KB de 350, por el parche de Angular; el límite no se ha subido. |
| S02 | [Lint, formato y CI](sesiones/S02-lint-formato-ci.md) | A | S01 | ✅ Completada · 2026-12-30 | El control automático bloquea a Claude `convex:deploy`: lo lanza el usuario (en S03 serán dos). `docs/**` queda fuera de Prettier. |
| S03 | [better-auth 1.6](sesiones/S03-better-auth.md) | — | S02 | ✅ Completada · 2026-12-30 | La IP sale de `x-real-ip`: sin ella, la 1.6 aplica un solo límite de peticiones a todos los usuarios. Recuperar la contraseña cierra las sesiones previas de una cuenta sin verificar. `convex` 1.52: su deploy regenera `_generated` y hay que commitearlo. Se ignora también `@grpc/grpc-js`; `websocket-driver` ya no. |
| S04 | [Angular 22, TypeScript 6 y Nx 24](sesiones/S04-angular-22.md) | — | S03 | ✅ Completada · 2026-12-30 | Bundle inicial: app 899 → 926 KB (comprimida, de 233 a 218); landing 353 → 371 KB. Presupuestos sin tocar. Nx 24 no enseña la salida de builds y tests: usar `--output-style=static`. `nx migrate` hace commits propios si lo lanza un agente (`CLAUDE.md`). Al tocar `vitest`, pnpm puede duplicar `better-auth` y meter avisos críticos en `pnpm audit --prod`: debe seguir en 8. |
| S05 | [Karma a Vitest](sesiones/S05-karma-a-vitest.md) | B | S04 | ✅ Completada · 2026-12-30 | Las specs que miden layout son `*.browser.spec.ts` y corren en Chromium (`pnpm run test:navegador`): S06 prueba las dos configuraciones. `jsdom` se queda en la 27: Vitest 4 falla con la 28 o posterior al crear URLs de `Blob`. |
| S06 | [Zoneless y fin de @angular/animations](sesiones/S06-zoneless-animaciones.md) | B | S05 | ✅ Completada · 2026-12-30 | D10: bundle inicial 925,6 → 887,0 KB (gzip 257 → 245); 40 latidos del WebSocket pasan de 41 repintados a 1. Toques, scroll y cuenta atrás, igual. Presupuesto inicial de la app: 900 KB (aviso) y 950 KB (error). Sin zona, el service worker se registra al arrancar y no a los 30 s; sigue arrancando sin red. |
| S07 | [Cierre del plan](sesiones/S07-cierre.md) | — | S01–S06 | ✅ Completada · 2026-12-30 | Publicación nativa aplazada (D14). Corregida la caché de los chunks, rota desde S04: solo 4 de 122 archivos con hash la tenían de un año. |

Estados: `⬜ Pendiente` · `🔄 En curso · YYYY-MM-DD` (se marca AL EMPEZAR) · `✅ Completada · YYYY-MM-DD` ·
`⬜ Sin fecha` (aplazada fuera de la ruta crítica).

**Bloque**: las sesiones contiguas con la misma letra se ejecutan en una misma conversación; al cambiar de letra,
conversación nueva. `—`: la sesión va sola.

**Ruta crítica**: S01 → S02 → S03 → S04 → S05 → S06 → S07. Prerrequisito transversal: el merge de S04 antes de S05.

**Parada digna: fin de S03.** Producción queda parcheada, comprimida y vigilada por el CI. Se pierde: soporte de
Angular, un solo motor de tests y zoneless.

## ⏳ Pendiente del usuario

- [ ] Seguimiento, al publicar la próxima versión nativa (D14): versión o build nuevos en sus cuatro sitios, `pnpm run cap:sync`, etiqueta `nativo-<versión>-<build>` y, desde ella, Archive y AAB con `docs/CHECKLIST_ENVIO_STORES.md` (S06)
- [ ] QA (seguimiento: al instalar la próxima versión nativa): en iOS y Android, cámara y galería, notificación push, teclado en formularios, enlace mágico e invitación desde el correo y hoja de compartir (S01)
- [ ] QA (seguimiento: al instalar la próxima versión nativa): arranque en una WebView antigua (Huawei sin servicios de Google) (S04)
- [ ] QA (seguimiento: al instalar la próxima versión nativa): en iOS y Android, una sesión de ejercicios completa (transiciones, temporizador en segundo plano, feedback y pantalla final), push con la app abierta, botón atrás de Android y teclado (S06)
- [ ] Seguimiento 2027-01-30: primera revisión mensual de parches (política en `arquitectura.md`) y fijar en Railway `convex-backend` y `convex-dashboard` con el mismo tag; hoy usan `:latest`, que puede cambiar de versión en el reinicio semanal
- [ ] Seguimiento 2027-01-30: usar en local el Node del proyecto (24.16.0; por defecto sigue el 26.10.0): `nvm alias default 24.16.0`
- [ ] Seguimiento 2027-03-31: valorar better-auth 1.7, Capacitor 9 y ESLint 10 (S07)

## Reglas de actualización de este INDEX

Al cerrar una sesión se tocan ÚNICAMENTE:

- Su fila: `✅ Completada · YYYY-MM-DD`.
- Notas: vacía si se siguió el plan. Si hubo desviaciones, una frase telegráfica por cada una (160 caracteres como
  mucho), con un máximo de 3. El detalle, si hace falta, va a `historial.md` bajo `## SXX`.
- Las filas de «Decisiones» que la sesión resuelva o abra.
- La lista «⏳ Pendiente del usuario»: añadir lo que deja pendiente (con `→ SYY` si bloquea la siguiente y `QA:` si es
  una prueba manual). Lo resuelto se mueve a `historial.md` como `- [x] …`, igual que los `QA:` que la sesión verificó
  sola.

Si una desviación afecta a una sesión FUTURA, se edita el doc de esa sesión en el punto mínimo.

`historial.md` es de solo añadir: `## Pendientes resueltos` y un `## SXX` por sesión que necesite detallar una
desviación. Ninguna sesión lo lee al arrancar.

Prohibido: código, diffs, listas de archivos, secciones nuevas, changelogs o recuentos de progreso (git ya lo cuenta).
