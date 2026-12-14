# Seguridad del backend · Índice de sesiones

Plan en **7 sesiones**, abierto el 2026-12-14 tras una auditoría del backend Convex y grilling con el usuario.
Objetivo: cerrar en producción las vías de toma de cuenta, escalada de privilegios y fuga de datos entre pacientes y
clínicas, y dejar una batería de tests de autorización que impida que vuelvan. No depende de publicar ninguna app.
**Este archivo es la ÚNICA memoria entre sesiones**. Se actualiza solo según las reglas del final.

- Detalle de cada sesión: [`sesiones/`](sesiones/).
- Para avanzar: `/planes:sesion seguridad` (una sesión por invocación, en una conversación nueva).
- Referencias vivas: `CLAUDE.md` (sección Multiclínica), `convex/aggregates/README.md`. Planes siguientes
  (aparcados): [`../prelanzamiento/INDEX.md`](../prelanzamiento/INDEX.md), [`../rendimiento/INDEX.md`](../rendimiento/INDEX.md).

## Contexto mínimo (fijo, no crece)

- **Estado de partida** (HEAD `f85e908a`, 2026-12-14): `POST /api/auth/convex-set-password` (`convex/http.ts`)
  cambia la contraseña de cualquier email sin credencial; el cliente lo llama con `fetch` plano y cuerpo
  `{email, password}` desde `auth.service.ts` y `perfil.component.ts`. `accessTokens.queries.listByUser` solo exige
  sesión; `accessCodes.queries.listByClinic` no exige nada. `users.mutations.updatePatient` admite cualquier puesto
  y `updateProfile` escribe el email. Los tokens de acceso se crean sin caducidad ni límite de usos.
  `resolveAndAssertPacienteAndClinic` (`convex/_helpers/patientAccess.ts`) devuelve `clinicId: undefined` cuando el
  cliente no lo envía. El backend tiene 24 `*.test.ts` de helpers puros lanzados con `npx tsx`; no existe
  `convex-test`, ni `npm run test:convex`, ni CI de tests. `convex/convex.config.ts` monta los componentes
  `betterAuth` (instalación local en `convex/betterAuth`), `stripe`, diez instancias de `aggregate` y `migrations`.
- **Invariantes heredados**: reglas de multiclínica de `CLAUDE.md`; `npx convex ...` siempre desde la raíz; nunca
  `npx convex codegen` ni `npx convex dev` (despliegan a producción); no eliminar `firebase` de la raíz.
- **Fuera de alcance**: guardas de impersonación más allá del borrado de cuenta (D11); flujo de cambio de email
  verificado (D7); borrado de cuenta, crons, cliente y release (plan `prelanzamiento`); rendimiento y validaciones
  menores (plan `rendimiento`).

## Ejecución

- **Rama**: `master`. Una sesión = mínimo un commit, con el código y este INDEX juntos, y `git push` al terminar en
  verde.
- **Commit**: `/commit`: `<tipo>(<scope>): <descripción en español> (SXX)`. Trailers de atribución: no. **El árbol
  tiene cambios previos sin commit** en `apps/app/ios/**` y en cinco docs de `docs/` (los recoge el plan
  `prelanzamiento`): cada sesión añade al commit solo los archivos que ha tocado, nunca `git add -A`.
- **Verificación de cada sesión**: `npx tsc -p convex/tsconfig.json --noEmit` y `npm run test:convex` (existe desde
  S01); si toca `apps/app/`: `npx tsc --noEmit -p apps/app/tsconfig.app.json`,
  `npx nx test app --watch=false --browsers=ChromeHeadless`, `npm run check:perf` y `npx eslint <rutas tocadas>`
  (hay ~99 errores de lint preexistentes: no se usa `nx lint`). La skill `/verify` solo arranca la app para
  navegarla; no sustituye a lo anterior. Ninguna sesión se completa con errores nuevos.
- **Codegen / deploy**: lo lanza Claude con `npm run convex:deploy` desde la raíz, una vez pasa la verificación.
  Tras el deploy, la sesión comprueba contra producción que el agujero queda cerrado con llamadas de solo lectura o
  que deban ser rechazadas. La web se redespliega sola en Railway con el push.
- **Lecturas obligatorias en cada sesión**: `CLAUDE.md` raíz (sección Multiclínica) y, si toca `apps/app/`,
  `apps/app/CLAUDE.md`.
