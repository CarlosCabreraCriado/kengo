import { v } from "convex/values";
import { query, internalQuery } from "../_generated/server";
import { Id } from "../_generated/dataModel";
import { getAuthenticatedUser } from "../_helpers/permissions";
import {
  assertCanAccessPaciente,
  esPacientePuro,
} from "../_helpers/authorization";
import {
  estaVigente,
  finVigenciaMs,
  usosLimite,
} from "../_helpers/accessTokenVigencia";

function buildUrl(token: string): string {
  const appUrl = (process.env["APP_URL"] as string) || "https://kengoapp.com";
  return `${appUrl}/magic?t=${token}`;
}

export const listByUser = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    await assertCanAccessPaciente(ctx, user._id, args.userId);

    const targetId = args.userId;
    // D6: el staff no tiene enlaces; los que se le emitieran antes de la regla
    // no se muestran (y `validateAndConsume` ya los rechaza).
    if (!(await esPacientePuro(ctx, targetId))) return { data: [] };

    const ahora = Date.now();
    const tokens = await ctx.db
      .query("accessTokens")
      .withIndex("by_userId", (q) => q.eq("userId", targetId))
      .collect();

    const data = tokens
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((t) => ({
        id: t._id as string,
        tokenPreview: `...${t.token.slice(-8)}`,
        url: buildUrl(t.token),
        usosActuales: t.usosActuales,
        // Valores efectivos (D9): también para los tokens antiguos sin topes.
        usosMaximos: usosLimite(t),
        fechaExpiracion: new Date(finVigenciaMs(t)).toISOString(),
        dateCreated: new Date(t._creationTime).toISOString(),
        ultimoUso: t.ultimoUso ?? null,
        // El cliente instalado elige `data.find(t => t.activo)` y, si no hay,
        // crea uno nuevo: `activo` refleja la vigencia real, no solo la
        // revocación.
        activo: estaVigente(t, ahora),
      }));

    return { data };
  },
});

export const getByToken = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("accessTokens")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();
  },
});
