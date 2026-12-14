# S10 · Release: enlaces universales y documentación

**Depende de:** S09, y los datos de «⏳ Pendiente del usuario» marcados `→ S10` (Team ID y SHA-256 de Play).

**Decisiones que aplica:** D3.

**Leer:** `docs/HANDOFF_APPLE_CUENTA_ORGANIZACION.md` (§00 y §11), `docs/SETUP_TESTFLIGHT.md`,
`docs/PUBLICAR_ANDROID_GOOGLE_PLAY.md`.

## Objetivo

Los archivos `.well-known` que sirven de prueba de propiedad a iOS y Android apuntan a las apps nuevas y están
desplegados y verificados **antes** de que exista un build firmado, y la documentación de release deja de
contradecirse. iOS cachea la AASA al instalar: si el primer build se instala con la AASA vieja, el enlace mágico y
las invitaciones no abren la app.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `apps/app/public/.well-known/apple-app-site-association` · `applinks` y `webcredentials` | Añadir `<TEAM_ID>.com.kengoapp.ios` conservando `LTZK7CBKWL.com.kengoapp.app` (la app antigua sigue instalada). |
| `apps/app/public/.well-known/assetlinks.json` | Sustituir `PENDIENTE_SHA256_CLAVE_DE_FIRMA_DE_PLAY` por la huella de Play App Signing, conservando la de subida. |
| Despliegue y comprobación | Commit y push; esperar al deploy de Railway; `curl -i https://kengoapp.com/.well-known/apple-app-site-association` y `.../assetlinks.json` mirando el **body** (un fallo devuelve `index.html` con 200) y el `Content-Type`. |
| `docs/SETUP_TESTFLIGHT.md` | Team marcado «✅ listo» sin estarlo; versión 1.2.1 / 8; Associated Domains descrito como «opcional» (el entitlement lo exige). |
| `docs/PUBLICAR_ANDROID_GOOGLE_PLAY.md` | versionCode 8 / 1.2.1; paso de probar Stripe Checkout en nativo (está oculto). |
| `docs/HANDOFF_APPLE_CUENTA_ORGANIZACION.md`, `docs/SETUP_PUSH_NOTIFICATIONS.md` | Marcar lo ya resuelto y dejar como pendiente solo lo que queda para S11. |
| `docs/APP_STORE_CONNECT_COPY.md` · notas de revisión | Añadir el argumento 3.1.3(b) de `docs/RESPUESTA_APPLE_2_1B_BUSINESS_MODEL.md` (D3) y dónde encuentra el revisor el borrado de cuenta. |
| `docs/CHECKLIST_ENVIO_STORES.md` (nuevo) | Pasos que quedan al usuario, en orden: Clean Build + Archive + subida; `bundleRelease` (no reutilizar el AAB de octubre que hay en disco) + subida; ficha de App Privacy; notas de revisión; cuenta de revisores de `docs/CUENTAS_REVISION_TIENDAS.md`. |

## Reglas de esta sesión

- No tocar `DEVELOPMENT_TEAM` ni compilar: eso es S11 y solo después de verificar la AASA aquí.
- `google-services.json` de Android no cambia (el paquete Android sigue siendo `com.kengoapp.app`).

## Fuera de alcance

- Firma, Firebase, Sentry, versión y `cap sync` (S11).
- Capturas y textos de marketing de la ficha.

## Verificación

- Los dos `curl -i` devuelven JSON con el contenido nuevo en producción.
- `python3 -m json.tool` sobre ambos archivos.

## Hecho cuando

- [ ] AASA y `assetlinks.json` desplegados y verificados en producción.
- [ ] Los docs de release no se contradicen entre sí ni con el repo.
- [ ] Repo en verde, commit y push.
