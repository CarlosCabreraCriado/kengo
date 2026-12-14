# S07 · HTTP, Stripe y subidas

**Depende de:** —

**Decisiones que aplica:** D3.

**Decisiones a confirmar:** D7 (⬜ Por defecto) — se confirma con AskUserQuestion antes de implementar.

## Objetivo

Se cierran los hallazgos de robustez de la capa HTTP: un límite de tamaño de subida que no se aplica, límites de
peticiones que se saltan con una cabecera, y un webhook de Stripe que puede reintentar para siempre.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/storage/actions.ts` · `generateUploadUrl` | Firmar el tamaño declarado en la URL prefirmada (`ContentLength`) para que R2 rechace un fichero distinto. Comprobar que la subida web (`fetch`/XHR) y la nativa por `CapacitorHttp` envían un `Content-Length` igual al declarado; si la nativa no lo garantiza, usar POST prefirmado con `content-length-range`. |
| `convex/http.ts` · límites de peticiones de los endpoints públicos | El backend no está tras Cloudflare: no fiarse de `cf-connecting-ip` ni de un `x-forwarded-for` que el cliente puede fijar. Averiguar qué cabecera añade el proxy de Railway y tomar de ella la IP, y limitar además por clave del recurso (email o token). |
| `convex/http.ts` · webhook de Stripe, lectura de `metadata.orgId` | Validar con `ctx.db.normalizeId("clinics", …)` (o equivalente en una `internalQuery`); si no es un id válido, responder 200 y registrar, en vez de lanzar. |
| `convex/billing/_webhookHelpers.ts` · guarda de orden | Desempatar eventos con el mismo segundo de `created` de forma determinista. |
| `convex/billing/internal.ts` · registro de eventos; `convex/crons.ts` | Evitar que dos entregas concurrentes del mismo evento se procesen ambas (marca «en curso» en la primera fase); cron semanal que purga `stripeWebhookEvents` con más de 90 días, por lotes. |
| `convex/auth.ts` · orígenes de confianza | D7: por defecto se **mantienen** `localhost:4200/4210`, porque `/verify` y el QA autónomo corren la app local contra producción; la alternativa es condicionarlos a una variable de entorno. |
| `convex/**/*.vitest.ts` | Tests: `orgId` inválido → 200 sin efectos; dos eventos del mismo segundo se aplican en orden estable; el mismo evento dos veces se procesa una. |

## Reglas de esta sesión

- No tocar la verificación de firma del webhook, que es correcta.
- Las subidas deben seguir funcionando en las apps publicadas: si firmar el tamaño rompe la subida nativa actual, se
  aplica solo a clientes nuevos (argumento opcional) y se anota el seguimiento.

## Fuera de alcance

- Enumeración de emails en `userExistsByEmail` (documentada y asumida).
- Acciones de facturación durante una impersonación (riesgo aceptado en `seguridad`).

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.
- `stripe events resend <id> -p kengo --live` no se usa: reenviar eventos reales escribe en producción.

## Hecho cuando

- [ ] Cada punto de la tabla tiene su test o su comprobación anotada.
- [ ] D7 confirmada o superada en el INDEX.
- [ ] `QA:` añadido al INDEX: subir una foto desde web, iOS y Android.
- [ ] Desplegado en Convex; repo en verde, commit y push.
