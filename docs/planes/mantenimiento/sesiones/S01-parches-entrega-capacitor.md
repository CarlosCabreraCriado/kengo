# S01 · Parches, entrega web y Capacitor

**Depende de:** —

**Decisiones que aplica:** D2, D7.

## Objetivo

La web se sirve comprimida y con una caché correcta, las dependencias quedan en su último parche compatible y el build
nativo 1.2.3 (10) puede archivarse con el fallo crítico de Capacitor corregido. No cambia ninguna versión mayor.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| Paso 0: push de lo pendiente | Subir `18b6897a` (paso a pnpm, sin desplegar aún) y el commit de docs de este plan, **antes** de tocar nada, y comprobar los tres servicios de Railway. Así un fallo del primer despliegue con pnpm no se mezcla con los cambios de la sesión. |
| `apps/app/server.js` | `app.disable('x-powered-by')` y `compression()` **después** del bloque `.well-known` (que no se toca ni se comprime) y antes de los estáticos. Caché en `setHeaders`: 1 año + `immutable` solo si el nombre lleva hash (`-[A-Z0-9]{8}.(js\|css)`); `no-cache` en `.html`, `ngsw.json`, `ngsw-worker.js`, `safety-worker.js`, `worker-basic.min.js` y `manifest.webmanifest`; `max-age` de 1 día con ETag en el resto (`assets/fonts/material-symbols-subset.woff2` se regenera con el mismo nombre). |
| `apps/landingpage/server.js` | `app.disable('x-powered-by')`. |
| `package.json` · Angular | Todos los `@angular/*` de framework a 20.3.36; `@angular/build`, `@angular/ssr`, `@angular/cli`, `@angular-devkit/*` y `@schematics/angular` a su último 20.3. `@angular/ssr` sigue fijado a la minor de `@angular/build`. |
| `package.json` · servidor y estilos | `express` 5.3, `compression` ≥ 1.8.2, `tailwindcss` y `@tailwindcss/postcss` 4.3.5, `postcss` ≥ 8.5.23, `@aws-sdk/client-s3` de la raíz (lo usa `apps/media`). El de `convex/package.json` sube en S03, con su deploy. Comprobar en el lockfile `proxy-addr` ≥ 2.0.8, `body-parser` ≥ 2.4.0 y `ws` ≥ 8.23; si un padre los retiene, `overrides` en `pnpm-workspace.yaml` con su motivo. |
| `package.json` · Capacitor | `@capacitor/{core,ios,android,cli}` a 8.7.x y los plugins a su último 8.x. Fuera `@capacitor/filesystem` (ningún import en `apps/app/src`). |
| `package.json` · declaración | `sharp` a `dependencies` (lo ejecuta `apps/media/server.js`); `postcss` en un solo sitio; declarar `@nx/eslint` (hoy llega de rebote por `@nx/angular`) y dejar `nx`, `@nx/angular` y `@nx/eslint` en la misma versión exacta. |
| `package.json` · retirada (D7) | Fuera `@nx/workspace`, `@nx/js`, `@nx/web` y `@nx/eslint-plugin` como dependencias directas. **`@nx/angular` se queda**: sin él, `ngcli-adapter.js` de Nx no lee los `project.json` y ningún target de Angular arranca. Candidatas a salir si todo sigue en verde sin ellas: `@typescript-eslint/utils`, `@swc-node/register`, `@swc/core`, `@swc/helpers`, `@angular-devkit/schematics`. `@nx/jest`, Jest y `ts-node` (que lee `jest.config.ts`) salen en S02. |
| `apps/landingpage/eslint.config.cjs` | Dejar de usar `@nx/eslint-plugin`: extender solo la config raíz, conservando el prefijo `web`. |
| `apps/landingpage/project.json` · `serve-static` | Eliminar: usa `@nx/web:file-server` y nadie lo invoca (`apps/landingpage/server.js` cubre el caso). |
| `apps/app/ios/App/CapApp-SPM/Package.swift`, `apps/app/android/capacitor.settings.gradle` | Regenerados con `pnpm run cap:sync` y versionados. Es el primer `cap sync` con pnpm: las rutas `.pnpm/…@versión` son normales. |
| `.playwright-mcp/` | Ya está en `.gitignore`; falta sacar del índice sus dos archivos versionados (`git rm --cached`; siguen en disco). |

## Reglas de esta sesión

- `firebase` se queda en la raíz: es un peer dep del bundle de mensajería web.
- Las dependencias se retiran de una en una; la que rompa algo se queda.
- La versión de la app sigue siendo 1.2.3 (10): ese build aún no se ha subido.
- `pnpm install` que aborte por `ERR_PNPM_IGNORED_BUILDS`: declarar el paquete en `allowBuilds`, no desactivar el control.

## Fuera de alcance

- Cualquier versión mayor, better-auth y los paquetes de Convex (S03).
- Precomprimir los estáticos en el build.

## Verificación

- `node apps/app/server.js` sobre el build de producción y `curl -i` con `Accept-Encoding: br, gzip`: `content-encoding` en HTML, JS y CSS; la caché esperada en un chunk con hash, `ngsw.json`, `manifest.webmanifest` y la fuente de iconos; el **body** (no solo el 200) de `/.well-known/apple-app-site-association` y `/.well-known/assetlinks.json`; 404 real en un `.well-known` inexistente.
- `node apps/media/server.js` arranca y responde en `/health`.
- `pnpm audit --prod` antes y después: anotar ambas cifras en Notas. Los críticos que queden son de better-auth o de `websocket-driver` (llega por `@firebase/database`, que la app no usa); se corrigen o se justifican en S03.
- `pnpm install --frozen-lockfile` en limpio.
- Tras el push: los tres servicios de Railway en verde y las mismas comprobaciones de `curl` contra `https://kengoapp.com`.

## Hecho cuando

- [ ] `kengoapp.com` responde con `content-encoding` y los archivos sin hash ya no llevan caché de un año.
- [ ] `nx`, `@nx/angular` y `@nx/eslint` comparten versión, no hay otros `@nx/*` declarados salvo `@nx/jest`, y Capacitor está en ≥ 8.4.3.
- [ ] `cap:sync` pasa en iOS y Android y sus archivos están versionados.
- [ ] `QA:` añadido al INDEX: con el build 1.2.3 (10) instalado, cámara, push, teclado, enlaces y hoja de compartir.
- [ ] Commit de cierre etiquetado `nativo-1.2.3-10` y subido, y el pendiente del Archive actualizado: ya se puede, desde esa etiqueta.
- [ ] Repo en verde, commit y push.
