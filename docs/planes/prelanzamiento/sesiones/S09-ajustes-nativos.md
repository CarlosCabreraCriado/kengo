# S09 · Ajustes nativos de código

**Depende de:** —

**Decisiones que aplica:** D2.

**Decisiones a confirmar:** D7, D8 (⬜ Por defecto) — se confirman con AskUserQuestion antes de implementar.

## Objetivo

Queda corregido todo lo nativo que se puede arreglar en el repo sin datos de las consolas externas: el PDF que no
puede abrirse en la app, los errores de tipos de la configuración de Capacitor, la copia de seguridad de Android con
datos de salud, el manifiesto de privacidad incompleto y varios detalles de `Info.plist`.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| Árbol de trabajo · cambios previos sin commit | **Primer paso**: revisar con `git diff` y commitear tal cual los cambios que ya había en `apps/app/ios/App/App.xcodeproj/project.pbxproj`, `apps/app/ios/App/App/Info.plist`, `apps/app/ios/App/App/PrivacyInfo.xcprivacy` (sin trackear) y los cinco docs de `docs/` (bundle `com.kengoapp.ios`, solo iPhone, 1.2.2 build 9): `chore(ios): bundle com.kengoapp.ios, solo iPhone y manifiesto de privacidad (S09)`. Si el usuario los hubiera commiteado ya, saltar el paso. `docs/Resumen cambios web Kengo.docx` no se incluye. |
| `apps/app/src/app/shared/ui/dialogo-pdf/dialogo-pdf.component.ts` · descargar / imprimir | En nativo (`Capacitor.isNativePlatform()`), un `<a download>` con URL `blob:` y abrir un `blob:` en el navegador externo no funcionan. Abrir la URL https del PDF (`res.url`) con el servicio de navegador externo existente; si esa URL no sirve fuera del WebView, guardar con `@capacitor/filesystem` (ya instalado) y abrir o compartir el archivo. En web, sin cambios. Tener en cuenta que `seguridad` S04 borra el blob del PDF poco después de servirlo. |
| `apps/app/capacitor.config.ts` | Borrar `bundledWebRuntime` (no existe en Capacitor 8) y usar `KeyboardResize.Native` importado de `@capacitor/keyboard`. |
| `apps/app/android/app/src/main/AndroidManifest.xml` · `android:allowBackup` | D8: `false`. La sesión de Better-Auth vive en Preferences y localStorage y hoy entra en la copia de Google. |
| `apps/app/ios/App/App/PrivacyInfo.xcprivacy` · `NSPrivacyCollectedDataTypes` | Declarar, sin tracking y vinculados al usuario: email, nombre, datos de salud y forma física, fotos, identificador de dispositivo (token push), datos de fallos y de diagnóstico (Sentry). Copiar la misma lista a `docs/APP_STORE_CONNECT_COPY.md` para la ficha de App Privacy. |
| `apps/app/ios/App/App/Info.plist` | `CFBundleDevelopmentRegion` → `es`. Quitar `NSPhotoLibraryAddUsageDescription` salvo que el PDF nativo acabe guardando en la galería. |
| `apps/app/ios/App/App.xcodeproj/project.pbxproj` · `IPHONEOS_DEPLOYMENT_TARGET` | D7: 16.0 en todas las configuraciones. `ios/App/CapApp-SPM/Package.swift` fija `.iOS(.v15)` y lo regenera `cap sync`: no editarlo a mano; comprobar si Capacitor permite fijarlo desde `capacitor.config.ts` y, si no, dejarlo. |
| `apps/app/src/app/core/services/push-notification.service.ts` | Registrar los listeners de notificación recibida y pulsada antes de pedir el token, no después de que `registerToken` tenga éxito. |
| `apps/app/src/app/core/services/keyboard.service.ts` · `Keyboard.setResizeMode` | No llamarlo en Android (no implementado) y corregir el comentario. |

## Reglas de esta sesión

- No tocar `DEVELOPMENT_TEAM`, la AASA, `GoogleService-Info.plist` ni `SENTRY_DSN`: son de S10 y S11.
- No compilar a dispositivo iOS con firma automática: registraría el bundle en el team personal.
- `App.entitlements` mantiene `aps-environment = production` para ambas configuraciones: es lo correcto para
  Archive; si un build Debug en dispositivo diera conflicto de firma, se anota como seguimiento.

## Fuera de alcance

- Precios y textos de pago en nativo (D3).
- Desinstalar `@capacitor/filesystem`.

## Verificación

- `npx tsc --noEmit -p apps/app/tsconfig.app.json`; `npx tsc --noEmit --skipLibCheck apps/app/capacitor.config.ts`
  sin errores.
- `npm run build:native` termina sin errores.
- `plutil -lint` sobre `Info.plist` y `PrivacyInfo.xcprivacy`.
- `/verify` (web): el diálogo de PDF abre en navegador (sin generar un PDF nuevo si eso escribe en producción).

## Hecho cuando

- [ ] El árbol queda sin cambios previos pendientes en `ios/` y `docs/`.
- [ ] `capacitor.config.ts` sin errores de tipos.
- [ ] D7 y D8 confirmadas o superadas en el INDEX.
- [ ] `QA:` añadidos al INDEX: descargar e imprimir el PDF de un plan en iOS y Android; pulsar una notificación con la app cerrada.
- [ ] Repo en verde, commit y push.
