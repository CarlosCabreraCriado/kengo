# Seguridad del backend · Arquitectura

Referencia viva de las reglas de autorización del backend Convex, cierre del plan [`INDEX.md`](INDEX.md) (S01-S07,
2026-12-14 → 2026-12-14). Los símbolos citados se han comprobado contra HEAD `538dee6b` (2026-12-14). Documentos
vecinos: `CLAUDE.md` (sección Multiclínica), [`../prelanzamiento/INDEX.md`](../prelanzamiento/INDEX.md).

**Idea en una línea**: toda función pública resuelve primero quién llama y valida con un `assertCanAccess*` que puede
tocar el recurso; las credenciales (contraseña, enlace mágico, revinculación) solo las obtiene su titular, y cada
regla tiene un test `convex-test` que falla si se rompe.

## Flujo

- **Establecer contraseña** — `POST /api/auth/convex-set-password` (`convex/http.ts`): exige
  `Authorization: Bearer <JWT de Convex>`; el email sale de `ctx.auth.getUserIdentity()` y el `email` del cuerpo se
  ignora. Sin token → 401. El cliente web envía el token desde `auth.service.ts` y `perfil.component.ts` (D5).
- **Enlace mágico** — `accessTokens.mutations.create` / `getOrCreateForUser` (acuñación) y `validateAndConsume`
  (uso). Solo para pacientes puros (`esPacientePuro`, D6): con staff `create` lanza `ENLACE_SOLO_PACIENTES` y
  `getOrCreateForUser` devuelve `null` (el alta y el PDF siguen sin enlace). Vigencia en
  `convex/_helpers/accessTokenVigencia.ts`: `DIAS_VIGENCIA_MAX = 30`, `USOS_MAX = 10`, también para los tokens ya
  emitidos, resuelto al validar y al listar con `motivoNoVigente` / `estaVigente` (D9, sin migración).
- **Revinculación de un paciente pendiente** — una fila `users` con `externalId = pending-<email>` solo se enlaza a
  un usuario nuevo de Better-Auth si hay un permiso en la tabla `relinkGrants` (`convex/schema.ts`). Lo escribe
  `auth.mutations.grantRelink`, llamado solo desde `/api/auth/consume-access-token` y
  `/api/auth/convex-reset-password`; el trigger `onCreate` de `convex/auth.ts` lo consume o, sin permiso, lanza
  `PENDING_REQUIRES_GRANT` (D12). Un alta directa en `/api/auth/sign-up/email` con ese email se rechaza.

## Módulos

| Módulo · símbolo | Responsabilidad |
| ---------------- | --------------- |
| `convex/_helpers/authorization.ts` · `assertCanAccessClinic`, `assertCanAccessPaciente`, `assertCanAccessPlan`, `assertCanAccessSession`, `assertCanAccessRoutine`, `assertCanManagePlan`, `assertCanManageRoutine` | Punto único de autorización por recurso. |
| `convex/_helpers/authorization.ts` · `esPacientePuro` | `true` si el usuario no tiene puesto fisio/admin en ninguna clínica (`tambienEsPaciente` sigue siendo staff). |
| `convex/_helpers/patientAccess.ts` · `resolveAndAssertPacienteAndClinic` | Devuelve `{pacienteId, clinicId, clinicIdsPermitidas}`. Sin `clinicId`: el propio paciente ve todo (`null`); un fisio solo las clínicas que comparte con el paciente (S06). Filtrar con `clinicaPermitida` y `loadPlanesPermitidos`. |
| `convex/_helpers/accessTokenVigencia.ts` | Caducidad y límite de usos de los enlaces mágicos. |
| `convex/auth/mutations.ts` · `grantRelink` + `convex/auth.ts` `onCreate` | Permisos de revinculación (D12). |
| `convex/users/mutations.ts` · `updatePatient` | Solo edita pacientes: nunca a sí mismo ni a staff; solo reconcilia membresías `paciente`; el email solo se corrige en un pendiente y sin colisión (`EMAIL_NO_EDITABLE`, `EMAIL_EN_USO`). |
| `convex/users/mutations.ts` · `updateProfile` | Acepta `email` por compatibilidad con las apps instaladas y lo ignora (D7). |
| `convex/clinics/queries.ts` · `getMembers` | Con gestión: documento completo. Como paciente: solo el staff y su contacto profesional (nombre, avatar, email, teléfono, colegiado; D13). |
| `convex/users/queries.ts` · `listPatientsByClinic` | Solo clínicas que quien llama gestiona (`getManagedClinicIds`); un paciente no lista a otros pacientes. |
| `convex/test.setup.ts` · `crearT`, `comoUsuario`, `crearUsuario`, `crearPacientePendiente`, `crearClinica`, `crearMembresia` | Arnés `convex-test` con todos los componentes montados. |

