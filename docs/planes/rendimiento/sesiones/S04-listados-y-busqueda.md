# S04 · Listados y búsqueda de pacientes

**Depende de:** —

**Decisiones que aplica:** D3.

**Requiere de otros planes:** reglas de aislamiento de `seguridad` S06.

## Objetivo

Los listados por paciente dejan de aceptar rangos y tamaños sin tope, y se corrige un fallo funcional: la búsqueda de
pacientes toma los 500 primeros resultados globales y filtra después por clínica, así que en cuanto haya más
coincidencias en otras clínicas, pacientes propios dejan de aparecer.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/users/queries.ts` · `listPatientsByClinic` con búsqueda | Filtrar por clínica dentro de la búsqueda (campo de filtro del índice de búsqueda, si el modelo lo permite) o partir de las membresías de la clínica y filtrar por texto en memoria con tope. Elegir según cómo esté definido el índice de búsqueda en `convex/schema.ts`. |
| `convex/sessions/queries.ts` · `listByPaciente`; `convex/executions/queries.ts` · `listByPacienteInRange` | Tope de rango (366 días) y de resultados; rango mayor → `ConvexError` legible. Comprobar antes qué rangos pide el cliente. |
| `convex/plans/queries.ts` · `getNextSessionForPatient` | Tope a `maxDaysLookahead` (60). |
| `convex/plans/queries.ts` · `listEnCursoPacientesInClinics` | Reducir el coste sin cambiar el resultado: la consulta evalúa «en curso hoy» en la zona horaria de cada paciente, así que el agregado `patientsWithActivePlanByClinic` solo sirve como prefiltro de candidatos, no como respuesta. |
| `apps/app/src/app/features/pacientes/pages/pacientes-list/pacientes-list.component.ts` · `cargarAsignaciones` | Cancelar la petición anterior cuando se relanza por una actualización reactiva (hoy pueden resolverse desordenadas). `idsClinicas` es siempre la clínica activa, así que no hay que iterar clínicas. |
| `convex/**/*.vitest.ts`, spec del componente | Tests: la búsqueda encuentra a un paciente propio habiendo más de 500 coincidencias en otras clínicas; un rango de más de 366 días se rechaza; `listEnCursoPacientesInClinics` devuelve lo mismo que antes, incluido un paciente en otra zona horaria. |

## Reglas de esta sesión

- Los topes no pueden rechazar lo que el cliente publicado pide hoy.

## Fuera de alcance

- Paginación de servidor de la lista de pacientes (hoy limitada a 200).
- Virtual scroll.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`, `npx tsc --noEmit -p apps/app/tsconfig.app.json`,
  tests de Karma.
- `/verify` + Playwright (lectura): lista de pacientes con búsqueda y ficha con historial.

## Hecho cuando

- [ ] La búsqueda de pacientes no depende del número de usuarios de otras clínicas (test).
- [ ] Ningún listado de la tabla acepta rangos o tamaños sin tope.
- [ ] Desplegado en Convex; repo en verde, commit y push.
