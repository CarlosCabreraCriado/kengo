# S05 · Alertas, recordatorios y sincronización

**Depende de:** —

**Decisiones que aplica:** D2.

## Objetivo

El resto de tareas programadas que leen conjuntos sin límite pasan a trabajar por páginas, y la sincronización del
catálogo con Directus deja de poder archivar todos los ejercicios ante una respuesta vacía.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/alerts/internal.ts` · `runDailyAlertRules` | Paginar por planes activos con cursor; un lote por transacción, reprogramándose. |
| `convex/push/queries.ts` · `getReminderCandidates`; `convex/push/crons.ts` (quien lo consume) | Paginar la consulta y enviar por lotes. |
| `convex/push/actions.ts` · `fetch` hacia FCM | `AbortSignal.timeout(15_000)`. |
| `convex/snapshots/internal.ts` · `recomputeExerciseUsage` | Leer las ejecuciones del mes por páginas en lugar de `.collect()`; si una clínica supera un lote, continuar con cursor. |
| `convex/sync/actions.ts` + `convex/sync/internal.ts` · archivado de ejercicios y borrado de relaciones de categorías | Guarda: si Directus devuelve un conjunto vivo vacío, o menor que el 50 % de los ejercicios no archivados actuales, abortar sin archivar ni borrar relaciones y registrar el error. |
| `convex/sync/directusClient.ts` · `fetch` | `AbortSignal.timeout(30_000)`. |
| `convex/**/*.vitest.ts` | Tests: las alertas diarias con más planes que el lote generan las mismas alertas que antes y no duplican al reejecutar; la sincronización con respuesta vacía no archiva nada; con una respuesta normal sigue archivando lo que desaparece. |

## Reglas de esta sesión

- Las reglas de las alertas no cambian: solo cómo se recorren los planes. Fijar el resultado con un test antes de
  tocar.
- No cambiar los horarios de `convex/crons.ts`.

## Fuera de alcance

- Índices nuevos para la idempotencia de alertas, rollups de coste cuadrático y el mes anterior en
  `recomputeExerciseUsage` (plan `rendimiento`).
- Limpieza de tokens FCM inválidos (plan `rendimiento`).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.

## Hecho cuando

- [ ] Ninguna de estas tareas hace `.collect()` de un conjunto que crece sin límite en una única transacción.
- [ ] La sincronización no puede archivar el catálogo por una respuesta vacía.
- [ ] Desplegado en Convex; repo en verde, commit y push.