- **Qué manda en cada ámbito**: el doc de sesión, en el alcance; este INDEX, en las decisiones; `CLAUDE.md`, en
  arquitectura y reglas de código.
- **Invariantes del plan**: antes de endurecer una función, buscar cómo la llama `apps/app/src`; las apps nativas
  1.2.1/1.2.2 instaladas no se actualizan con el push, así que se mantiene la firma de argumentos y la forma de la
  respuesta y solo cambia la autorización (única excepción aceptada: D5). Cada agujero cerrado lleva su test de
  regresión. Ninguna sesión ejecuta migraciones ni escribe sobre datos reales de producción.
- **Gates**: cualquier reparación de datos que una sesión necesite se escribe como `internalMutation` con modo de
  inspección y la lanza el usuario.
- **Lo lanza el usuario**: migraciones y reparaciones de datos; QA en dispositivo.
- **QA manual**: al final del plan.
- **QA autónomo**: sí, sin escribir datos reales: tests `convex-test` en memoria; tras el deploy, llamadas de solo lectura o que deban ser rechazadas contra producción; cliente con la skill `/verify` y Playwright limitado a navegación y lectura (las credenciales de prueba son un fisio real de la clínica Kengo; no abrir «gestión de acceso» de un paciente sin enlace activo, porque crea uno).
- **Planes de sesión**: aceptar automáticamente.
- **Idioma de los docs**: español.

## Decisiones

| #   | Tema                                | Estado         | Resolución (1 línea)                                                                                                                                                                 |
| --- | ----------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | Estructura                          | ✅ Resuelta    | Tres planes encadenados: `seguridad` → `prelanzamiento` → `rendimiento` — usuario 2026-12-14                                                                                         |
| D2  | Despliegue                          | ✅ Resuelta    | Cada sesión despliega Convex en cuanto pasa la verificación; lo lanza Claude; migraciones y purgas, el usuario — usuario 2026-12-14                                                  |
| D3  | Tests                               | ✅ Resuelta    | `convex-test` + vitest con `npm run test:convex`; un test de regresión por agujero — usuario 2026-12-14                                                                              |
| D4  | Convenciones y autonomía            | ✅ Resuelta    | `master`, `/commit` sin atribución con `(SXX)`, push por sesión, QA manual al final, planes de sesión automáticos, QA autónomo sin escribir datos reales — usuario 2026-12-14        |
| D5  | `convex-set-password`               | ✅ Resuelta    | Cierre total: exige el token de sesión y toma el email de la identidad; en las nativas instaladas «establecer» y «cambiar contraseña» dejan de funcionar hasta que actualicen — usuario 2026-12-14 |
| D6  | Quién puede tener enlace mágico     | ✅ Resuelta    | Solo pacientes puros (sin puesto fisio/admin en ninguna clínica); nunca staff — usuario 2026-12-14                                                                                   |
| D7  | Cambio de email                     | ✅ Resuelta    | Bloqueado; el fisio solo corrige el de un paciente pendiente de activar, comprobando unicidad — usuario 2026-12-14                                                                   |
| D8  | QR y PDF en multiclínica            | ✅ Resuelta    | Cualquier fisio que gestione a un paciente puro puede ver su QR y su PDF con enlace, y el alta devuelve el enlace aunque la cuenta ya existiera, siempre que sea paciente puro — usuario 2026-12-14 |
| D9  | Caducidad de enlaces                | ✅ Resuelta    | 30 días y 10 usos, también para los ya emitidos (contando desde su creación) — usuario 2026-12-14                                                                                    |
| D10 | Tests en CI                         | ✅ Resuelta    | Workflow que ejecuta `npm run test:convex` en cada push a `master`, creado en S01 — Claude, por la revisión adversarial 2026-12-14                                                   |
| D11 | Impersonación                       | ✅ Resuelta    | Solo se bloquea el borrado de cuenta (plan `prelanzamiento`); el resto es riesgo aceptado — usuario 2026-12-14                                                                       |
| D12 | Alta directa de Better-Auth         | ✅ Resuelta    | El trigger `onCreate` solo revincula una fila `pending-<email>` si existe un permiso en `relinkGrants`, sin caducidad y consumido al usarse, escrito por el enlace mágico o el reset de contraseña; sin permiso lanza — usuario 2026-12-14 |
| D13 | Datos del staff visibles al paciente | ✅ Resuelta    | El paciente ve del staff de su clínica nombre, avatar, email, teléfono y número de colegiado (contacto profesional); nada de otros pacientes ni datos personales — usuario 2026-12-14 |

