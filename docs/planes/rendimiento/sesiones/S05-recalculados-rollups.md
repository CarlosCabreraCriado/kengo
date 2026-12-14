# S05 · Recalculados y rollups

**Depende de:** —

**Decisiones que aplica:** D3.

## Objetivo

Que un paciente termine su sesión deja de recalcular las métricas de toda su clínica dentro de la misma escritura, el
materializado de rollups deja de releer todos los planes activos en cada lote, y el uso mensual de ejercicios deja de
perder el último día del mes.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/sessions/internal.ts` · `closeImpl` → `recomputeClinic` | En el cierre hecho por el paciente, no recalcular en línea: programar el recálculo de la clínica con `ctx.scheduler.runAfter` y deduplicarlo (una marca «pendiente de recálculo» por clínica, o un único job programado a la vez), de modo que N cierres simultáneos produzcan un solo recálculo. |
| `convex/snapshots/internal.ts` · `recomputeClinic` | Leer las alertas pendientes con tope o desde un contador, no con `.collect()`. |
| `convex/rollups/internal.ts` · materializado por lotes y `listActivePatientPairs` | Calcular la lista de pares una vez y pasar el cursor entre lotes, en lugar de recalcularla en cada lote. |
| `convex/snapshots/internal.ts` · `recomputeExerciseUsage` | Cuando corre el día 1, recalcular también el mes anterior, para incluir las ejecuciones de su último día (según la zona horaria del paciente, con el util `date-tz` existente). |
| `convex/**/*.vitest.ts` | Tests: varios cierres seguidos generan un único recálculo y el snapshot final es correcto; el rollup por lotes da el mismo resultado que antes; una ejecución del día 31 cuenta en su mes. |

## Reglas de esta sesión

- El snapshot de la clínica puede ir unos segundos por detrás, nunca quedar sin recalcular.
- No cambiar la forma de `clinicMetricsSnapshot` ni de los rollups.

## Fuera de alcance

- El cierre nocturno por lotes (hecho en `prelanzamiento` S04, del que esta sesión parte).
- Reparar snapshots históricos: si hace falta, `internalMutation` de reparación que lanza el usuario.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.

## Hecho cuando

- [ ] El cierre de una sesión no escribe `clinicMetricsSnapshot` en su propia transacción.
- [ ] El coste del materializado es lineal en el número de pares.
- [ ] Desplegado en Convex; repo en verde, commit y push.
