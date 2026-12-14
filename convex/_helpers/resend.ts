import type { Resend } from "resend";

/** Límite por defecto de un envío a Resend. */
export const RESEND_TIMEOUT_MS = 15_000;

type PayloadEmail = Parameters<Resend["emails"]["send"]>[0];

/** Subconjunto del cliente que se usa: facilita los tests. */
export interface EnviadorEmail {
  emails: { send: (payload: PayloadEmail) => Promise<{ error: unknown }> };
}

/**
 * `resend.emails.send` con un límite de tiempo. El SDK no acepta
 * `AbortSignal`, así que se compite con un temporizador: si Resend no
 * contesta, se devuelve `{ error }` con el mismo contrato que el SDK y el
 * action sigue su camino de error en vez de agotar su tiempo.
 */
export async function enviarConLimite(
  resend: EnviadorEmail,
  payload: PayloadEmail,
  ms: number = RESEND_TIMEOUT_MS,
): Promise<{ error: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<{ error: unknown }>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          error: {
            name: "timeout",
            message: `Resend no respondió en ${ms} ms`,
          },
        }),
      ms,
    );
  });
  try {
    return await Promise.race([resend.emails.send(payload), limite]);
  } finally {
    clearTimeout(timer);
  }
}