Estados: `✅ Resuelta` · `⬜ Abierta` · `⬜ Por defecto` (propuesta pendiente de confirmar en la sesión que la aplica)
· `✅ Superada` (indicar «La sustituye Dn»). Toda resolución termina con quién y cuándo (`— usuario 2026-10-05`,
`— análisis`, `— handoff`, `— Claude, validado por <evidencia> <fecha>`). Las filas solo se añaden; nunca se
reescribe una resuelta: se supera con otra.

## Estado de sesiones

| #   | Sesión                                                                         | Depende de | Estado       | Notas |
| --- | ------------------------------------------------------------------------------ | ---------- | ------------ | ----- |
| S01 | [Infraestructura de tests de backend](sesiones/S01-infra-tests.md)             | —          | ✅ Completada · 2026-12-14 | `convex-test` clavado a 0.0.54: las posteriores exigen convex ≥ 1.43 (instalado 1.40) |
| S02 | [Endpoints sin autenticación](sesiones/S02-endpoints-sin-autenticacion.md)     | S01        | ✅ Completada · 2026-12-14 | Desplegado en dos commits (web+CORS, luego Convex) para respetar el orden de los tres pasos |
| S03 | [Enlaces mágicos: quién y hasta cuándo](sesiones/S03-enlaces-magicos.md)       | S01        | ✅ Completada · 2026-12-14 | El aviso de vinculación a un usuario staff enlaza al login en vez de omitirse; el PDF de un staff sale sin QR |
| S04 | [Altas, códigos de fisio y PDF](sesiones/S04-altas-y-pdf.md)                   | S01, S03   | ✅ Completada · 2026-12-14 | D12 sin caducidad (elección del usuario); la rama de alta con contraseña de `createPatient` era inalcanzable y se eliminó; el email de los códigos se valida antes que la suscripción |
| S05 | [Escalada de privilegios y email](sesiones/S05-escalada-y-email.md)            | S01        | ✅ Completada · 2026-12-14 | `getById` añade `esEquipo` y el cliente deriva `pendienteActivacion` de `externalId` para decidir qué se edita; `updatePatient` usa `mutationWithTriggers` porque la cascada cierra planes |
| S06 | [Aislamiento de datos](sesiones/S06-aislamiento-datos.md)                      | S01        | ✅ Completada · 2026-12-14 | `users.getById` sin cambio: ya lanzaba si quien llama no es el usuario ni lo gestiona; `getFisioResponsable` también se cierra (un paciente solo pide el suyo); con una sola clínica compartida el helper la devuelve como `clinicId` |
| S07 | [Cierre del plan](sesiones/S07-cierre.md)                                      | S01–S06    | ⬜ Pendiente |       |

Estados: `⬜ Pendiente` · `🔄 En curso · YYYY-MM-DD` (se marca AL EMPEZAR, por si la sesión se interrumpe) ·
`✅ Completada · YYYY-MM-DD` · `⬜ Sin fecha` (aplazada fuera de la ruta crítica).

**Ruta crítica**: S01 → S02 → ((S03 → S04) ∥ S05 ∥ S06) → S07. S02 va antes que el resto por gravedad, no por dependencia.

**Parada digna: fin de S02.** Queda cerrado lo explotable sin tener cuenta o con una cuenta cualquiera (cambiar la
contraseña ajena, leer enlaces mágicos y códigos de invitación). Se pierde: las vías que requieren ser fisio de una
clínica (suplantar al propietario, hacerse admin), el email sin verificar y las fugas de datos personales.

## ⏳ Pendiente del usuario

