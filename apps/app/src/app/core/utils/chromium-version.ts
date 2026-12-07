/**
 * Versión mayor de Chromium del user agent, o `null` si no la hay (Safari,
 * Firefox). Funciona igual con la WebView de Google y con la de Huawei
 * (`com.huawei.webview`): las dos anuncian `Chrome/NN` en el UA, mientras que
 * el número de versión del paquete de Huawei no dice qué Chromium lleva.
 *
 * Sin dependencias a propósito: la usan tanto `WebviewCompatService` como la
 * telemetría (`core/telemetry/sentry.ts`), que carga antes que Angular.
 */
export function parseChromiumVersion(userAgent: string): number | null {
  const m = /Chrome\/(\d+)/.exec(userAgent);
  return m ? parseInt(m[1], 10) : null;
}
