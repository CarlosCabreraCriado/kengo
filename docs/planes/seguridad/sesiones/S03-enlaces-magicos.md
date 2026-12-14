# S03 · Enlaces mágicos: quién y hasta cuándo

**Depende de:** S01

**Decisiones que aplica:** D2, D6, D8, D9.

## Objetivo

Un enlace mágico (`/magic?t=`) da sesión completa como su titular. Al terminar, ningún miembro del staff puede tener
uno (hoy un fisio puede emitir el del propietario de su clínica y entrar como él) y todos caducan, incluidos los ya
emitidos.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/_helpers/authorization.ts` · `esPacientePuro` (nuevo) | True si el usuario no tiene ninguna membresía `fisio` o `admin` en ninguna clínica. |
| `convex/_helpers/accessTokenVigencia.ts` (nuevo, puro) | `estaVigente(token, ahora)`: activo, con menos de 30 días desde `_creationTime` (o antes de `fechaExpiracion` si es anterior) y `usosActuales < min(usosMaximos ?? 10, 10)`. D9: aplica también a los tokens antiguos sin caducidad. Con test puro. |
| `convex/accessTokens/mutations.ts` · `create` | Rechazar si el destinatario no es paciente puro. El cliente instalado llama solo con `clinicId`: aplicar siempre 30 días y 10 usos en servidor, ignorando valores mayores. |
| mismo archivo · `getOrCreateForUser` | Misma regla; no reutilizar un token que no esté vigente (hoy reutiliza agotados y crea con `usosMaximos: undefined`): crear uno nuevo. Si el usuario no es paciente puro, devolver `null` en lugar de lanzar. Tiene tres llamadores, y los tres deben tratar el `null`: filas siguientes. |
| mismo archivo · `validateAndConsume` | Rechazar si el token no está vigente o si su titular ya no es paciente puro (cubre los ya emitidos a staff, sin migración). |
| `convex/accessTokens/queries.ts` · `listByUser` | Lista vacía si el titular no es paciente puro. `activo` se devuelve calculado con `estaVigente`: el cliente instalado elige `data.find(t => t.activo)` y, si no hay, crea uno nuevo (`gestion-acceso-dialog.component.ts`). El campo `url` se mantiene (D8). |
| `convex/accessTokens/actions.ts` · `sendByEmail` | Desestructura `{ token, url }` del resultado: con `null` (destinatario staff), `ConvexError` legible en vez de un `TypeError`. |
| `convex/users/actions.ts` · `createPatient` | D8: se sigue devolviendo `accessToken` cuando el usuario es paciente puro, exista o no la cuenta. Si es staff, no hay token: mover el envío del aviso de vinculación fuera del `if (accessToken)` para que el email salga igualmente, sin enlace. |
| `convex/pdf/actions.ts` · acuñado del enlace | El enlace pasa a ser opcional: si el paciente del plan es staff, el PDF se genera sin enlace en vez de lanzar. |
| `convex/**/*.vitest.ts` | Tests: no se puede emitir, listar ni consumir el enlace de un usuario con puesto de staff; un token de 31 días o con 10 usos no se consume y sale `activo: false`; `getOrCreateForUser` crea uno nuevo si el existente está agotado; `sendByEmail` a staff da error legible. |

## Reglas de esta sesión

- Ninguna migración ni borrado de tokens: todo se resuelve al validar y al listar.
- No cambian firmas ni formas de respuesta, salvo `accessToken` ausente para staff (el cliente ya lo trata como
  opcional en `add-paciente.component.ts`).

## Fuera de alcance

- Alta directa de Better-Auth, códigos de fisio y endurecimiento del envío del PDF (S04).
- Restringir QR y PDF en multiclínica (D8 lo descarta).
- `Math.random` en la generación de códigos (plan `rendimiento`).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.
- `/verify` + Playwright (lectura): ficha de un paciente que ya tenga enlace activo. No abrir «gestión de acceso» de
  un paciente sin enlace (crearía uno en producción) ni generar PDF.

## Hecho cuando

- [ ] Ningún usuario con puesto de staff puede tener, listar ni usar un enlace mágico.
- [ ] Todo enlace caduca a 30 días o 10 usos, incluidos los antiguos.
- [ ] `QA:` añadido al INDEX: QR de un paciente desde la ficha, envío del enlace por email y alta de un paciente nuevo con su enlace.
- [ ] Desplegado en Convex; repo en verde, commit y push.
