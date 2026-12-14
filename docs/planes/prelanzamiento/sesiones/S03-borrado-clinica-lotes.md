# S03 · Borrado de cuenta: clínica por lotes

**Depende de:** S02

**Decisiones que aplica:** D4.

## Objetivo

La purga de una clínica entera —lo que ocurre cuando se borra su propietario único— deja de ejecutarse en una sola
transacción. Es el caso que antes fallará por tamaño: una clínica real tiene miles de ejecuciones y mensajes, y es
justo el que Apple puede probar con la cuenta de revisión.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/migrations/deleteClinicCascade.ts` · `_purgeClinic`, `borrarPorIndice`, `borrarPlanesYEjercicios`, `borrarSesionesYEjecuciones`, `borrarConversacionesYMensajes`, `borrarRutinasYEjercicios` | Versión por pasos: `purgeClinicStep(clinicId, fase, cursor)` procesa ~200 documentos de una fase y devuelve la fase y el cursor siguientes, o «terminado». Las fases recorren las mismas tablas y en el mismo orden que hoy, más las añadidas en S01; el documento `clinics` se borra el último. |
| mismo archivo · `run` (uso manual de soporte) | Pasa a programar los pasos en lugar de llamar a `_purgeClinic` de una vez. `inspect` no cambia. |
| `convex/migrations/deleteUserByEmailMutation.ts` · fase «clínicas a purgar» de S02 | Usar `purgeClinicStep`, guardando fase y cursor de la clínica en curso dentro de `accountDeletions`. |
| `convex/users/deletionInternal.ts` · `purgeClinicForAccountDeletion` | Adaptar o retirar según quede sin uso. Desde S02 la fase `clinicas` de `convex/users/deletionPhases.ts` llama a `purgarClinicaDelPropietario` (una clínica por invocación, antes que el resto de fases): es ahí donde se trocea. |
| `convex/**/*.vitest.ts` | Tests: una clínica con más documentos que el lote en varias tablas queda vacía y sin documento `clinics`; los agregados de esa clínica quedan a cero; interrumpir a mitad y reanudar termina bien; otra clínica del mismo propietario con más miembros no se toca. |
| `convex/migrations/inspectHuerfanosClinica.ts` (nuevo, `internalQuery`) | Lista `clinicMetricsSnapshot` y namespaces de `plansByClinicActive` cuya clínica ya no existe (restos de purgas antiguas sin triggers). La lanza el usuario; la reparación, si hace falta, se anota como pendiente. |

## Reglas de esta sesión

- Mientras una clínica se purga, sus miembros restantes (pacientes) pueden seguir entrando a otras clínicas: no
  bloquear usuarios, solo la clínica.
- Ningún borrado contra producción.

## Fuera de alcance

- Borrado de clínica como función de producto para el propietario.
- Reparar huérfanos antiguos.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.

## Hecho cuando

- [ ] Ninguna parte de la purga de una clínica procesa un conjunto sin límite.
- [ ] El borrado de un propietario único con una clínica grande termina (test con datos sintéticos).
- [ ] `QA:` añadido al INDEX: borrar desde un dispositivo una cuenta de prueba propietaria de una clínica de pruebas con datos.
- [ ] Desplegado en Convex; repo en verde, commit y push.
