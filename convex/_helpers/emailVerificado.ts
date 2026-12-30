/**
 * Marca de email verificado en Better-Auth (plan `mantenimiento`, S03, D11).
 *
 * `users.emailVerified` es de Kengo; Better-Auth guarda la suya en su propio
 * `user`. Desde la 1.6.22, entrar por enlace mágico en una cuenta que
 * Better-Auth tiene sin verificar le borra la contraseña y las sesiones, así
 * que toda prueba de posesión del buzón se anota también allí.
 */
import { components } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export interface CuentaBetterAuth {
  _id: string;
  email: string;
  emailVerified: boolean;
}

const normalizar = (email: string) => email.toLowerCase().trim();

async function buscarCuenta(
  ctx: QueryCtx | MutationCtx,
  field: "_id" | "email",
  value: string,
): Promise<CuentaBetterAuth | null> {
  return (await ctx.runQuery(components.betterAuth.adapter.findOne, {
    model: "user",
    where: [{ field, value }],
  })) as CuentaBetterAuth | null;
}

export function cuentaPorEmail(ctx: QueryCtx | MutationCtx, email: string) {
  return buscarCuenta(ctx, "email", normalizar(email));
}

/** La cuenta de un `users`, o `null` si aún no la ha activado. */
export async function cuentaDeUsuario(
  ctx: QueryCtx | MutationCtx,
  user: Doc<"users">,
): Promise<CuentaBetterAuth | null> {
  if (user.externalId.startsWith("pending-")) return null;
  return await buscarCuenta(ctx, "_id", user.externalId);
}

/**
 * Antes el email se podía cambiar desde el perfil sin tocar Better-Auth: una
 * prueba sobre `users.email` solo vale para la cuenta si es el mismo buzón.
 */
export function mismoEmail(user: Doc<"users">, cuenta: CuentaBetterAuth) {
  return normalizar(user.email) === normalizar(cuenta.email);
}

/**
 * Marca la cuenta como verificada. Devuelve `false` si ya lo estaba.
 *
 * `revocarSesiones`: cierra las que hubiera de antes de la prueba. Hace falta
 * cuando quien demuestra el buzón puede no ser quien creó la cuenta: una vez
 * verificada, Better-Auth ya no las revocaría al entrar por enlace mágico.
 */
export async function marcarCuentaVerificada(
  ctx: MutationCtx,
  cuenta: CuentaBetterAuth,
  { revocarSesiones }: { revocarSesiones: boolean },
): Promise<boolean> {
  if (cuenta.emailVerified) return false;

  if (revocarSesiones) {
    let cursor: string | null = null;
    let terminado = false;
    while (!terminado) {
      const lote: { isDone: boolean; continueCursor: string } =
        await ctx.runMutation(components.betterAuth.adapter.deleteMany, {
          input: {
            model: "session",
            where: [{ field: "userId", value: cuenta._id }],
          },
          paginationOpts: { numItems: 200, cursor },
        });
      cursor = lote.continueCursor;
      terminado = lote.isDone;
    }
  }

  await ctx.runMutation(components.betterAuth.adapter.updateOne, {
    input: {
      model: "user",
      where: [{ field: "_id", value: cuenta._id }],
      update: { emailVerified: true, updatedAt: Date.now() },
    },
  });
  return true;
}
