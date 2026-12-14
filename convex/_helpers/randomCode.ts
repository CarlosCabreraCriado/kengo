/**
 * Generación de códigos con fuente criptográfica (`crypto.getRandomValues`,
 * disponible en el runtime de Convex y en Node). Sustituye a `Math.random`,
 * que no es apto para códigos de acceso o verificación.
 */

const UINT32_RANGO = 0x1_0000_0000;

/**
 * Entero uniforme en `[0, max)`. Muestreo por rechazo: se descartan los
 * valores del último tramo incompleto para que `% max` no favorezca a los
 * primeros restos (sesgo de módulo).
 */
export function enteroAleatorio(max: number): number {
  if (!Number.isInteger(max) || max <= 0 || max > UINT32_RANGO) {
    throw new Error(`enteroAleatorio: max inválido (${max})`);
  }
  const limite = UINT32_RANGO - (UINT32_RANGO % max);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limite) return buf[0] % max;
  }
}

/** Código numérico de `digitos` cifras sin cero inicial (p. ej. 100000–999999). */
export function codigoNumerico(digitos: number): string {
  const minimo = 10 ** (digitos - 1);
  return (minimo + enteroAleatorio(9 * minimo)).toString();
}

/** Código de `longitud` caracteres tomados de `alfabeto`. */
export function codigoDeAlfabeto(alfabeto: string, longitud: number): string {
  let code = "";
  for (let i = 0; i < longitud; i++) {
    code += alfabeto.charAt(enteroAleatorio(alfabeto.length));
  }
  return code;
}
