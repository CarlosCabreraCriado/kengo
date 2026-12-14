# S04 · Altas, códigos de fisio y PDF

**Depende de:** S01, S03

**Decisiones que aplica:** D2.

**Decisiones a confirmar:** D12 (⬜ Por defecto) — se confirma con AskUserQuestion antes de implementar.

## Objetivo

Registrarse con el email de un paciente que aún no ha activado su cuenta deja de permitir ocupar esa cuenta y sus
datos clínicos; los códigos de invitación de fisio pasan a ir ligados a un email; y el PDF del plan, que lleva un
enlace de acceso, deja de poder enviarse a una dirección cualquiera.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/schema.ts` · tabla nueva `relinkGrants` | `email`, `expiraEn`; índice `by_email`. |
| `convex/auth.ts` · trigger `onCreate` de usuario | D12: hoy revincula cualquier alta con la fila `pending-<email>` y no puede distinguir el origen (solo recibe `doc`). Pasa a exigir y consumir un permiso vigente de `relinkGrants`. **Sin permiso debe lanzar** (como el `EMAIL_ALREADY_LINKED` que ya existe en este trigger), nunca insertar un segundo `users` con el mismo email: rompería todos los `.unique()` sobre `by_email`. |
| `convex/http.ts` · `consume-access-token` y el reset de contraseña | Son los dos únicos flujos propios que acaban creando el usuario de Better-Auth de una fila pendiente (`register` corta antes con `emailExists` y `accessCodes` no crea usuarios de Better-Auth). Cada uno escribe el permiso antes de llamar a `auth.api`. Ojo: `signInMagicLink` no crea el usuario; lo crea `/magic-link/verify`, que el cliente llama después y que caduca a los 5 minutos (`convex/auth.ts`): el permiso dura 10 minutos. Corregir el comentario de `convex-set-password` que afirma lo contrario. |
| `convex/users/actions.ts` · `createPatient` | Eliminar la rama de alta con contraseña si se confirma inalcanzable. |
| `convex/accessCodes/mutations.ts` · creación de códigos tipo `fisioterapeuta` | Email obligatorio, como en los de paciente. Comprobar antes si el cliente instalado crea códigos de fisio sin email; si lo hace, mantener la firma y devolver un `ConvexError` legible, y ajustar el formulario del cliente. |
| `convex/pdf/actions.ts` · envío por email y blob | Enviar solo al email del paciente, ignorando un `email` distinto (la app instalada mostrará «enviado a X» aunque llegue al paciente: aceptado). Borrar el blob de `_storage` tras enviarlo y programar su borrado a los pocos minutos de servir la descarga. |
| `convex/pdf/internal.ts` · autorización | Validar contra `plan.clinicId` con `assertCanAccessPlan`, no contra las clínicas del fisio del plan. |
| `convex/**/*.vitest.ts` | Tests: alta cruda con email de paciente pendiente → error y no hay segundo `users`; con permiso, revincula; permiso caducado → error; código de fisio sin email → error; fisio de otra clínica no puede generar el PDF. |

## Reglas de esta sesión

- La activación legítima de un paciente (enlace mágico o recuperación de contraseña) debe seguir funcionando en las
  apps instaladas: probarla en test de punta a punta contra el trigger.
- Sin migraciones.

## Fuera de alcance

- Verificación de email en el alta (`requireEmailVerification`).
- Cambios de UI más allá del formulario de códigos de fisio.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`; si se toca el formulario,
  `npx tsc --noEmit -p apps/app/tsconfig.app.json` y tests de Karma.

## Hecho cuando

- [ ] El alta directa no ocupa cuentas pendientes ni duplica usuarios; D12 confirmada o superada en el INDEX.
- [ ] Los códigos de fisio exigen email.
- [ ] El PDF solo va al paciente y valida la clínica del plan.
- [ ] `QA:` añadido al INDEX: activar una cuenta de paciente nueva por enlace mágico y otra por recuperación de contraseña; PDF de un plan por descarga y por email.
- [ ] Desplegado en Convex; repo en verde, commit y push.
