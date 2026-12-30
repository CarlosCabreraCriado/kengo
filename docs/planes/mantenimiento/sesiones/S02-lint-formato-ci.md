# S02 · Lint, formato y CI

**Depende de:** S01

**Decisiones que aplica:** D4, D7, D8, D9.

## Objetivo

El lint pasa a cero en todo el repo, Convex incluido; el formato es uniforme, y cada push o PR comprueba también el
frontend. Un fallo del redeploy semanal deja de pasar inadvertido.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `eslint.config.js` | Bloque nuevo para `convex/**/*.ts` (ignorando `**/_generated/**`): `recommended` de ESLint y typescript-eslint, más `@typescript-eslint/no-floating-promises` con `projectService`. Los `*.vitest.ts` y `*.test.ts` quedan fuera del tsconfig de despliegue: enlazar `convex/tsconfig.vitest.json` o `allowDefaultProject`. |
| `apps/app/src`, 88 errores con `libs/` | 63 `no-explicit-any` en 13 servicios (los mayores: `rutinas.service.ts`, `plan-builder.service.ts`, `planes.service.ts`): usar los tipos de `convex/_generated` (`FunctionReturnType`, `Doc`) o `unknown` acotado. 13 de accesibilidad en `sesion/…/realizar-plan`, `timeline-sesion`, `ejercicio-info-panel`, `image-upload` y `dialogo-pdf`: elemento nativo (`button`, `label for`) antes que `tabindex` + `keydown`. Resto: `no-empty-function`, `no-unused-vars`, `prefer-inject` en `safe-html.pipe.ts`. |
| `libs/shared/models/src/lib/payloads/email-verification.payload.ts` | Interfaz vacía. |
| `convex/`, 65 errores | 51 `any`, sobre todo en `plans/queries.ts`, `clinicMemberships/queries.ts`, `plans/mutations.ts` y `conversations/helpers.ts`: tipar `ctx` con `QueryCtx`/`MutationCtx` y los `q` de `withIndex` por inferencia. La promesa suelta está en `_helpers/authorization.test.ts`. |
| `tsconfig.json`, `convex/tsconfig.json` | `noUnusedLocals`, `noUnusedParameters` y `noImplicitOverride` (27 errores en total; el último, ninguno). |
| `apps/landingpage/src/app/shared/site-config.spec.ts` y config de Vitest | El único test de Jest no usa Angular: moverlo a Vitest con su propio proyecto o config en Node. Actualizar el target `test` y `tsconfig.spec.json`. |
| `package.json`, `jest.config.ts`, `jest.preset.js`, `nx.json` | Fuera `@nx/jest`, `jest`, `jest-environment-jsdom`, `jest-preset-angular`, `jest-util`, `ts-jest`, `ts-node` y `@types/jest`, sus configs y `apps/landingpage/src/test-setup.ts`; `@angular/platform-browser-dynamic` si nadie más lo usa. |
| `scripts/check.mjs` (nuevo) y scripts de `package.json` | `typecheck` (6 proyectos), `lint` (`nx run-many -t lint` más ESLint sobre `convex/`; no `eslint .`, que ignoraría la config de la landing y su prefijo `web`), `format`, `format:check`, `test:landingpage` y `check`, que lanza en paralelo lo independiente, muestra la salida de lo que falle y termina con código distinto de 0. Sin dependencias nuevas. |
| `scripts/start-menu.mjs` · `buildComandos` | Quitar las opciones `backend` y `fullstack`: lanzan `nx … backend`, un proyecto que ya no existe. |
| `.github/workflows/tests.yml` | Trabajos paralelos: lint + `format:check` + `check:perf`; tipos; tests de la app (Chrome headless); Convex + landing; build de app y landing con presupuestos. `concurrency` con `cancel-in-progress` por rama, y `actions/checkout` y `setup-node` en su major actual. Sin secretos: no despliega nada. |
| `.github/workflows/redeploy-convex.yml` | Paso `if: failure()` que abre una issue (o comenta en la ya abierta) con `gh` y `permissions: issues: write`. |
| `CLAUDE.md` raíz | «Code Quality Verification» dice que `/verify` pasa lint, tipos y tests, pero esa skill solo arranca la app: citar `pnpm run check`. «Convex CLI» presenta `codegen` y `dev` como comandos normales: avisar de que despliegan a producción. Quitar `apps/backend` y `libs/shared/types` (`@secretar-ia/shared-types`), que ya no existen. |
| `.prettierrc.json`, `.prettierignore`, `.git-blame-ignore-revs` (nuevo) | D8. Ignorar también `docs/planes/**` y los `CLAUDE.md` (sus tablas alineadas se pagan en cada sesión), `pnpm-lock.yaml`, `**/_generated/**` y las carpetas nativas de Capacitor. |

## Reglas de esta sesión

- Orden de commits: lint y tipos → Jest → scripts y CI → **formato masivo el último y solo**, sin ningún cambio a mano.
- Nada de `eslint-disable` ni de rebajar reglas para llegar a cero.
- Tipar no cambia la firma ni la respuesta de ninguna función pública de Convex: las apps instaladas dependen de ellas.
- Si se toca código de `convex/` en ejecución, se despliega con `pnpm run convex:deploy` tras los tests.

## Fuera de alcance

- `noUncheckedIndexedAccess`, ESLint 10 y migrar Karma (S05).
- Refactorizar los servicios al tiparlos.

## Verificación

- `pnpm run check` en verde; 224 tests de app, 206 de Convex y 5 de landing.
- Tras el formato masivo: tipos, tests, build y `check:perf` en verde (`check-subscribe.sh` busca `takeUntilDestroyed` en las 5 líneas anteriores y Prettier puede separarlas), y `git diff -w` sin cambios de lógica en una muestra.
- El CI en verde en `master`, y en rojo en un PR borrador con un error de lint a propósito; después se cierra el PR y se borra su rama.
- Playwright (lectura): los elementos corregidos por accesibilidad se alcanzan y se activan con el teclado.

## Hecho cuando

- [ ] `pnpm run lint` da 0 errores con `convex/` incluido.
- [ ] El CI cubre lint, formato, tipos, tests y build de la app.
- [ ] No queda Jest en el repo.
- [ ] El commit de formato está aislado y su SHA figura en `.git-blame-ignore-revs`.
- [ ] Repo en verde, commit y push.
