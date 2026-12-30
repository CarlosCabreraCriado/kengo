# CLAUDE.md

## Project Overview

Kengo is a healthcare/physiotherapy management platform built with Angular 22. It provides exercise catalog management, patient/client management, treatment plan configuration, and clinic administration for physiotherapists. This application should prioritize viewing on mobile devices using tailwindcss for styling. Data and server logic live in Convex (see «Backend Integration»).

## Architecture

- **apps/app/** — Angular 22 (standalone components, signals, OnPush). Has its own CLAUDE.md with Angular-specific rules.
- **convex/** — backend (queries, mutations, actions, HTTP endpoints and crons).
- **libs/shared/models/** — shared TypeScript interfaces. Import as `@kengo/shared-models`.

### Monorepo Structure

```
kengo/
├── apps/
│   ├── app/                    # Angular frontend application (kengoapp.com)
│   ├── landingpage/            # Angular landing page (www.kengoapp.com)
│   └── media/                  # Proxy de respaldo de R2 en Railway (media.kengoapp.com)
└── libs/
    └── shared/
        ├── models/             # @kengo/shared-models library
        └── legal/              # @kengo/legal — textos legales compartidos
```

> Reparto de dominios (`railway.toml`): el **apex** `kengoapp.com` sirve la
> **app**; `www.kengoapp.com` sirve la **landing**. No hay redirect entre
> ellos: son dos servicios de Railway distintos.

## Backend Integration

- **Convex** (self-hosted en Railway): fuente de datos principal. WebSocket en `CONVEX_URL` (convex.kengoapp.com) y endpoints HTTP en `CONVEX_SITE_URL` (backend.kengoapp.com). El antiguo backend Express (system.kengoapp.com) fue decomisionado tras la migración completa a Convex.
- **Directus CMS** (api.kengoapp.com): solo catálogo de ejercicios, leído por el cron `directus-catalog-sync` de Convex. El cliente Angular ya no habla con Directus.
- **Cloudflare**: DNS de `kengoapp.com`, R2 (`assets.kengoapp.com`) e Image Transformations. **Nunca poner un host de la ruta crítica de la app tras el proxy de Cloudflare** (nube naranja): los operadores españoles bloquean sus IPs durante los partidos de LaLiga. Solo `assets.` está proxied y tiene fallback automático a `media.kengoapp.com` (`apps/media`, proxy de R2 en Railway). Topología completa y checklist en `docs/INFRAESTRUCTURA_RED.md`.

## Gestor de paquetes: pnpm

El monorepo usa **pnpm 11** (versión fijada en `packageManager`; Node en `.nvmrc` y `engines`). El lector de Nx 24 ya entiende el lockfile de pnpm 12 (dos documentos YAML), pero ese salto es una decisión aparte: no subirlo de paso. Nunca `npm install`: `package-lock.json` está ignorado y Railway y CI instalan con `pnpm install --frozen-lockfile`, así que todo cambio de dependencias va con su `pnpm-lock.yaml`. La configuración vive en `pnpm-workspace.yaml`:

- `nodeLinker: isolated` — cada paquete solo ve lo que declara su `package.json`; si algo se importa, se declara. No pasar a `hoisted`: pnpm deja sin elevar el paquete `convex` porque se llama igual que la carpeta del workspace `convex/`, y la app no compila. `cap sync` escribe rutas `.pnpm/…@versión` en `Package.swift` y `capacitor.settings.gradle`: es normal que cambien al actualizar un plugin, y se versionan.
- `allowBuilds` — un paquete nuevo con script de instalación aborta la instalación hasta declararlo ahí (`true`/`false`).
- `overrides` — el campo `overrides` de `package.json` no lo lee pnpm.

`nx migrate --run-migrations` lanzado por un agente hace commits propios con todo el árbol, incluido lo que está sin versionar: pasarle siempre `--no-agentic --create-commits=false`.

Los servicios de Railway arrancan con `npm run railway:start:*` a propósito: `pnpm run` comprueba las dependencias antes de ejecutar y podría lanzar una instalación al arrancar el contenedor.

## Convex CLI

`convex codegen` y `convex dev` **despliegan a producción** (el backend es self-hosted y no hay otro entorno): no usarlos para regenerar tipos ni para probar; para comprobar tipos, `pnpm run typecheck`. Se despliega con `pnpm run convex:deploy`, **siempre desde la raíz del proyecto**. El `convex.json` del root anclá la "functions dir" a `convex/`; evitar `cd convex && npx convex ...` para no disparar el bug del CLI que crea un `convex/convex/` anidado.

## Database

For detailed information about the database structure (tables, columns, relationships, constraints), please refer to the file `docs/DATABASE_SCHEMA.ddl`.

## Code Quality Verification

After making code changes, ALWAYS run `pnpm run check` before committing: lint, formato, tipos, tests (app, landing y Convex), `check:perf` y las dos builds con presupuestos, en paralelo. `node scripts/check.mjs <grupo>` lanza solo una parte (`lint`, `formato`, `perf`, `tipos`, `tests`, `build`). El lint está a cero en todo el repo: ni errores nuevos ni reglas silenciadas. El CI (`.github/workflows/tests.yml`) repite lo mismo en cada push y PR. Para ver un cambio en la app en marcha, skill `/verify`.

## Seguridad y tests de backend

Toda función pública de Convex que reciba un id valida el acceso con los `assertCanAccess*` de `convex/_helpers/authorization.ts` (o `resolveAndAssertPacienteAndClinic`) antes de leer, y cada regla de autorización tiene su test `convex-test` (`*.vitest.ts`, arnés `crearT`/`comoUsuario` en `convex/test.setup.ts`) que corre en `pnpm run test:convex` y en CI. Los enlaces mágicos son solo para pacientes puros (nunca staff) y caducan a los 30 días / 10 usos; `convex-set-password` exige sesión y toma el email de la identidad; una fila `pending-*` solo se revincula con permiso en `relinkGrants`. Las apps nativas instaladas no se actualizan: al endurecer una función se conserva su firma y su respuesta.
Reference: docs/planes/seguridad/arquitectura.md

## Borrado de cuenta y release nativa

El borrado de cuenta (y la purga de la clínica del propietario único) avanza por lotes en segundo plano (`accountDeletions` + `runPhase`), reconsultando por índice lo que le queda, y el cron `resume-stalled-account-deletions` reanuda lo estancado; los crons nocturnos siguen el mismo patrón. Todo borrado de datos clínicos pasa por el `internalMutation` con triggers de `_helpers/mutationWithTriggers` para no descuadrar los agregados, y `consents` / `clinicOwnershipAudit` no se borran nunca. En iOS, la AASA se despliega y se verifica (`curl -i`, body) antes de firmar un build con otro team; la versión vive en cuatro sitios (`package.json`, environments, pbxproj y `build.gradle`).
Reference: docs/planes/prelanzamiento/arquitectura.md

## Mantenimiento de dependencias

Parches cada mes y majors de uno en uno en rama aparte; `pnpm audit --prod` no pasa de 8 avisos y uno solo se ignora en `auditConfig` con su motivo al lado. No se silencian reglas de lint ni se suben presupuestos para pasar en verde. **Antes de activar un login social, better-auth tiene que estar en la 1.7**: en la 1.6 permite robar cuentas.
Reference: docs/planes/mantenimiento/arquitectura.md

## Subdirectory Instructions

`apps/app/CLAUDE.md` contains Angular-specific coding standards (signals, OnPush, accessibility, component patterns). It loads automatically when working in that directory.

## Contenido legal

Los cuatro documentos legales (privacidad, términos, cookies y aviso legal) viven **solo** en `libs/shared/legal` (`@kengo/legal`), como componentes standalone de contenido puro: sin `ui-v2`, sin router y sin servicios. Nunca dupliques el texto en una app — es texto con validez jurídica y dos copias divergen.

Se consumen desde tres sitios:

- **App, diálogo**: `features/legal/components/legal-dialog` (perfil y registro).
- **App, páginas públicas**: `/legal/*`, sin `AuthGuard` — las stores revisan la política sin iniciar sesión.
- **Landing**: `/legal/*`, prerenderizadas (SSG), que es la versión canónica indexable. La de la app lleva `noindex` + `canonical` hacia `www`.

Reglas:

- El título, la descripción y la **versión** de cada documento salen de `LEGAL_DOCS` (`legal-docs.metadata.ts`). Al revisar un texto de forma sustancial hay que subir su `version`: es lo que se guarda en la tabla `consents` como prueba del consentimiento (art. 7.1 RGPD).
- El prefijo de selector de la librería es `ui-` (`eslint.config.js` solo admite `app|web|ui|ui2`).
- El CSS usa tokens con fallback (`--ink-900` en la app, `--color-ink` en la landing): la librería no debe conocer a ninguna de las dos.
- Las URLs públicas que se declaran en App Store Connect y Play Console son las de `www.kengoapp.com`. **No usar `kengoapp.com/soporte`**: en la app esa ruta es la pantalla interna de impersonación con `SoporteGuard`.
- Al tocar `.well-known`, verificar con `curl -i` mirando el **body**: `express.static` ignora los directorios que empiezan por punto (`dotfiles: 'ignore'` por defecto en `send`), así que un fallo cae en el fallback SPA y devuelve `index.html` con **200**, aparentando funcionar. `apps/app/server.js` ya lo resuelve.

## Multiclínica

El modelo soporta N:N entre usuarios y clínicas a través de la tabla `clinicMemberships` en Convex (`{ userId, clinicId, puesto }`). El sistema funciona con **una única clínica activa por sesión** — todo lo demás se deriva de ella.

### Reglas

- **Contexto único activo**: el id de la clínica activa vive en `ClinicaActivaService` (`core/auth/services/clinica-activa.service.ts`), persistido en `localStorage:kengo:clinica-activa`. No existe vista agregada "todas las clínicas".
- **Modo derivado**: el modo fisio/paciente sale del puesto del usuario en la clínica activa. Cambiar de modo = cambiar de clínica. Se hace desde `<ui2-clinica-switcher>` (en `shared/ui-v2/clinica-switcher`).
- **Aislamiento estricto**: las queries de Convex que reciben `pacienteId` validan acceso vía `assertCanAccessPaciente` (`convex/_helpers/authorization.ts`); las que reciben `clinicId`, vía `assertCanAccessClinic`. `plans.getById` / `sessions.getById` / `routines.getById` validan con `assertCanAccess{Plan,Session,Routine}`. Un fisio nunca ve recursos de una clínica donde no es miembro.
- **`plans.clinicId`** es obligatorio en schema: `plans.create` lo recibe y lo persiste, y los planes antiguos se rellenaron por backfill antes de promoverlo.
- **Suscripción por clínica**: `plans.create/update/version` exigen suscripción activa de **la clínica del plan** (`requireActiveSubscription(clinicId)`), no de cualquiera del fisio.
- **Sesión del paciente**: `sessions.create` acepta `clinicId` opcional; cuando se proporciona, se atribuye estrictamente y solo cuenta ejercicios de planes de esa clínica.
- **Cascada al salir de una clínica** (`clinicMemberships.remove`): si el puesto era paciente, se borran `assignments` y se marcan `cancelado` los planes activos/borrador de esa clínica; si era fisio/admin, se borran los `assignments` donde figuraba como responsable. Nunca se hard-delete contenido clínico.
- **Rutas protegidas**: `ClinicaActivaGuard` (`core/guards/clinica-activa.guard.ts`) redirige a `/seleccionar-clinica` cuando el usuario tiene más de una clínica y ninguna está marcada como activa.
