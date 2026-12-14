/**
 * Clasificación de las respuestas de error de FCM v1. Sin `"use node"` para
 * poder testearla con convex-test.
 */

/**
 * ¿El status/cuerpo de FCM indican token muerto (borrar del registro)?
 *  - 404 / `UNREGISTERED` / `registration-token-not-registered`: token
 *    dado de baja (app desinstalada, bundle nuevo…).
 *  - `SENDER_ID_MISMATCH`: el token pertenece a otro proyecto de Firebase.
 *  - 400 `INVALID_ARGUMENT` SOLO cuando el detalle señala el token
 *    (`message.token` o «not a valid FCM registration token»). Un 400 por
 *    payload malformado no dice nada del token y no se borra.
 */
export function isTokenStale(status: number, body: string): boolean {
  if (
    status === 404 ||
    body.includes("UNREGISTERED") ||
    body.includes("registration-token-not-registered") ||
    body.includes("SENDER_ID_MISMATCH")
  ) {
    return true;
  }
  if (status === 400) {
    return (
      body.includes('"message.token"') ||
      /not a valid FCM registration token/i.test(body)
    );
  }
  return false;
}

/** ¿Es un error transitorio que merece reintento? (429 o 5xx) */
export function isTransient(status: number): boolean {
  return status === 429 || status >= 500;
}
