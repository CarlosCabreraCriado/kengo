# Checklist de envío a App Store y Google Play

Pasos que quedan **al usuario**, en orden, para enviar la versión de salida: **1.3.0 (11)**, etiqueta
`nativo-1.3.0-11` (decisiones D12 y D13 del plan `docs/planes/mantenimiento/`). El detalle de cada consola está en las guías enlazadas; esta lista solo
fija el orden y lo que no se puede saltar.

> **1.2.3 (10) no se publica** (decisión del 2026-12-30): la sustituye la 1.3.0 (11). El Archive y el AAB se hacen
> desde su etiqueta: `git switch --detach nativo-1.3.0-11 && pnpm install --frozen-lockfile` (después,
> `git switch master`).
>
> **Aplazado** (decisión del 2026-12-30, D14): antes se harán más mejoras. Si `master` ha avanzado al publicar, subir la
> versión o el build, crear una etiqueta nueva y poner aquí ese número; `nativo-1.3.0-11` no se mueve.

## 0. Antes de compilar (ya hecho)

- [x] AASA con `56524JNTAP.com.kengoapp.ios` y `LTZK7CBKWL.com.kengoapp.app`, y `assetlinks.json` con las huellas de
      Play App Signing y de subida: desplegados y verificados en producción con `curl -i` (body JSON,
      `Content-Type: application/json`) el 2026-12-14. La CDN de Apple (`app-site-association.cdn-apple.com`) ya
      sirve la nueva. **Ningún build iOS firmado con el team nuevo debe instalarse antes de esto**: iOS cachea la
      AASA al instalar.

## 1. Lo que prepara S11 de `prelanzamiento` (código)

Requiere del usuario, antes: app iOS `com.kengoapp.ios` en Firebase `kengo-7e804` con su
`GoogleService-Info.plist`, clave APNs `.p8` del team nuevo subida a Firebase, y DSN de Sentry con DPA firmado.

- [x] `DEVELOPMENT_TEAM = 56524JNTAP` en el pbxproj, plist de Firebase nuevo, versión 1.2.3 (10) en `package.json`,
  environments, pbxproj y `build.gradle`, DSN de Sentry (solo nativo) — hecho en S11 (2026-12-14).
- [x] `npm run cap:sync:ios` y `cap:sync:android` con el bundle 1.2.3 — hecho en S11; repetirlo si cambia el código.
- [x] Versión 1.3.0 (11) en los mismos sitios y `pnpm run cap:sync` — hecho en S06 de `mantenimiento` (2026-12-30);
  compila en Release en iOS y Android, sin firmar.

## 2. iOS — Archive y subida

Guía: `docs/SETUP_TESTFLIGHT.md` (§4) y `docs/HANDOFF_APPLE_CUENTA_ORGANIZACION.md` (fase 6).

1. [ ] Developer Portal: App ID `com.kengoapp.ios` con **Push Notifications** y **Associated Domains**.
2. [ ] App Store Connect → Business: estatus de **trader** (DSA) declarado.
3. [ ] App Store Connect → Nueva app: iOS, «Kengo», español (España), `com.kengoapp.ios`, SKU `kengo-ios`.
4. [ ] `pnpm run cap:sync` desde la raíz (regenera `ios/App/CapApp-SPM/Package.swift` con `.iOS(.v16)`).
5. [ ] `pnpm run cap:open:ios` → *Signing & Capabilities*: team KENGO S.C. (`56524JNTAP`), bundle `com.kengoapp.ios`.
6. [ ] **Product → Clean Build Folder**, destino *Any iOS Device (arm64)*, **Product → Archive**.
7. [ ] Organizer → *Distribute App* → App Store Connect → Upload. Esperar a «Ready to Test» en TestFlight.
8. [ ] Instalar desde TestFlight en un iPhone y probar enlace mágico e invitación desde el correo (deben abrir la
      app, no Safari) y una notificación push.

## 3. Android — AAB y subida

Guía: `docs/PUBLICAR_ANDROID_GOOGLE_PLAY.md` (fases 4-6).

1. [ ] `pnpm run cap:sync:android`.
2. [ ] `cd apps/app/android && ./gradlew bundleRelease` → `app/build/outputs/bundle/release/app-release.aab`.
      **Generarlo de nuevo**: el `.aab` que hay en disco es del 2026-10-01 (1.2.1 / 8) y Play lo rechazaría.
3. [ ] Comprobar en el AAB nuevo el `versionCode` 11 antes de subirlo.
4. [ ] Play Console → Pruebas internas → subir y probar desde el enlace de participación.
5. [ ] En dispositivo: `adb shell pm verify-app-links --re-verify com.kengoapp.app` y
      `adb shell pm get-app-links com.kengoapp.app` → `verified`.
6. [ ] Promocionar a producción con despliegue escalonado.

## 4. Ficha de App Store

Guía: `docs/APP_STORE_CONNECT_COPY.md`.

1. [ ] **App Privacy** (§2), coherente con `PrivacyInfo.xcprivacy` y con Sentry (diagnósticos sin vincular al
      usuario).
2. [ ] Novedades de la versión 1.3.0 (§8).
3. [ ] **App Review Information**: *Sign-in required* con `review-fisio@kengoapp.com` y las **Notes** de
      `docs/CUENTAS_REVISION_TIENDAS.md` §3 (incluyen el argumento 3.1.3(b) de los importes visibles en nativo y la
      ruta del borrado de cuenta: Perfil → «Cuenta» → «Eliminar mi cuenta»). Contraseñas en el gestor.
4. [ ] Referenciar en las notas el Submission ID anterior (rechazo 5.1.1(ix)) y adjuntar la documentación de la
      entidad (`docs/HANDOFF_APPLE_CUENTA_ORGANIZACION.md`, fase 7).
5. [ ] Capturas 6.9" (§10) y checklist §11.
6. [ ] Enviar a revisión.

## 5. Después de publicar

- [ ] Comprobar `estadoLocal` de las cuentas de revisión (`docs/CUENTAS_REVISION_TIENDAS.md`).
- [ ] QA manual acumulado del plan `prelanzamiento` («⏳ Pendiente del usuario» de su INDEX).
