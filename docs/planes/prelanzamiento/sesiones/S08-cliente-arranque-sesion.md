# S08 · Cliente: arranque sin red y sesión nativa

**Depende de:** —

**Decisiones que aplica:** D2.

## Objetivo

La app deja de poder quedarse para siempre en el splash cuando no hay red, la sesión nativa deja de caducar a los 7
días aunque el usuario use la app a diario, y el cambio automático al host alternativo de imágenes funciona también
en WebViews antiguas (los Huawei afectados por los bloqueos de LaLiga).

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `apps/app/src/app/core/auth/services/session.service.ts` · `cargarMiUsuario` | `ConvexClient.query` no tiene timeout: envolver en uno de 8 s (con `withTimeout` de `apps/app/src/app/core/utils/with-timeout`, que ya usa `auth.service.ts`) para que `iniciarApp` llegue siempre a su `finally` y marque la sesión como inicializada. |
| `apps/app/src/app/app.component.ts` · ocultado del splash | Tope de 8 s tras el cual el splash se oculta aunque la sesión no esté inicializada, dejando visible el estado de «sin conexión» existente. |
| `apps/app/src/app/core/auth/services/better-auth.service.ts` · `backupToNative`, `getConvexToken` | La copia en Preferences solo se hace en login, magic link e impersonación, así que guarda la cookie con la caducidad del login. Llamar a `backupToNative()` también tras cada `getConvexToken` correcto, con un mínimo de una vez cada hora para no escribir en cada petición. |
| `apps/app/src/app/core/services/asset-host.service.ts` · sonda de hosts | Sustituir `AbortSignal.timeout` (Chrome 103 / Safari 16) por `AbortController` + `setTimeout`. |
| specs: `asset-host.service.spec.ts`, `better-auth.service.spec.ts`, y el de `session.service` creado en S07 si existe | La sonda funciona sin `AbortSignal.timeout` definido; `backupToNative` se llama tras renovar el token y respeta el mínimo; `cargarMiUsuario` rechaza al vencer el timeout. El tope del splash se prueba con temporizadores falsos si `app.component` es testeable sin montar toda la app; si no, se deja como `QA:`. |

## Reglas de esta sesión

- Nunca resolver una promesa con el proxy de un plugin de Capacitor.
- Un timeout de `cargarMiUsuario` no es un cierre de sesión: no borrar credenciales ni navegar a `/login`.
- Si un punto no se reproduce en su test, se anota como descartado en Notas del INDEX.

## Fuera de alcance

- Bundle inicial, preconnect y `SwUpdate` (plan `rendimiento`).
- Reintentos automáticos de reconexión más allá de lo que ya hace el cliente de Convex.

## Verificación

- `npx tsc --noEmit -p apps/app/tsconfig.app.json`, tests de Karma, `npm run check:perf`.
- `/verify` + Playwright: con la red del navegador cortada antes de cargar, el splash desaparece en menos de 10 s.

## Hecho cuando

- [ ] Los cuatro puntos están corregidos con test o descartados con evidencia.
- [ ] `QA:` añadido al INDEX: arranque en frío en modo avión en iOS y Android; sesión nativa viva tras más de 7 días sin volver a iniciar sesión.
- [ ] Repo en verde, commit y push.
