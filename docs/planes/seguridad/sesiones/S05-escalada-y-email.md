# S05 · Escalada de privilegios y email

**Depende de:** S01

**Decisiones que aplica:** D2, D7.

## Objetivo

Un fisio deja de poder concederse el puesto de admin, degradar al propietario o cambiar datos de identidad del staff,
y el email deja de poder cambiarse sin verificación. Hoy `updatePatient` reconcilia membresías con cualquier puesto y
`updateProfile` escribe el email sin comprobar nada.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/users/mutations.ts` · `updatePatient` | (1) Rechazar `patientId === fisio._id`. (2) Rechazar si el destinatario tiene puesto `fisio`/`admin` en alguna clínica (el acceso por `tambienEsPaciente` no autoriza a editar staff). (3) `clinicMemberships`: el cliente no lo envía nunca; aceptar solo `puesto: "paciente"` y devolver `ConvexError` con los otros dos literales, que se conservan en el validador. (4) Las bajas de membresía pasan por `cascadeRemovePatient` (`convex/clinicMemberships/mutations.ts`; hoy no se exporta: extraerla a `convex/_helpers/` y reutilizarla desde ambos sitios). (5) `email`: ver fila siguiente. |
| mismo archivo · regla de email en `updatePatient` | El cliente reenvía siempre el email actual: si no cambia tras normalizar, se ignora sin error. Si cambia: solo permitido cuando el paciente está pendiente de activar (`externalId` con prefijo `pending-`) y ningún otro `users` tiene ese email (`by_email`, excluyendo al propio). Al corregirlo, actualizar también `externalId = pending-<email nuevo>`, `searchableText` y el email del código de acceso nominal del paciente (`convex/accessCodes/mutations.ts`). Si la cuenta está activa y el email cambia: `ConvexError` legible. |
| `convex/users/mutations.ts` · `updateProfile` | Ignorar `args.email` (el argumento se mantiene: el cliente instalado lo reenvía siempre). |
| `convex/assignments/mutations.ts` · `assign` | Validar, como `bulkAssign`, que paciente y responsable son miembros de la clínica con el puesto adecuado y que quien llama tiene gestión en ella. |
| `apps/app/src/app/features/perfil/pages/perfil/perfil/perfil.component.{ts,html}` | Email de solo lectura con texto de ayuda («Para cambiar tu email escribe a soporte»). |
| `apps/app/src/app/features/pacientes/components/add-paciente/add-paciente.component.{ts,html}` (edición) | Email editable solo si el paciente está pendiente. Ocultar la edición cuando el «paciente» es un miembro del staff con `tambienEsPaciente`. |
| `convex/**/*.vitest.ts` | Tests: fisio no puede hacerse admin; no puede editar al propietario; reenviar el mismo email no falla; email de cuenta activa no cambia; email duplicado se rechaza; corregir el de un pendiente actualiza `externalId`; `assign` con usuario ajeno a la clínica se rechaza. |

## Reglas de esta sesión

- La gestión de puestos de staff sigue siendo exclusiva de `clinicMemberships.add` / `promoteToAdmin` / `expel`.
- No tocar el email en Better-Auth.

## Fuera de alcance

- Flujo de cambio de email con verificación (D7).
- Reparar emails duplicados que ya existan: si se sospechan, `internalQuery` de inspección y pendiente del usuario.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`, `npx tsc --noEmit -p apps/app/tsconfig.app.json`,
  tests de Karma.
- `/verify` + Playwright (lectura): el perfil muestra el email no editable; el formulario de edición de un paciente
  abre sin errores (sin guardar).

## Hecho cuando

- [ ] `updatePatient` no crea ni borra membresías de staff ni edita a un miembro del staff.
- [ ] El email solo cambia para pacientes pendientes, sin duplicar, y las apps instaladas siguen pudiendo guardar.
- [ ] `assign` valida membresías.
- [ ] `QA:` añadido al INDEX: editar nombre y teléfono de un paciente activo y corregir el email de uno pendiente.
- [ ] Desplegado en Convex; repo en verde, commit y push.
