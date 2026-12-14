# S06 · Validaciones, push y códigos

**Depende de:** —

**Decisiones que aplica:** D3.

## Objetivo

El backend deja de aceptar valores fuera de rango que generan alertas falsas, los códigos se generan con una fuente
criptográfica, y los tokens de push inválidos (habrá muchos tras el cambio de bundle de iOS) se limpian al fallar.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/executions/mutations.ts` · `create`, `createBatch` | Validar en el handler `dolorEscala` y `esfuerzoEscala` en 0–10 enteros, longitud máxima de la nota (2.000 caracteres) y tope de elementos en `createBatch` (200). Comprobar antes en `apps/app/src` los rangos que envía la UI. Errores como `ConvexError` legibles. |
| `convex/plans/mutations.ts` · `create`, `update`, `version` | Validar que `fechaInicio` y `fechaFin` tienen formato `YYYY-MM-DD` y que fin ≥ inicio. Mantener la tolerancia a `null` en los campos opcionales (fix `e3eac157`). |
| `convex/auth/actions.ts`, `convex/accessCodes/mutations.ts` · generación de códigos | Sustituir `Math.random` por `crypto.getRandomValues`, sin sesgo de módulo. |
| `convex/push/mutations.ts` · `unregisterPushToken` | Borrar solo tokens del usuario autenticado. Comprobar el flujo de cierre de sesión del cliente: debe seguir dando de baja el token propio. |
| `convex/push/actions.ts` · manejo de errores de FCM | Borrar el token ante `UNREGISTERED`, `SENDER_ID_MISMATCH` o token inválido (400), en vez de esperar al purgado de 60 días. |
| `convex/email/actions.ts`, `convex/accessTokens/actions.ts` · envíos con Resend | Timeout en las llamadas (`AbortSignal.timeout` en los `fetch`; límite propio en las que usan el SDK `resend.emails.send`). |
| `convex/**/*.vitest.ts` | Un test por validación; `unregisterPushToken` no borra tokens ajenos; un error `UNREGISTERED` borra el token. |

## Reglas de esta sesión

- Ningún límite puede rechazar datos que la app publicada envía hoy.
- El badge de no leídos y el registro de token por dispositivo no cambian.

## Fuera de alcance

- `convex/http.ts`, Stripe y subidas (S07).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.

## Hecho cuando

- [ ] Cada punto de la tabla tiene su test.
- [ ] `QA:` añadido al INDEX: recibir un push tras cerrar sesión e iniciar con otra cuenta en el mismo dispositivo.
- [ ] Desplegado en Convex; repo en verde, commit y push.
