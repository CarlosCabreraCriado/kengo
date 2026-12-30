/**
 * Vigencia de los enlaces mágicos (`accessTokens`). Plan `seguridad`, S03 (D9).
 *
 * Todo enlace caduca a los 30 días de su creación (o antes, si su
 * `fechaExpiracion` es anterior) y a los 10 usos (o menos, si `usosMaximos` es
 * menor). Se aplica también a los tokens emitidos antes de esta regla, que no
 * tenían caducidad ni límite: se resuelve al validar y al listar, sin migración.
 */

export const DIAS_VIGENCIA_MAX = 30;
export const USOS_MAX = 10;
export const VIGENCIA_MAX_MS = DIAS_VIGENCIA_MAX * 24 * 60 * 60 * 1000;

export interface TokenVigenciaInput {
  _creationTime: number;
  activo: boolean;
  usosActuales: number;
  usosMaximos?: number;
  fechaExpiracion?: string;
}

export type MotivoNoVigente =
  | "TOKEN_REVOCADO"
  | "TOKEN_EXPIRADO"
  | "TOKEN_AGOTADO";

/** Instante (ms) en que el token deja de ser válido. */
export function finVigenciaMs(token: TokenVigenciaInput): number {
  const tope = token._creationTime + VIGENCIA_MAX_MS;
  if (!token.fechaExpiracion) return tope;
  const declarada = new Date(token.fechaExpiracion).getTime();
  return Number.isNaN(declarada) ? tope : Math.min(tope, declarada);
}

/** Usos máximos efectivos: el declarado, nunca por encima de `USOS_MAX`. */
export function usosLimite(
  token: Pick<TokenVigenciaInput, "usosMaximos">,
): number {
  const declarado = token.usosMaximos;
  return declarado && declarado > 0 ? Math.min(declarado, USOS_MAX) : USOS_MAX;
}

export function motivoNoVigente(
  token: TokenVigenciaInput,
  ahoraMs: number,
): MotivoNoVigente | null {
  if (!token.activo) return "TOKEN_REVOCADO";
  if (ahoraMs >= finVigenciaMs(token)) return "TOKEN_EXPIRADO";
  if (token.usosActuales >= usosLimite(token)) return "TOKEN_AGOTADO";
  return null;
}

export function estaVigente(
  token: TokenVigenciaInput,
  ahoraMs: number,
): boolean {
  return motivoNoVigente(token, ahoraMs) === null;
}

/** Error legible cuando el destinatario del enlace es staff (D6). */
export const ERROR_ENLACE_SOLO_PACIENTES = {
  code: "ENLACE_SOLO_PACIENTES",
  message:
    "Los enlaces de acceso solo están disponibles para pacientes. Este usuario es profesional en alguna clínica y debe entrar con su email y contraseña.",
} as const;