## Flags y variables de entorno

El plan no añadió variables de producción. `vitest.convex.config.ts` define valores locales (`SITE_URL`, `APP_URL`,
`CONVEX_SITE_URL`, `BETTER_AUTH_SECRET`) solo para montar Better-Auth en los tests; nunca los de producción.

## Reglas y permisos

- Toda query/mutation pública que reciba un id valida acceso con un `assertCanAccess*` (o
  `resolveAndAssertPacienteAndClinic`) antes de leer. Ninguna función pública sin `getAuthenticatedUser`.
- Un fisio nunca ve datos de una clínica donde no es miembro, aunque el cliente no envíe `clinicId`.
- Enlaces mágicos y QR: cualquier fisio que gestione a un paciente puro puede verlos (D8); nunca para staff.
- El email de una cuenta activa no se cambia (D7); no existe flujo de cambio verificado.
- Puestos de staff solo vía `clinicMemberships.add/promoteToAdmin/expel*`, nunca vía `updatePatient`.
- Compatibilidad: las apps nativas instaladas no se actualizan con el push; al endurecer una función se mantienen
  firma y forma de respuesta y solo cambia la autorización.

## Telemetría y verificación

- `npm run test:convex` = `vitest run --config vitest.convex.config.ts` + `tsc -p convex/tsconfig.vitest.json`.
  Los tests de vitest llevan sufijo `.vitest.ts` (los `*.test.ts` son helpers puros lanzados con `npx tsx`).
- CI: `.github/workflows/tests.yml` lo ejecuta en cada push y PR a `master` (D10), sin secretos.
- Escribir un test: `const t = crearT();` → fábricas → `comoUsuario(t, user).query(api.x.y, args)` y
  `expect(...).rejects`. Ejemplos: `convex/users/updatePatient.vitest.ts`, `convex/clinics/getMembers.vitest.ts`.
- Componente nuevo en `convex/convex.config.ts`: registrarlo también en `crearT` (`t.registerComponent` o el
  `register` del paquete de test) o los tests que lo toquen fallan.

## Trampas

- `convex-test` está clavado a 0.0.54: las versiones posteriores exigen convex ≥ 1.43.
- `updatePatient` usa `mutationWithTriggers`: la cascada de membresías cierra planes y los triggers de agregados
  deben correr.
- Una fila `pending-*` con dos `users` del mismo email rompe los `.unique()` sobre `by_email`: por eso el trigger
  lanza en vez de insertar.
- Nunca `npx convex codegen`/`dev` para typechear: despliegan a producción. Usar `npx tsc -p convex/tsconfig.json`.

## Deuda conocida

- Impersonación (`SoporteGuard`): solo se bloqueará el borrado de cuenta (plan `prelanzamiento`); el resto es riesgo
  aceptado (D11).
- `updatePatient` sin `clinicId` sigue con el chequeo «cualquier suscripción activa» del fisio (deuda transitoria).
- `plans.clinicId` sigue opcional en schema (planes legados).

## QA manual (usuario)

Hecha y correcta el 2026-12-14: establecer y cambiar contraseña en la web; pantallas de códigos, lista de pacientes
y ficha con enlace activo; QR, envío por email y alta con enlace; activación en la app instalada por enlace mágico y
por recuperación, PDF por descarga y por email; edición de paciente activo/pendiente y perfil con email bloqueado;
«mi clínica» como paciente y ficha de paciente compartido como fisio. Aviso a las clínicas enviado.

## Seguimiento y pendientes

Ninguno.
