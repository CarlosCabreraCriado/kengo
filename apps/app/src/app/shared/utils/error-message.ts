/**
 * Mensaje legible de un error capturado: el de un `ConvexError`
 * (`data.message`), el de un `Error` o, si no trae ninguno, `porDefecto`.
 */
export function mensajeDeError(err: unknown, porDefecto: string): string {
  const e = err as
    | { data?: { message?: string }; message?: string }
    | null
    | undefined;
  return e?.data?.message || e?.message || porDefecto;
}
