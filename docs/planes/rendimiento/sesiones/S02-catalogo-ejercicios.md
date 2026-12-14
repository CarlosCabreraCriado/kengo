# S02 · Catálogo de ejercicios

**Depende de:** —

**Decisiones que aplica:** D3.

**Decisiones a confirmar:** D5 (⬜ Por defecto) — se confirma con AskUserQuestion tras medir el catálogo.

## Objetivo

Las lecturas del catálogo dejan de recorrer tablas enteras para devolver un solo ejercicio y dejan de ser públicas
sin sesión. Se decide con datos si la lista completa en cliente sigue siendo razonable.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/exercises/queries.ts` · `getExerciseById` | Leer las categorías del ejercicio con el índice `by_exerciseId` de `exerciseCategories` (ya existe en `convex/schema.ts`) en lugar de la tabla completa. |
| mismo archivo · `listExercises` | Exigir sesión (`getAuthenticatedUser`). Comprobar antes que ninguna pantalla pública (landing, `/legal`) la usa. Resolver las categorías con una sola lectura agrupada en memoria, no una por ejercicio. |
| `convex/routines/queries.ts` · lectura de ejercicios de rutinas | Mismo patrón: acceso por índice, sin `.collect()` de la tabla de ejercicios. |
| `apps/app/src/app/features/ejercicios/data-access/ejercicios.service.ts` · suscripción al catálogo | D5: medir cuántos ejercicios y cuántos KB devuelve hoy (contar en una `internalQuery` de inspección que lanza el usuario, o en el panel de Convex). Si supera el umbral, pasar a paginación de servidor con búsqueda por índice de texto; si no, mantener la carga completa y cerrar la suscripción cuando ninguna pantalla del catálogo esté activa. |
| `convex/**/*.vitest.ts` | Tests: sin sesión → error; `getExerciseById` devuelve las mismas categorías que antes. |

## Reglas de esta sesión

- El catálogo lo escribe solo el cron `directus-catalog-sync`: no tocar la sincronización.
- Los ejercicios archivados siguen sin aparecer en la lista y siguen resolviéndose por id (planes antiguos).

## Fuera de alcance

- Virtual scroll en la lista del catálogo.
- Imágenes y vídeos (ya pasan por `ngSrc` y el loader).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`, `/verify`.
- Playwright (lectura): lista del catálogo, filtro por categoría, detalle de un ejercicio.

## Hecho cuando

- [ ] Ninguna lectura de un ejercicio recorre una tabla completa.
- [ ] `listExercises` exige sesión.
- [ ] D5 confirmada o superada en el INDEX, con la medida anotada.
- [ ] Desplegado en Convex; repo en verde, commit y push.
