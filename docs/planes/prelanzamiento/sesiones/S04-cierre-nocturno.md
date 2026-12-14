# S04 · Cierre nocturno por lotes

**Depende de:** —

**Decisiones que aplica:** D2.

## Objetivo

El cron que cierra las sesiones abiertas al final del día deja de hacerlo todo en una transacción. Hoy, por cada
sesión, recalcula rollups, métricas del paciente y métricas de toda la clínica; al crecer el número de sesiones la
transacción se revierte entera y esa noche no se cierra ninguna. También se corrige el orquestador del mantenimiento
diario, que ante un fallo salta al paso siguiente y pierde el trabajo pendiente.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/sessions/internal.ts` · `closeOpenSessionsAtEndOfDay` | Paginar las sesiones abiertas con cursor (`.paginate`, lotes de ~50) y reprogramarse con `ctx.scheduler.runAfter(0, …)` pasando el cursor. El cursor es obligatorio: las sesiones «pospuestas» por zona horaria (aún no ha terminado el día del paciente) siguen en el índice, así que `take(50)` repetido se atascaría en ellas. |
| mismo archivo · `closeImpl` | Parámetro para omitir el recálculo de la clínica; el cron lo omite, acumula las clínicas tocadas y, al terminar la paginación, programa un único `recomputeClinic` por clínica. El cierre lanzado por el cliente no cambia. |
| `convex/compliance/internal.ts` · orquestador del mantenimiento diario | Si un paso falla, reintentar el mismo lote con su cursor (máximo 3 intentos, con log) antes de pasar al siguiente paso. |
| `convex/**/*.vitest.ts` | Tests: con más sesiones abiertas que el tamaño de lote se cierran todas; las pospuestas no se cierran y no bloquean a las demás; cada clínica se recalcula una vez; el orquestador reintenta un lote fallido. |

## Reglas de esta sesión

- Idempotencia: reejecutar un lote no cierra dos veces ni duplica rollups.
- No cambiar los horarios de `convex/crons.ts`.

## Fuera de alcance

- Recalcular la clínica en diferido en los cierres hechos por el cliente (plan `rendimiento`).
- El resto de crons (S05).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.
- Tras el deploy, los logs del cron de la noche siguiente se revisan en el panel de Convex: se anota como pendiente
  del usuario.

## Hecho cuando

- [ ] El cierre nocturno no procesa más de un lote por transacción.
- [ ] Un fallo en un lote no descarta el resto del trabajo.
- [ ] Pendiente del usuario añadido: revisar el log del cron tras la primera noche.
- [ ] Desplegado en Convex; repo en verde, commit y push.
