# Mantenimiento: dependencias, entorno, calidad y entrega · Arquitectura

Referencia viva de cómo se mantienen al día las dependencias, qué comprueba el repo y cómo se sirve la web, cierre del
plan [`INDEX.md`](INDEX.md) (S01-S07, 2026-12-30 → 2026-12-30). Los símbolos citados se han comprobado contra el HEAD
de cierre (sobre `b467ecfc`, 2026-12-30). Documentos vecinos: [`../seguridad/arquitectura.md`](../seguridad/arquitectura.md),
[`../prelanzamiento/arquitectura.md`](../prelanzamiento/arquitectura.md), `docs/CONVEX_RAILWAY_MEMORIA.md`,
`docs/CHECKLIST_ENVIO_STORES.md`. El detalle de cada sesión está en [`historial.md`](historial.md).

**Idea en una línea**: un solo comando (`pnpm run check`) dice si el repo está sano, el CI repite lo mismo en cada push,
dos workflows semanales avisan en una issue cuando algo se degrada solo, y cada mes se aplican los parches.

## Antes y después

Medido el 2026-12-30 en la misma máquina: `18b6897a` (antes del plan) y `b467ecfc` (fin de S06).

| Qué | Antes | Después |
| --- | --- | --- |
| Angular / TypeScript / Nx | 20.3 (sin soporte) / 5.8 / 21.6 | 22.3 / 6.0 / 24.2 |
| `pnpm audit --prod` | 95 avisos, 7 críticos | 8 (5 leves, 3 moderados) y 5 ignorados con motivo |
| `pnpm audit` | 435 (428 al abrir el plan) | 135, más los 5 ignorados |
| Dependencias directas / paquetes en el lockfile | 103 / 2.353 | 78 / 1.593 |
| Errores de lint | 88, sin mirar `convex/` | 0, con `convex/` |
| `any` en el código | 109 | 5 |
| Tests | 435 (Karma 224, Vitest 206, Jest 5) | 453 en Vitest (app 225, Convex 223, landing 5) |
| CI | tests de Convex | lint, formato, rendimiento, tipos, tests y builds |
| Login en móvil (4G lento, CPU a 1/4, laboratorio) | 7,5 s · 1.316 KB en 49 peticiones | 3,1 s · 438 KB en 19 |
| Bundle inicial de la app, sin comprimir | 899 KB | 887 KB (llegó a 926 con Angular 22) |
| Bundle inicial de la landing, sin comprimir | 349 KB | 371 KB |

La carga mejora por la compresión y por tener menos archivos, no por menos código. La cifra «177 → 52 KB» de S01 cuenta
solo los archivos enlazados en el HTML, no los que estos importan.

## Módulos

| Módulo · símbolo | Responsabilidad |
| --- | --- |
| `scripts/check.mjs` · `TANDAS` | Toda la verificación en paralelo, en dos tandas: Vitest de Convex no compite con las builds (límite de 5 s por caso). Calienta antes el daemon de Nx. `node scripts/check.mjs <grupo>` lanza `lint`, `formato`, `perf`, `tipos`, `tests` o `build`. |
| `.github/workflows/tests.yml` | «Comprobaciones»: lo mismo, en cinco trabajos, en cada push y PR a `master`. |
| `.github/workflows/auditoria-dependencias.yml` | Lunes: `pnpm audit --prod --audit-level=high`. Si falla, abre o comenta una issue. |
| `.github/workflows/redeploy-convex.yml` | Domingos: reinicia Convex Backend. El éxito es que el despliegue nuevo llegue a `SUCCESS`, no `/version`. Si falla, issue. |
| `pnpm-workspace.yaml` · `overrides`, `allowBuilds`, `auditConfig` | Versiones forzadas, scripts de instalación permitidos y avisos ignorados, cada uno con su motivo al lado. |
| `eslint.config.js` | Reglas de `apps/`, `libs/` y `convex/` (con tipos: `no-floating-promises`). |
| `apps/app/server.js` · `compression()`, `cacheControl` | Compresión después de `.well-known` y caché según el nombre: con hash, un año e `immutable`; HTML, `ngsw.json`, workers y manifest, siempre revalidados; el resto, un día. |
| `apps/app/src/app/app.config.ts` | `provideZonelessChangeDetection()` y `OVERLAY_DEFAULT_CONFIG` con `usePopover: false` (los toasts quedan por encima de los diálogos). |
| `convex/auth.ts` · `ipAddressHeaders` | IP del límite de peticiones, de `x-real-ip` (la pone el edge de Railway). |

**Nx** se queda con tres paquetes a la misma versión: `nx`, `@nx/angular` y `@nx/eslint`. Sin `@nx/angular`, Nx no lee
los `project.json` y no arranca ningún target. Los builders son los de `@angular/build`.

**Tests**: Vitest 4 en los tres proyectos. La app corre en jsdom; lo que mide layout se llama `*.browser.spec.ts` y corre
en Chromium.

## Reglas

- No se silencia una regla de lint ni se sube un presupuesto para pasar en verde, y el número de tests no baja.
- Un aviso de `pnpm audit` solo se ignora con su motivo escrito al lado, y se quita cuando deja de cumplirse.
- **Antes de activar un login social (Google, Apple…), subir better-auth a la 1.7**: en la 1.6, `GHSA-965c-763c-88jm`
  permite robar una cuenta combinando OAuth y enlaces mágicos.
