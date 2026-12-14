# S03 · Panel del fisio y alertas

**Depende de:** —

**Decisiones que aplica:** D3.

**Requiere de otros planes:** reglas de aislamiento de `seguridad` S06.

## Objetivo

El panel del fisio deja de lanzar consultas en serie por cada paciente asignado, y las comprobaciones de alertas
dejan de recorrer todo el historial del paciente. Son consultas reactivas: se reejecutan con cada escritura.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/dashboard/queries.ts`, `convex/_helpers/fisioScope.ts`, `convex/snapshots/queries.ts` · bucles por paciente asignado | Sustituir los `await` secuenciales por `Promise.all`, y leer de los snapshots y agregados existentes cuando ya contienen el dato. |
| `convex/snapshots/queries.ts` · `getPatientMetrics` | Tope a `limit` (máx. 200) y limitar a los pacientes asignados al fisio, como ya hacen alertas y métricas desde el commit `793bfacc`. |
| `convex/schema.ts` · `physioAlerts` | Índices nuevos `by_exerciseExecutionId` y `by_sessionId_tipo` (solo añadir). |
| `convex/alerts/internal.ts` · comprobaciones de idempotencia | Usar los índices nuevos en lugar de `by_pacienteId_estado` + `.filter`. |
| `convex/alerts/queries.ts` · `listForCurrentFisio` y listados por paciente | Respetar `paginationOpts` (hoy se ignora) y poner tope a los listados sin paginar. |
| `convex/**/*.vitest.ts` | Antes de tocar: test que fija los números del panel y las alertas generadas para un conjunto de datos. Después: los mismos resultados. |

## Reglas de esta sesión

- Los resultados no cambian, solo cómo se obtienen.
- Si `listForCurrentFisio` pasa a devolver páginas y el cliente publicado espera la lista completa, se mantiene la
  forma actual con tope y la paginada se añade con nombre nuevo.

## Fuera de alcance

- Listados de sesiones, ejecuciones y pacientes (S04).
- Recalculado de snapshots (S05).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.
- `/verify` + Playwright (lectura): inicio del fisio y pantalla de alertas.

## Hecho cuando

- [ ] Ninguna consulta del panel hace lecturas en serie por paciente.
- [ ] La idempotencia de alertas usa índices.
- [ ] Desplegado en Convex; repo en verde, commit y push.
