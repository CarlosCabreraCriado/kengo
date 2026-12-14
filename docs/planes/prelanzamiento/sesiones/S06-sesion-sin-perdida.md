# S06 · Sesión de ejercicios sin pérdida de registros

**Depende de:** —

**Decisiones que aplica:** D6.

## Objetivo

Un paciente que termina su sesión con mala conexión deja de ver «sesión completada» mientras sus registros se
descartan en silencio. Al terminar, lo que no se haya podido enviar sobrevive al cierre de la app, se reintenta, se
atribuye al día en que se hizo y el paciente lo sabe. De esos registros salen la adherencia y las alertas del fisio.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/executions/mutations.ts` · `derivePatientFecha`, `create`, `createBatch` | D6: campo opcional `realizadoEn` (instante en ms) **por entrada** (`ExecutionEntrada` ya lleva `fechaHora` del cliente: decidir si se reutiliza ese campo o se añade uno; en `createBatch` la fecha se deriva por entrada). Si llega y está entre «ahora − 48 h» y «ahora + 5 min», la fecha del paciente se deriva de él; si está fuera de la ventana, `ConvexError` legible; si no llega, como hoy (compatibilidad con apps instaladas). Con test, incluido el caso «enviado al día siguiente cuenta en su día» en la zona horaria del paciente. |
| `convex/sessions/internal.ts` · `openOrResumeImpl`, `closeImpl` | `openOrResumeImpl` reabre a `en_curso` una sesión ya cerrada: tras insertar una ejecución en una sesión cuya `fecha` es anterior a hoy en la zona del paciente, volver a cerrarla en la misma mutación con `closeImpl`. Test: sesión de ayer cerrada por el cron + ejecución tardía → queda cerrada y con el rollup correcto. |
| `apps/app/src/app/features/sesion/data-access/sesion-state.service.ts` · `pendingExecutions` y su drenado | Cola persistente de operaciones, en orden y encadenadas: crear ejecución (con `realizadoEn` fijado al hacer el ejercicio y guardado en la cola, nunca recalculado al reintentar) → aplicar feedback (necesita el `executionId` devuelto: el feedback va por id en `applyFeedbackBatch`) → completar sesión. Persistir con el servicio de persistencia de la sesión que ya usa este servicio (comprobar que cubre nativo). Rehidratar al arrancar y al volver de background; drenar cuando hay sesión y red. |
| mismo archivo · `aplicarFeedbackFinal` | No tragarse el error del lote de feedback ni ignorar el `false` de `cerrarSesionRemota`: lo que falle pasa a la cola. `persistencia.limpiar()` solo con la cola vacía. |
| mismo archivo · `finalizarSesion`, `resetearEstado` | El reset limpia el estado en pantalla, no la cola. |
| Pantalla de sesión completada (`features/sesion/.../sesion-completada`) | Con envíos pendientes: aviso «Tus registros se guardarán cuando vuelva la conexión» y botón «Reintentar». Si el servidor rechaza por antigüedad (más de 48 h): aviso de que no se pudieron guardar y se descartan. |
| `sesion-state.service.spec.ts` (nuevo o ampliado) y `convex/**/*.vitest.ts` | Tests de cliente: un envío fallido queda en la cola persistida; el cierre con cola no limpia; el drenado respeta el orden crear → feedback → completar; un reintento no duplica. |

## Reglas de esta sesión

- Idempotencia: comprobar cómo deduplica `executions.create` en servidor (identidad del ejercicio en la sesión) y
  apoyarse en ello; el reintento de una creación que sí llegó no puede producir una segunda ejecución.
- Signals y OnPush según `apps/app/CLAUDE.md`.
- Si no cabe todo en la sesión, se entrega primero el servidor y la cola persistente con sus tests, y el aviso en la pantalla final se anota en Notas del INDEX para terminarlo antes de S12.
- Orden de despliegue: Convex primero (acepta el argumento nuevo), después el push de la web.

## Fuera de alcance

- Modo offline completo (empezar una sesión sin conexión).
- Rediseño de la pantalla de sesión completada.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`, `npx tsc --noEmit -p apps/app/tsconfig.app.json`,
  tests de Karma, `npm run check:perf`.
- No se prueba de punta a punta en local: las credenciales de prueba escriben en producción.

## Hecho cuando

- [ ] Ningún camino de cierre de sesión descarta envíos pendientes.
- [ ] La cola sobrevive a cerrar y reabrir la app y se drena en orden (tests).
- [ ] Un registro enviado tarde cuenta en el día en que se hizo (test de servidor).
- [ ] `QA:` añadido al INDEX: sesión en modo avión en un dispositivo, cerrar la app, reabrir con red y comprobar en la ficha del paciente que aparece en su día.
- [ ] Desplegado en Convex; repo en verde, commit y push.