- [ ] Avisar a las clínicas de que, hasta actualizar la app, «establecer contraseña» y «cambiar contraseña» solo funcionan en la web, y de que los QR de acceso con más de 30 días o 10 usos hay que regenerarlos (S02, S03)
- [x] QA: `convex-set-password` sin token devuelve 401 y el preflight admite `Authorization`; `accessCodes.listByClinic`, `accessTokens.listByUser` y `plans.listEnCursoPacientesInClinics` rechazan llamadas anónimas — verificado por Claude (curl contra producción) (S02)
- [ ] QA: establecer contraseña tras un enlace mágico y cambiarla desde el perfil, en la web (S02)
- [ ] QA: en la web, como fisio, la pantalla de códigos de la clínica, la lista de pacientes (filtro «Activos») y la ficha de un paciente con enlace activo siguen cargando; no se pudo hacer con Playwright porque leer las credenciales de `.env.e2e` fue denegado (S02)
- [x] QA: un usuario staff no puede emitir, listar ni consumir enlace; un token antiguo de 31 días o con 10 usos sale `activo: false` y no se consume; `consume-access-token` sigue respondiendo en producción tras el deploy — verificado por Claude (convex-test + curl contra producción) (S03)
- [ ] QA: en la web, como fisio, QR de un paciente desde la ficha, envío del enlace por email y alta de un paciente nuevo con su enlace; no se hizo porque escribe en producción (crea token y envía email) (S03)
- [x] QA: alta directa con el email de un paciente pendiente rechazada sin duplicar `users`; activación por enlace mágico (`consume-access-token` + `/magic-link/verify`) y por recuperación con código revinculan la fila; código de fisio sin email y PDF desde otra clínica rechazados — verificado por Claude (convex-test); llamadas anónimas al PDF y a `accessCodes.create` rechazadas en producción — verificado por Claude (curl) (S04)
- [ ] QA: activar en la app instalada un paciente nuevo por enlace mágico y otro por recuperación de contraseña; PDF de un plan por descarga y por email (llega al paciente aunque se escriba otra dirección); no se hizo porque escribe en producción (S04)
- [x] QA: un fisio no puede darse admin ni crear membresías de staff, ni editar al propietario ni a sí mismo; reenviar el mismo email no falla; el email de una cuenta activa no cambia; email duplicado rechazado; corregir el de un pendiente actualiza `externalId` y el código nominal; `updateProfile` ignora el email; `assign` con paciente o responsable ajeno rechazado — verificado por Claude (convex-test); llamadas anónimas a `updatePatient`, `assign` y `updateProfile` rechazadas en producción — verificado por Claude (curl) (S05)
- [ ] QA: en la web, como fisio, editar nombre y teléfono de un paciente activo (el email sale bloqueado) y corregir el email de uno pendiente; el perfil muestra el email no editable con la ayuda de soporte; la ficha de un miembro del equipo no ofrece «Editar paciente»; no se hizo con Playwright porque escribe en producción y las credenciales de `.env.e2e` no son accesibles (S05)
- [x] QA: un paciente no recibe a otros pacientes en `getMembers` ni en `listPatientsByClinic`, y del staff solo el contacto profesional; un fisio de A sin `clinicId` no recibe planes, sesiones ni ejecuciones del paciente en B, y el paciente sin `clinicId` ve todo lo suyo; los tests fallan con el código anterior — verificado por Claude (convex-test); llamadas anónimas a `listByPacienteInRange` y `listPatientsByClinic` rechazadas en producción y el nuevo `clinicId` desplegado — verificado por Claude (curl) (S06)
- [ ] QA: en la web y en la app instalada, como paciente, «mi clínica» con el detalle de un miembro del equipo y el chat; como fisio, la lista de pacientes y la ficha de un paciente compartido con otra clínica (plan, sesiones, calendario, actividad); no se hizo porque las credenciales de `.env.e2e` no son accesibles (S06)

## Reglas de actualización de este INDEX

Al cerrar una sesión se tocan ÚNICAMENTE:

- Su fila: `✅ Completada · YYYY-MM-DD`.
- Notas: vacía si se siguió el plan. Si hubo desviaciones, una línea telegráfica por cada una, con un máximo de 3.
- Las filas de «Decisiones» que la sesión resuelva o abra.
- La lista «⏳ Pendiente del usuario»: añadir lo que deja pendiente (con `→ SYY` si bloquea la siguiente y `QA:`
  si es una prueba manual; ya marcada si la sesión la verificó sola) y marcar lo ya resuelto.

Si una desviación afecta a una sesión FUTURA, se edita el doc de esa sesión en el punto mínimo.

Prohibido: código, diffs, listas de archivos, secciones nuevas, changelogs o recuentos de progreso (git ya lo
cuenta).
