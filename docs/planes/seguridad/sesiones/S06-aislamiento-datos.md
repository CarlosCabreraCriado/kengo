# S06 · Aislamiento de datos

**Depende de:** S01

**Decisiones que aplica:** D2.

**Decisiones a confirmar:** D13 (⬜ Por defecto) — se confirma con AskUserQuestion antes de implementar.

## Objetivo

Un paciente deja de poder leer los datos personales de otros pacientes de su clínica, y un fisio deja de ver datos de
un paciente en una clínica a la que no pertenece cuando el cliente omite `clinicId`. Es la regla de aislamiento
estricto de `CLAUDE.md` aplicada donde hoy no se cumple.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/clinics/queries.ts` · `getMembers` | Con puesto de gestión: como hoy. Si quien llama es paciente: devolver solo el staff, proyectado a los campos que el cliente lee (`clinicas.service.ts`): `_id`, `firstName`, `lastName`, `avatar`, `puesto`, `isOwner` y, según D13, `email`, `emailVerified`, `telefono`, `numeroColegiado`. Nunca DNI, dirección, fecha de nacimiento ni `externalId`. |
| `convex/users/queries.ts` · `listPatientsByClinic` | Partir de las clínicas donde quien llama tiene gestión (`getManagedClinicIds`), no de `getUserClinicIds`. |
| `convex/assignments/queries.ts` · `listByClinic` | Exigir puesto de gestión y proyectar los usuarios a los campos que usa el cliente. |
| `convex/_helpers/patientAccess.ts` · `resolveAndAssertPacienteAndClinic` | Hoy devuelve `clinicId: undefined` cuando no llega. Pasa a devolver además `clinicIdsPermitidas`: la clínica pedida si llega; todas las del paciente si quien llama es el propio paciente; `getSharedClinicIdsForPaciente` (ya existe en este archivo) en otro caso. |
| Las 14 llamadas a ese helper (plans 4, sessions 5, executions 2, rollups 3) | Filtrar por `clinicIdsPermitidas`. Lista de partida, a completar con `grep`: `plans.listByPaciente`, `getActiveForPatientToday`, `getActiveAndFuture`, `getNextSessionForPatient` (`convex/plans/queries.ts`); `sessions.listByPaciente`, `listRecentByPaciente`, `getLastActivityByPaciente`, `getDayDetailByPaciente`, `getByPacienteAndDateWithExecutions` (`convex/sessions/queries.ts`); `executions.listByPacienteAndDate*`; `rollups.*`. |
| `convex/executions/queries.ts` · `listByPacienteInRange` | Aceptar `clinicId` opcional y aplicar la misma regla. |
| `convex/users/queries.ts` · `getById` | Proyección mínima cuando quien llama no es el propio usuario ni lo gestiona. |
| `convex/_helpers/patientAccess.test.ts` y `convex/**/*.vitest.ts` | Tests: paciente no recibe a otros pacientes; fisio de A sin `clinicId` no recibe planes ni sesiones del paciente en B; el paciente sin `clinicId` ve todo lo suyo. |

## Reglas de esta sesión

- No cambiar nombres de campos de respuesta que el cliente instalado lee; solo se omiten los sensibles para quien no
  debe verlos.
- Si las 14 llamadas no caben en la sesión, se hace primero el helper y las de planes y sesiones, se despliega, y el
  resto se anota en Notas del INDEX para terminar antes de S07.

## Fuera de alcance

- Paginación o límites de estos listados y `getPatientMetrics` (plan `rendimiento`).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.
- `/verify` + Playwright (lectura): lista de pacientes, ficha de paciente con plan y sesiones, «mi clínica» con el
  detalle de un miembro, y chat.

## Hecho cuando

- [ ] Ninguna query devuelve documentos `users` completos a un paciente.
- [ ] Sin `clinicId`, un fisio solo recibe datos de las clínicas que comparte con el paciente, en todas las llamadas.
- [ ] D13 confirmada o superada en el INDEX.
- [ ] `QA:` añadido al INDEX: entrar como paciente y ver «mi clínica», y como fisio la ficha de un paciente compartido con otra clínica.
- [ ] Desplegado en Convex; repo en verde, commit y push.
