/**
 * Marca como verificados en Better-Auth a los usuarios que ya demostraron su
 * email en Kengo (plan `mantenimiento`, S03, D11). Va ANTES de subir a
 * Better-Auth 1.6: esa versión borra la contraseña y las sesiones de quien
 * entra por enlace mágico con el email sin verificar.
 *
 * Solo cuentan pruebas de posesión del buzón: `users.emailVerified`, un código
 * de verificación usado o uno de recuperación usado. Quien no tiene ninguna se
 * queda como está, que es justo el caso del ataque.
 *
 * Simulación (no escribe nada) y ejecución; se repite la simulación hasta que
 * `porMarcar` sea 0:
 *
 *   npx convex run migrations/marcarEmailsVerificados:run '{}'
 *   npx convex run migrations/marcarEmailsVerificados:run '{"apply":true}'
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  type MutationCtx,
} from "../_generated/server";
import {
  cuentaDeUsuario,
  marcarCuentaVerificada,
  mismoEmail,
} from "../_helpers/emailVerificado";

const RECUENTOS_A_CERO = {
  revisados: 0,
  /** Con prueba y sin marcar en Better-Auth. Con `apply`, los que se marcan. */
  porMarcar: 0,
  /** De `porMarcar`, los que solo lo prueban con un código usado. */
  porMarcarSoloPorCodigo: 0,
  yaVerificados: 0,
  sinPrueba: 0,
  /** `users` y Better-Auth tienen emails distintos: la prueba no vale. */
  emailDistinto: 0,
  /** Pacientes que todavía no han activado su cuenta. */
  sinActivar: 0,
  /** El `externalId` no existe en Better-Auth. */
  sinCuenta: 0,
};

type Recuentos = typeof RECUENTOS_A_CERO;

async function tieneCodigoUsado(
  ctx: MutationCtx,
  user: Doc<"users">,
): Promise<boolean> {
  const verificacion = await ctx.db
    .query("verificationCodes")
    .withIndex("by_userId", (q) => q.eq("userId", user._id))
    .collect();
  if (verificacion.some((c) => c.usado)) return true;

  const recuperacion = await ctx.db
    .query("recoveryCodes")
    .withIndex("by_email", (q) => q.eq("email", user.email.toLowerCase()))
    .collect();
  return recuperacion.some((c) => c.usado);
}

export const pagina = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    apply: v.optional(v.boolean()),
    numItems: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const lote = await ctx.db
      .query("users")
      .paginate({ cursor: args.cursor, numItems: args.numItems ?? 50 });

    const recuentos: Recuentos = { ...RECUENTOS_A_CERO };
    for (const user of lote.page) {
      recuentos.revisados++;
      if (user.externalId.startsWith("pending-")) {
        recuentos.sinActivar++;
        continue;
      }
      const cuenta = await cuentaDeUsuario(ctx, user);
      if (!cuenta) {
        recuentos.sinCuenta++;
        continue;
      }
      if (cuenta.emailVerified) {
        recuentos.yaVerificados++;
        continue;
      }
      if (!mismoEmail(user, cuenta)) {
        recuentos.emailDistinto++;
        continue;
      }
      if (!user.emailVerified && !(await tieneCodigoUsado(ctx, user))) {
        recuentos.sinPrueba++;
        continue;
      }

      recuentos.porMarcar++;
      if (!user.emailVerified) recuentos.porMarcarSoloPorCodigo++;
      if (args.apply !== true) continue;

      await marcarCuentaVerificada(ctx, cuenta, { revocarSesiones: false });
      if (!user.emailVerified) {
        await ctx.db.patch(user._id, { emailVerified: true });
      }
    }

    return {
      recuentos,
      continueCursor: lote.continueCursor,
      isDone: lote.isDone,
    };
  },
});

export const run = internalAction({
  args: { apply: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<Recuentos & { aplicado: boolean }> => {
    const aplicado = args.apply === true;
    const total: Recuentos = { ...RECUENTOS_A_CERO };
    let cursor: string | null = null;
    let terminado = false;
    while (!terminado) {
      const lote: {
        recuentos: Recuentos;
        continueCursor: string;
        isDone: boolean;
      } = await ctx.runMutation(
        internal.migrations.marcarEmailsVerificados.pagina,
        { cursor, apply: aplicado },
      );
      for (const clave of Object.keys(total) as (keyof Recuentos)[]) {
        total[clave] += lote.recuentos[clave];
      }
      cursor = lote.continueCursor;
      terminado = lote.isDone;
    }
    return { aplicado, ...total };
  },
});
