# S05 · Karma a Vitest

**Depende de:** S04 (fusionada en `master`)

**Decisiones que aplica:** D9.

## Objetivo

Los tests de la app corren en Vitest, como los de Convex y la landing. Desaparecen Karma y Jasmine, que ya no tienen
desarrollo, y con ellos una rama entera de dependencias vulnerables.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `apps/app/project.json` · `test` | De `@angular/build:karma` a `@angular/build:unit-test` con runner Vitest. DOM simulado por defecto; navegador real (Playwright) solo para las specs que midan layout. |
| Versión de `vitest` | 4.x, una sola en el repo (Angular 22 admite `^4.0.8` y `^5`; better-auth 1.6 solo hasta la 4): subir también `vitest.convex.config.ts` y comprobar `@edge-runtime/vm` y `convex-test`. `better-auth` lo lleva como peer: si pnpm lo duplica, `pnpm audit --prod` pasa de 8 avisos (S04). |
| 34 archivos `apps/app/src/**/*.spec.ts` (224 tests) | Primero el schematic `refactor-jasmine-vitest` de `@schematics/angular`. Equivalencias: `jasmine.createSpy` → `vi.fn` (63), `jasmine.Spy` → `Mock` (54), `createSpyObj`, `spyOn` → `vi.spyOn`, `objectContaining` → `expect.objectContaining`. |
| Specs con `fakeAsync` o `jasmine.clock` | `session.service`, `better-auth.service`, `ejercicio-info-panel`, `temporizador` y `sesion-cola.service`: `vi.useFakeTimers`. Deja preparado S06, porque `fakeAsync` necesita `zone.js`. |
| `apps/app/tsconfig.spec.json` | `types` de Vitest en lugar de `jasmine`. |
| `package.json` | Fuera `karma*`, `jasmine-core` y `@types/jasmine`. |
| `scripts/check.mjs`, `.github/workflows/tests.yml`, `.vscode/` | Comando nuevo; quitar la configuración «ng test» en el puerto 9876 y la recomendación `vscode-jest-runner`. |

## Reglas de esta sesión

- 224 tests antes y 224 después; ninguno en `skip` ni con aserciones rebajadas.
- `vi.spyOn` llama al original si no se le da implementación y `spyOn` de Jasmine no: revisar cada `spyOn` sin `.and`.
- Un test que destape un fallo real se arregla en el código, no en el test.

## Fuera de alcance

- Tests nuevos, cobertura mínima y zoneless.

## Verificación

- `pnpm run check` y CI en verde.
- Romper a propósito tres servicios de carpetas distintas y ver que sus tests fallan; deshacerlo después.

## Hecho cuando

- [ ] Los 224 tests pasan en Vitest y no queda Karma ni Jasmine en el lockfile.
- [ ] Una sola versión de `vitest` en el repo.
- [ ] Repo en verde, commit y push.
