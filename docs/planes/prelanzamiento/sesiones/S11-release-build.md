# S11 · Release: firma, push, Sentry y build

**Depende de:** S01–S10, y los datos de «⏳ Pendiente del usuario» marcados `→ S11` (plist de Firebase, APNs, DSN).

**Decisiones que aplica:** D3.

**Decisiones a confirmar:** D9, D10 (⬜ Por defecto) — se confirman con AskUserQuestion antes de implementar.

**Leer:** `docs/CHECKLIST_ENVIO_STORES.md`, `docs/SETUP_PUSH_NOTIFICATIONS.md`.

## Objetivo

El repo queda en el estado exacto desde el que el usuario puede archivar en Xcode y generar el AAB: firma en el team
de la organización, push de iOS con la app de Firebase correcta, Sentry activo, versión coherente en todos los sitios
y proyectos nativos sincronizados con el código final.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| Comprobación previa | `curl -i` de la AASA en producción: debe contener el Team ID nuevo (S10). Si no, parar. |
| `apps/app/ios/App/App.xcodeproj/project.pbxproj` · `DEVELOPMENT_TEAM` | Team ID de KENGO S.C. en Debug y Release (hoy `LTZK7CBKWL`, el personal). |
| `apps/app/ios/App/App/GoogleService-Info.plist` | Reemplazar por el de la app iOS `com.kengoapp.ios` que entrega el usuario; comprobar `BUNDLE_ID` y `GOOGLE_APP_ID`. |
| `apps/app/src/environments/environment.native.ts` (y `environment.prod.ts` según D10) · `SENTRY_DSN` | Poner el DSN. Comprobar leyendo `core/telemetry/sentry.ts` que `initSentry()` deja de salir en vacío y que la release que reporta usa `APP_VERSION`. |
| Versión (D9) | El mismo valor en `package.json`, `APP_VERSION` de los tres environments, `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` del pbxproj y `versionName` / `versionCode` de `apps/app/android/app/build.gradle`. |
| `npm run cap:sync:ios`, `npm run cap:sync:android` | Ejecutarlos (cada uno lanza `build:native`) y comprobar: `ios/App/CapApp-SPM/Package.swift` incluye `SentryCapacitor`; `ios/App/App/capacitor.config.json` tiene `errorPath`; el bundle copiado a `ios/App/App/public` y a `android/app/src/main/assets/public` contiene la `APP_VERSION` nueva y `webview-antigua.html`. Las carpetas generadas están en `.gitignore`: no se commitean. |
| `docs/CHECKLIST_ENVIO_STORES.md`, `docs/SETUP_TESTFLIGHT.md`, `docs/PUBLICAR_ANDROID_GOOGLE_PLAY.md` | Actualizar versión y marcar como hecho lo de esta sesión. |

## Reglas de esta sesión

- Orden obligatorio: AASA verificada en producción → después `DEVELOPMENT_TEAM`. Nunca al revés.
- No compilar a dispositivo ni archivar: lo hace el usuario con el checklist.
- No tocar precios ni textos de pago en nativo (D3).

## Fuera de alcance

- Source maps de Sentry.
- Subidas a las stores y fichas.

## Verificación

- Ninguna aparición de `LTZK7CBKWL` como `DEVELOPMENT_TEAM` en el pbxproj.
- `plutil -lint` del plist de Firebase y `BUNDLE_ID = com.kengoapp.ios`.
- `npm run build:native` y ambos `cap:sync` sin errores; `npx tsc --noEmit -p apps/app/tsconfig.app.json`.
- `grep` de la versión nueva en los cuatro sitios y en los bundles copiados.

## Hecho cuando

- [ ] Team, plist de Firebase, DSN y versión coherentes en el repo.
- [ ] Proyectos nativos sincronizados con el bundle de la versión de salida.
- [ ] D9 y D10 confirmadas o superadas en el INDEX.
- [ ] `QA:` añadidos al INDEX: Archive y TestFlight; AAB e instalación desde prueba interna; push en iOS y Android; enlace mágico e invitación abren la app en ambos; un error de prueba llega a Sentry; borrado de cuenta desde el perfil.
- [ ] Repo en verde, commit y push.
