# S01 · Borrado de cuenta: reglas correctas

**Depende de:** —

**Decisiones que aplica:** D4, D5.

## Objetivo

Sin cambiar todavía la mecánica (sigue siendo un único flujo), el borrado de cuenta deja de destruir planes de
pacientes de clínicas que siguen activas, mantiene coherentes los agregados, deja de leer tablas enteras y no puede
lanzarse durante una impersonación. Es la parte que corrige datos; el paso a lotes es de S02 y S03.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/migrations/deleteUserByEmailMutation.ts` · `collectAndDeleteConvex`, bloque de planes con `fisioId === userId` | D4: para cada plan cuya clínica (`plan.clinicId`) sigue existiendo tras el borrado, no borrar: reasignar `fisioId` al propietario de esa clínica. Solo se borran planes de clínicas que se purgan enteras. |
| mismo archivo · bajas de membresías de staff | Tras quitar un puesto `fisio`/`admin`, programar `internal.billing.internal.syncQuantityFromMemberships` para esa clínica. |
| mismo archivo · escaneos completos de `clinics`, `patientMetricsSnapshot`, `physioAlerts`, `accessTokens`, `accessCodes` | Sustituir por lecturas con índice; añadir a `convex/schema.ts` los índices que falten (solo añadir, nunca quitar). |
| `convex/migrations/deleteUserByEmailMutation.ts`, `convex/users/deletionInternal.ts`, `convex/migrations/deleteClinicCascade.ts` · `internalMutation` | Importarlo de `convex/_helpers/mutationWithTriggers.ts`, para que borrar `sessions`, `plans` y `exerciseExecutions` actualice `sessionsByClinic`, `plansByClinicActive`, `executionsByPacienteDolor` y el resto de agregados. |
| `convex/migrations/deleteClinicCascade.ts` · `_purgeClinic` | Añadir a la cascada `clinicPaymentMethods`, `weeklyPatientRollup` / `monthlyPatientRollup` de la clínica y el agregado `patientsWithActivePlanByClinic`. |
| `convex/users/deletionActions.ts` · `deleteMyAccount` | D5: rechazar si la sesión es de impersonación. `impersonatedBy` vive en la fila de sesión de Better-Auth, no en la identidad de Convex: leerlo con la API de Better-Auth (`createAuth(ctx)` + `getSession`) o con una `internalQuery` sobre el componente `betterAuth`; localizar cómo lo lee hoy el cliente o `SoporteGuard` para reutilizarlo. |
| `convex/**/*.vitest.ts` | Tests sobre las mutaciones internas (no sobre la acción `"use node"`): borrar un fisio no propietario conserva sus planes con `fisioId` del propietario; borrar al propietario único purga la clínica; tras el borrado los agregados de la clínica quedan coherentes; no queda ningún documento de las tablas añadidas a la cascada. |

## Reglas de esta sesión

- `consents` y `clinicOwnershipAudit` no se borran: son prueba de consentimiento y auditoría. Dejarlo comentado.
- No ejecutar ningún borrado contra producción.
- Si los datos de producción ya tienen huérfanos de borrados antiguos, escribir una `internalQuery` de inspección y
  dejar la reparación como pendiente del usuario.

## Fuera de alcance

- Partir el borrado en lotes (S02, S03).
- La cascada al salir de una clínica (`clinicMemberships.remove`), que ya funciona.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.

## Hecho cuando

- [ ] Los planes de clínicas vivas sobreviven al borrado de su fisio.
- [ ] Ningún escaneo de tabla completa en el flujo de borrado.
- [ ] Agregados coherentes tras un borrado (test).
- [ ] El borrado se rechaza en impersonación.
- [ ] Desplegado en Convex; repo en verde, commit y push.
