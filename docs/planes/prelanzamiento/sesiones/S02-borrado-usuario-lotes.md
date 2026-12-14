# S02 · Borrado de cuenta: usuario por lotes

**Depende de:** S01

**Decisiones que aplica:** D4.

**Decisiones a confirmar:** D11 (⬜ Por defecto) — se confirma con AskUserQuestion antes de implementar.

## Objetivo

El borrado de los datos del usuario deja de ser una única transacción: avanza por fases acotadas en segundo plano,
puede reanudarse si se interrumpe y, mientras dura, la cuenta no puede usarse ni volver a registrarse. La purga de
las clínicas de las que es propietario único sigue llamando al código actual (se trocea en S03).

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/schema.ts` · tabla nueva `accountDeletions` | `userId`, `email`, `fase`, `cursor` opcional, `clinicasAPurgar`, `iniciadoEn`, `ultimoAvanceEn`, `terminadoEn` opcional, `error` opcional. Índices `by_userId`, `by_email`. |
| `convex/migrations/deleteUserByEmailMutation.ts` · `collectAndDeleteConvex` | Convertir en una máquina de fases; cada fase es una `internalMutation` (con triggers) que procesa como máximo ~200 documentos, guarda el cursor en `accountDeletions` y se reprograma con `ctx.scheduler.runAfter(0, …)`. Orden: membresías y asignaciones → tokens, códigos y push → conversaciones y mensajes → sesiones y ejecuciones propias → planes propios como paciente y reasignación de los que creó (S01) → clínicas a purgar (llamando al `_purgeClinic` actual, una clínica por paso) → fila `users`. |
| `convex/users/deletionActions.ts` · `deleteMyAccount`, `purgeUser` | `deleteMyAccount`: cancelar Stripe como hoy → crear `accountDeletions` → programar la primera fase → responder con la misma forma que hoy. El final no puede ser una mutación: al terminar la última fase se programa la acción Node `purgeUser` (usuario de Better-Auth y avatar en R2), que marca `terminadoEn`. |
| `convex/_helpers/permissions.ts` · `getAuthenticatedUser`; `convex/auth.ts` · trigger `onCreate` | D11: con un `accountDeletions` abierto para el usuario, `getAuthenticatedUser` lanza «cuenta en proceso de eliminación»; el alta con un email que tiene un borrado abierto se rechaza. |
| `convex/crons.ts` | Cron cada hora: reanuda los `accountDeletions` sin `terminadoEn` cuyo `ultimoAvanceEn` tenga más de 30 minutos; tras 5 reanudaciones fallidas, registra el error y no insiste. |
| `convex/**/*.vitest.ts` | Tests con `t.finishAllScheduledFunctions`: un usuario con más documentos que el tamaño de lote queda borrado del todo; una fase que falla se reanuda desde su cursor sin duplicar ni saltarse nada; durante el borrado `getAuthenticatedUser` rechaza; el email no se puede re-registrar. La acción `"use node"` no se prueba en edge-runtime: se prueba la orquestación de mutaciones y se sustituye la acción final. |

## Reglas de esta sesión

- Cada fase es idempotente: reejecutarla tras un fallo no rompe nada.
- La respuesta de `deleteMyAccount` al cliente instalado no cambia de forma.
- No ejecutar ningún borrado contra producción.

## Fuera de alcance

- Trocear la purga de una clínica (S03).
- Cambios en la UI del perfil.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.
- `/verify` (lectura): el perfil sigue mostrando la opción de eliminar cuenta (sin confirmarla).

## Hecho cuando

- [ ] Ninguna fase del borrado del usuario procesa un conjunto sin límite.
- [ ] El borrado se reanuda solo tras una interrupción (test).
- [ ] D11 confirmada o superada en el INDEX.
- [ ] `QA:` añadido al INDEX: borrar una cuenta de prueba de paciente y otra de fisio desde un dispositivo, y comprobar que no se puede volver a entrar.
- [ ] Desplegado en Convex; repo en verde, commit y push.