- Las apps instaladas llevan el cliente 1.5.3 de better-auth y no se actualizan solas. `convex/authApps.vitest.ts`
  comprueba que siguen entrando y `convex/authDatosPrevios.vitest.ts` que se leen los datos que escribió la 1.5.3: no se
  regeneran al actualizar.
- El navegador mínimo es Chromium 99 (`.browserslistrc`, por los Huawei sin servicios de Google). Un major de Angular se
  prueba en un Chromium 99 real antes de fusionarlo.

## Política de actualizaciones

| Cada cuánto | Qué |
| --- | --- |
| Cada mes | Parches y menores: `pnpm outdated`, `pnpm audit --prod`, `pnpm run check`. Los avisos de producción no pasan de 8. |
| Cada mes | Convex: subir a la par la imagen (`convex-backend` y `convex-dashboard`, mismo tag) y el paquete `convex`. Su deploy regenera `convex/_generated`, que se versiona. |
| Cada major de Angular | En rama aparte, de uno en uno, y fusionado tras probarlo. El soporte de la 22 acaba en junio de 2028. |
| Al tocar `vitest` o `better-auth` | Comprobar con `pnpm why better-auth` que hay una sola copia. |

Tras actualizar un major de Angular o su builder, mirar en `dist/` cómo quedan los nombres con hash (ver «Trampas»).

## Trampas

- **Los hashes de Angular 22 llevan minúsculas, `-` y `_`** (`chunk-65LWG5r_.js`). `HASHED_FILE` solo aceptaba
  mayúsculas y, de S04 a S07, 118 de 122 archivos se cachearon un día en vez de un año. Se comprueba con
  `curl -sI https://kengoapp.com/<chunk> | grep -i cache-control`.
- `nx migrate` lanzado por un agente hace commits con todo el árbol: `--no-agentic --create-commits=false`.
- Nx 24 no enseña la salida de builds y tests sin `--output-style=static`.
- pnpm puede duplicar `better-auth` al tocar `vitest` y meter avisos críticos en producción. También deja en el lockfile
  peers opcionales de paquetes ya retirados (`zone.js`, `@angular/animations`).
- Un paquete con menos de un día hace que pnpm añada `minimumReleaseAgeExclude` a `pnpm-workspace.yaml`: descartarlo y
  usar la versión anterior.
- El CLI de Convex recorre `convex/node_modules`: una carpeta real ahí, no un enlace de pnpm, rompe el deploy.
- `jsdom` se queda en la 27: Vitest 4 falla con la 28 al crear URLs de `Blob`.
- En Chromium 99, `routeWebSocket` de Playwright falla porque usa `URL.parse`: hay que definirla antes en la página.

## Deuda conocida

- **Previos al plan, sin corregir**: en el registro se pierde el primer clic en «Siguiente» o en los términos justo
  después de escribir, porque el formulario sube al salir del campo; volver a `/ejercicios` desde un ejercicio lleva la
  lista arriba; en Android, el botón atrás no minimiza desde el inicio (`rutasRaiz` de `back-button.service.ts` tiene
  `/inicio` y la ruta real es `/inicio/fisio`).
- La landing supera su aviso de presupuesto (371 KB de 350; el error está en 450).
- Código sin uso: las pantallas `sesion-completada` y `feedback-ejercicio` de la sesión.
- `convex/migrations/marcarEmailsVerificados.ts` ya está aplicada; se puede retirar en el próximo deploy de Convex.
- De los 135 avisos de `pnpm audit`, 127 son de herramientas de desarrollo y no llegan a los usuarios.

## QA manual (usuario)

Probado y correcto (usuario, 2026-12-30): con la app de las tiendas sin actualizar, login, sesión ya abierta, y entrada
por QR de un paciente que después conserva su contraseña (S03).

Pendiente, con la próxima versión nativa instalada: cámara y galería, push, teclado, enlaces desde el correo y hoja de
compartir (S01); arranque en una WebView antigua (S04); sesión de ejercicios completa y botón atrás de Android (S06).

## Seguimiento y pendientes

Viven en «⏳ Pendiente del usuario» del [`INDEX.md`](INDEX.md):

- **Próxima versión nativa** (D14, aplazada sin fecha hasta terminar más mejoras). La etiqueta `nativo-1.3.0-11` se queda
  como referencia: no se mueve. Al publicar, versión o build nuevos en sus cuatro sitios, `pnpm run cap:sync`, etiqueta
  nueva y `docs/CHECKLIST_ENVIO_STORES.md`. Hasta entonces, las apps instaladas siguen con el fallo crítico de Capacitor
  (`GHSA-rvm3-566m-v7fv`), que en el código ya está corregido.
- **2027-01-30**: primera revisión mensual de parches, y fijar el tag de las dos imágenes de Convex (hoy `:latest`).
- **2027-03-31**: valorar better-auth 1.7 (migra el esquema de cuentas), Capacitor 9 y ESLint 10.
- **Junio de 2028**: fin del soporte de Angular 22.
