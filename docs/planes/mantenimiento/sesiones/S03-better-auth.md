# S03 · better-auth 1.6

**Depende de:** S02

**Decisiones que aplica:** D4, D5, D11.

**Leer:** guía [migrate-to-0-12](https://labs.convex.dev/better-auth/migrations/migrate-to-0-12) y notas de better-auth 1.6.

## Objetivo

Se corrige en producción el robo de cuenta por pre-registro con enlace mágico (`GHSA-qq9h-g4jm-xgf3`, arreglado en
1.6.22). El arreglo borra la contraseña y las sesiones de quien entra por enlace mágico con `emailVerified: false` en
better-auth, así que antes se marca como verificados a los usuarios legítimos: ellos no notan nada. Las apps instaladas
siguen entrando.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| **Fase 1, con better-auth 1.5.3** | |
| `convex/auth/mutations.ts` · `markEmailVerified` y `convex/auth/actions.ts` (su única llamada) | Hoy solo cambia `users.emailVerified`: marcar también el `user` de better-auth (`components.betterAuth.adapter.updateOne`). |
| `convex/http.ts` · recuperación de contraseña con código | Usar el código demuestra el buzón: marcar verificado el usuario de better-auth en sus dos ramas (cuenta existente y `signUpEmail`). |
| `convex/auth.ts` · sincronización `onCreate`/`onUpdate` | Copia `doc.emailVerified` de better-auth a `users`, y puede pisar un `true` con `false`. Que no degrade un email ya verificado. |
| `convex/migrations/marcarEmailsVerificados.ts` (nuevo) | `internalMutation` paginada con `apply: boolean` (simulación por defecto): marca en better-auth a los usuarios con `users.emailVerified: true`. Buscar antes otra prueba guardada (códigos de verificación o de recuperación usados) para quien perdió el `true` por la sincronización. Devuelve recuentos, sin emails: marcados, ya verificados y sin prueba. Con test `convex-test`. |
| Deploy de la fase 1 y migración | Deploy, después **parar**: el usuario lanza la simulación, revisa los recuentos y lanza `apply: true`. Repetir la simulación hasta que dé 0 por marcar. |
| **Fase 2, subida de versión** | |
| `package.json` y `convex/package.json` | `better-auth` al último 1.6.x (≥ 1.6.35) y `@convex-dev/better-auth` al último 0.12.x, idénticos en los dos. `^0.11.5` no sube solo a 0.12. En `convex/`, también `@aws-sdk/*`. |
| `convex/auth.ts` · `createAuthOptions`, `createAuth` | Revisar contra las guías `baseURL`, `trustedOrigins`, `crossDomain`, `convex({ authConfig })`, `magicLink` y `admin`. Se conserva la captura de tokens en `pendingMagicLinks` y `pendingResetTokens`. |
| `convex/betterAuth/schema.ts` | Local install: comparar con `node_modules/@convex-dev/better-auth/src/component/schema.ts` de la versión nueva y añadir campos (opcionales) e índices, conservando los del plugin `admin`. A mano; no hace falta el CLI. |
| `convex/betterAuth/adapter.ts` y `_generated/` | Comprobar que el componente expone los mismos 7 CRUD. `_generated` nunca se regenera con `convex codegen`. |
| `apps/app/src/app/core/auth/services/better-auth.service.ts` | Comprobar en el plugin `crossDomainClient` nuevo que `better-auth_cookie` y `better-auth_session_data` no cambian: `LS_COOKIE_KEY` y `LS_SESSION_KEY` los duplican en Preferences para nativo. |
| `convex/authRelink.vitest.ts` o archivo vecino | Dos tests. Atacante: registra con contraseña un email ajeno sin verificar y su dueño entra con enlace mágico; la contraseña y las sesiones del primero dejan de valer (falla con 1.5.3). Legítimo: verificado con código, entra con enlace mágico y conserva contraseña y sesiones. |
| `convex`, `convex-helpers`, `convex-test` | `convex` ≥ 1.48 y el resto a la par **solo si** el usuario ha actualizado la imagen del backend self-hosted. Si no, seguimiento en el INDEX: sus avisos altos afectan a despliegues locales anónimos, que Kengo no usa. |
| **Fase 3, avisos** | |
| `pnpm-workspace.yaml` · `auditConfig.ignoreGhsas` | Los que quedan en `--prod`, cada uno con su motivo. De better-auth: `GHSA-965c-763c-88jm` (exige un proveedor social u OAuth y `convex/auth.ts` no tiene), `GHSA-r4xp-prcw-77qf` (OAuth Proxy), `GHSA-q84f-53jg-9ppm` (dispositivo) y `GHSA-q747-mqgr-4gh7` (teléfono). Y los de `websocket-driver`, que llega por `@firebase/database` y no se empaqueta. |
| `.github/workflows/auditoria-dependencias.yml` (nuevo) | Semanal: `pnpm audit --prod --audit-level=high`; si falla, abre o comenta una issue, como `redeploy-convex.yml`. No bloquea los push: un aviso nuevo puede salir sin que cambie el código. |

## Reglas de esta sesión

- No empieza sin la exportación de datos: volver a desplegar el commit anterior recupera el código, no las contraseñas ni las sesiones borradas.
- **Gate**: la fase 2 no se despliega hasta que la simulación de la migración dé 0 por marcar.
- La migración solo se fía de pruebas de posesión del buzón. Un email sin prueba se queda sin verificar: es justo el caso del ataque.
- Las apps instaladas llevan el cliente 1.5.3: rutas, cabecera `Better-Auth-Cookie` y formato de respuesta no cambian para ellas.
- Orden de la fase 2: tests → deploy de Convex → comprobar el login → push de la web. Sin deploy no hay push: la web con cliente 1.6 no puede salir contra un backend 1.5.3.
- Si el login falla tras el deploy, volver a desplegar el commit anterior antes de investigar.
- Si se activa un proveedor social en el futuro, `GHSA-965c-763c-88jm` pasa a aplicar: dejarlo escrito junto al aviso ignorado.

## Fuera de alcance

- better-auth 1.7 y exigir la verificación del email para entrar.
- Cambiar la caducidad o las reglas de los enlaces mágicos (`docs/planes/seguridad/arquitectura.md`).

## Verificación

- `pnpm run check`, con `authRelink` y `authSetPassword` en verde y los tests nuevos.
- En `convex-test`, con la forma de las peticiones del cliente 1.5.3: login con contraseña, `/api/auth/convex/token`, `/magic-link/verify` y sesión por `Better-Auth-Cookie`.
- Tras cada deploy: `/api/auth/convex/jwks` responde 200, login real con el usuario de `.env.e2e` (`pnpm run e2e:setup`), una sesión abierta antes del deploy sigue viva al recargar y se genera una URL de subida a R2 sin error.

## Hecho cuando

- [ ] La simulación de la migración da 0 por marcar en producción.
- [ ] El test del atacante pasa, está comprobado que falla con 1.5.3, y el del usuario legítimo conserva su contraseña.
- [ ] Convex desplegado y login verificado en producción con la web anterior y la nueva.
- [ ] `pnpm audit --prod --audit-level=high` sale limpio y el workflow semanal está en verde.
- [ ] `QA:` añadido al INDEX: con la app nativa publicada, login, sesión ya abierta y entrada por QR de un paciente con contraseña, que la conserva.
- [ ] Repo en verde, commit y push.
