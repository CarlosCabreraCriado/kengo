"use node";

/**
 * Elimina por completo un usuario por email: registros en Convex, registro en
 * Better-Auth (tablas internas del componente) y avatar en R2.
 *
 * Orquestador para entornos de prueba: crea pacientes/fisios ficticios y
 * límpialos después sin dejar huérfanos. Solo invocable desde Convex Dashboard
 * o CLI:
 *   npx convex run migrations/deleteUserByEmail:run '{"email":"x@y.com"}'
 *   npx convex run migrations/deleteUserByEmail:run '{"email":"x@y.com"}' --prod
 *
 * El borrado va por lotes en segundo plano (S02): Convex primero, por fases
 * (`users/deletionPhases.ts`); BA y R2 al final, en `finishAccountDeletion`.
 * Si BA o R2 fallan, se loguea el error (los huérfanos en R2 los recoge el
 * cron `cleanupOrphanR2Keys`).
 */

import { v } from "convex/values";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { internalAction } from "../_generated/server";
import { components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { r2Client, r2Bucket } from "../storage/r2Client";

type WhereClause = {
  field: string;
  value: string | number | boolean | string[] | number[] | null;
  operator?:
    | "lt"
    | "lte"
    | "gt"
    | "gte"
    | "eq"
    | "in"
    | "not_in"
    | "ne"
    | "contains"
    | "starts_with"
    | "ends_with";
  connector?: "AND" | "OR";
};

const BA_PAGE_SIZE = 200;

async function deleteAllBetterAuth(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any,
  model: string,
  where: WhereClause[],
): Promise<number> {
  let cursor: string | null = null;
  let total = 0;
  // Loop paginado — la primitiva del componente Better-Auth devuelve isDone.
  while (true) {
    const result: {
      count: number;
      isDone: boolean;
      continueCursor: string;
    } = await ctx.runMutation(components.betterAuth.adapter.deleteMany, {
      input: { model, where },
      paginationOpts: { numItems: BA_PAGE_SIZE, cursor },
    });
    total += result.count;
    if (result.isDone) break;
    cursor = result.continueCursor;
  }
  return total;
}

type ExternalSummary = {
  betterAuth: {
    sessions: number;
    accounts: number;
    twoFactor: number;
    oauthAccessTokens: number;
    oauthConsents: number;
    verifications: number;
    user: number;
    errors: string[];
  };
  r2: {
    status: "skipped" | "deleted" | "error";
    key: string | null;
    error: string | null;
  };
};

/**
 * Inicia el borrado por lotes de un usuario (plan `prelanzamiento`, S02): los
 * datos de Convex se borran por fases en `users/deletionPhases.ts` y, al
 * terminar, `finishAccountDeletion` limpia Better-Auth y R2.
 *
 * Se expone como helper para que el autoborrado desde la app lo reutilice
 * pasando el `userId` resuelto desde la sesión: el borrado vive en un único
 * sitio.
 */
export async function purgeUser(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any,
  target: {
    userId?: Id<"users">;
    email?: string;
    clinicasAPurgar?: Id<"clinics">[];
  },
): Promise<{ deletionId: Id<"accountDeletions"> }> {
  const deletionId: Id<"accountDeletions"> = await ctx.runMutation(
    internal.users.deletionPhases.startAccountDeletion,
    target,
  );
  return { deletionId };
}

/** Limpieza fuera de Convex: tablas de Better-Auth y avatar en R2. */
async function purgeExternal(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any,
  {
    email,
    externalId,
    avatarKey,
  }: { email: string; externalId: string; avatarKey: string | null },
): Promise<ExternalSummary> {
  const baStats = {
    sessions: 0,
    accounts: 0,
    twoFactor: 0,
    oauthAccessTokens: 0,
    oauthConsents: 0,
    verifications: 0,
    user: 0,
    errors: [] as string[],
  };

  // Better-Auth: borrar todas las tablas que referencian al usuario.
  const baCleanups: Array<{
    model: string;
    where: WhereClause[];
    key: keyof typeof baStats;
  }> = [
    {
      model: "session",
      where: [{ field: "userId", value: externalId }],
      key: "sessions",
    },
    {
      model: "account",
      where: [{ field: "userId", value: externalId }],
      key: "accounts",
    },
    {
      model: "twoFactor",
      where: [{ field: "userId", value: externalId }],
      key: "twoFactor",
    },
    {
      model: "oauthAccessToken",
      where: [{ field: "userId", value: externalId }],
      key: "oauthAccessTokens",
    },
    {
      model: "oauthConsent",
      where: [{ field: "userId", value: externalId }],
      key: "oauthConsents",
    },
    {
      model: "verification",
      where: [{ field: "identifier", value: email }],
      key: "verifications",
    },
  ];

  for (const step of baCleanups) {
    try {
      const count = await deleteAllBetterAuth(ctx, step.model, step.where);
      (baStats[step.key] as number) = count;
    } catch (err) {
      const msg = `BA[${step.model}]: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`[deleteUserByEmail] ${msg}`);
      baStats.errors.push(msg);
    }
  }

  // Borrar el usuario Better-Auth al final (si la fila aún existe).
  try {
    const userRes: { count: number; isDone: boolean; continueCursor: string } =
      await ctx.runMutation(components.betterAuth.adapter.deleteMany, {
        input: {
          model: "user",
          where: [{ field: "email", value: email }],
        },
        paginationOpts: { numItems: 5, cursor: null },
      });
    baStats.user = userRes.count;
  } catch (err) {
    const msg = `BA[user]: ${err instanceof Error ? err.message : String(err)}`;
    console.error(`[deleteUserByEmail] ${msg}`);
    baStats.errors.push(msg);
  }

  // R2: borrar avatar si tenía.
  let r2Status: "skipped" | "deleted" | "error" = "skipped";
  let r2Error: string | null = null;
  if (avatarKey) {
    try {
      const client = r2Client();
      await client.send(
        new DeleteObjectCommand({ Bucket: r2Bucket(), Key: avatarKey }),
      );
      r2Status = "deleted";
    } catch (err) {
      r2Status = "error";
      r2Error = err instanceof Error ? err.message : String(err);
      console.error(`[deleteUserByEmail] R2[${avatarKey}]: ${r2Error}`);
    }
  }

  return {
    betterAuth: baStats,
    r2: { status: r2Status, key: avatarKey, error: r2Error },
  };
}

/**
 * Última fase del borrado por lotes: la fila `users` ya no existe; se limpia
 * Better-Auth y R2 y se marca el borrado como terminado. Los fallos de BA/R2
 * se registran sin abortar (los huérfanos de R2 los recoge
 * `cleanupOrphanR2Keys`).
 */
export const finishAccountDeletion = internalAction({
  args: { deletionId: v.id("accountDeletions") },
  handler: async (ctx, { deletionId }) => {
    const d = await ctx.runQuery(internal.users.deletionPhases.getDeletion, {
      deletionId,
    });
    if (!d || d.terminadoEn !== undefined || d.fase !== "externo") return;
    const summary = await purgeExternal(ctx, {
      email: d.email,
      externalId: d.externalId,
      avatarKey: d.avatarKey ?? null,
    });
    await ctx.runMutation(internal.users.deletionPhases.markFinished, {
      deletionId,
    });
    console.info("[deleteUser] borrado terminado", {
      deletionId,
      userId: d.userId,
      ...summary,
    });
  },
});

/**
 * Entrada por CLI/dashboard. Sigue aceptando email para no romper el uso
 * documentado en la cabecera de este archivo. Inicia el borrado por lotes y
 * devuelve su id: el avance se ve en la tabla `accountDeletions`.
 */
export const run = internalAction({
  args: { email: v.string() },
  handler: async (ctx, args): Promise<{ deletionId: Id<"accountDeletions"> }> =>
    purgeUser(ctx, { email: args.email }),
});
