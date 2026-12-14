# S02 · Endpoints sin autenticación

**Depende de:** S01

**Decisiones que aplica:** D2, D5.

## Objetivo

Quedan cerrados y desplegados los cuatro puntos de entrada que hoy no comprueban quién llama. El más grave permite
cambiar la contraseña de cualquier cuenta conociendo su email.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/http.ts` · ruta `POST /api/auth/convex-set-password` | D5: exigir `Authorization: Bearer <JWT de Convex>` y resolver al usuario con `ctx.auth.getUserIdentity()`; sin identidad → 401. El email sale de `identity.email` del JWT (es el de Better-Auth, el que busca `requestPasswordReset`; `users.email` puede divergir), **no** de `body.email`, que se sigue aceptando y se ignora. El resto del handler no cambia. Añadir `Authorization` a `Access-Control-Allow-Headers` en `corsHeaders` (hoy solo permite `Content-Type`, y el `OPTIONS` de la ruta usa ese helper). |
| `apps/app/src/app/core/auth/services/auth.service.ts` · llamada a `convex-set-password` | Enviar la cabecera `Authorization` con el token de `getConvexToken()` (`better-auth.service.ts`; devuelve un `ConvexTokenResult` `{ ok, … }`, no un string). Si no hay token, error legible sin llamar. |
| `apps/app/src/app/features/perfil/pages/perfil/perfil/perfil.component.ts` · cambio de contraseña | Misma cabecera, reutilizando el método del servicio en vez del `fetch` duplicado. Dejar de tragarse el error: mostrarlo con `ToastService`. |
| `convex/accessTokens/queries.ts` · `listByUser` | Añadir `assertCanAccessPaciente(ctx, user._id, args.userId)` (`convex/_helpers/authorization.ts`). La regla de pacientes puros es de S03. |
| `convex/accessCodes/queries.ts` · `listByClinic` | `getAuthenticatedUser` + `checkClinicPermission(ctx, user._id, args.clinicId, ["fisio","admin"])`. |
| `convex/plans/queries.ts` · `listEnCursoPacientesInClinics` | Rechazar si quien llama no tiene puesto de gestión en alguno de los `clinicId` recibidos. No reescribir la consulta. |
| `convex/**/*.vitest.ts` (nuevos) | Un test por punto: sin identidad → error; usuario de otra clínica → error; fisio de la clínica → ok. `set-password`: con `comoUsuario(t, user).fetch(...)` cambia la contraseña del propio usuario e ignora un `email` ajeno en el cuerpo; sin identidad → 401. |

## Reglas de esta sesión

- Salvo `set-password` (D5), no cambian firmas ni formas de respuesta.
- Orden de despliegue en tres pasos, para que la web no quede rota entre medias (el preflight del servidor actual
  rechaza `Authorization`): (1) deploy de Convex solo con el cambio de CORS; (2) commit y push de la web que envía la
  cabecera, y esperar a que Railway la sirva; (3) deploy de Convex con la exigencia de token y el resto de la sesión.
- Nunca `npx convex codegen` ni `npx convex dev`.

## Fuera de alcance

- Restringir enlaces mágicos a pacientes puros y caducidad (S03).
- Límite de peticiones de estos endpoints (plan `rendimiento`).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`, `npx tsc --noEmit -p apps/app/tsconfig.app.json`.
- Tras el deploy:
  `curl -i -X POST https://backend.kengoapp.com/api/auth/convex-set-password -H 'Content-Type: application/json' -d '{"email":"nadie@example.invalid","password":"xxxxxxxx"}'`
  devuelve 401.
- `/verify` + Playwright (lectura): la pantalla de códigos de la clínica y la ficha de un paciente con enlace activo
  siguen cargando.

## Hecho cuando

- [ ] Los cuatro puntos rechazan llamadas sin sesión o sin pertenencia, con test.
- [ ] Desplegado en los tres pasos indicados; comprobado el 401 en producción.
- [ ] `QA:` añadido al INDEX: establecer contraseña tras un enlace mágico y cambiarla desde el perfil, en la web.
- [ ] Repo en verde, commit y push.
