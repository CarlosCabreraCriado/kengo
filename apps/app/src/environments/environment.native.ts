/**
 * Build de Capacitor (iOS / Android). Igual que `environment.prod.ts` pero
 * con `IS_NATIVE_BUILD: true` para diferenciar configuración o feature flags
 * que se conozcan en build time (sin tener que detectar en runtime).
 */
export const environment = {
  production: true,
  IS_NATIVE_BUILD: true,
  ASSETS_URL: 'https://assets.kengoapp.com',
  // Proxy de R2 en Railway (sin Cloudflare) usado cuando los operadores
  // bloquean las IPs de Cloudflare durante los partidos de LaLiga. Ver
  // core/services/asset-host.service.ts y docs/INFRAESTRUCTURA_RED.md.
  ASSETS_FALLBACK_URL: 'https://media.kengoapp.com',
  CONVEX_URL: 'https://convex.kengoapp.com',
  CONVEX_SITE_URL: 'https://backend.kengoapp.com',
  // Versión de marketing mostrada en el pie de Perfil. Debe mantenerse
  // sincronizada con `package.json`, `android/app/build.gradle` (versionName)
  // e `Info.plist` (MARKETING_VERSION) en cada release.
  APP_VERSION: '1.3.0',
  // DSN del proyecto de Sentry (región UE, de.sentry.io). Vacío = telemetría
  // desactivada. Ver core/telemetry/sentry.ts. El DSN no es secreto: es
  // público por diseño, igual que cualquier SDK cliente.
  SENTRY_DSN:
    'https://c2454eac1efe2e6e6144ea16b09adb47@o4512601273925632.ingest.de.sentry.io/4512601278709840',
};
