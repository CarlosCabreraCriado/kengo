/**
 * Inspección (solo lectura) de huérfanos que dejaron borrados de cuenta o de
 * clínica anteriores al plan `prelanzamiento` (S01): referencias a usuarios o
 * clínicas que ya no existen. No repara nada; si aparecen, la reparación se
 * escribe aparte y la lanza el usuario.
 *
 * Paginada por tabla para no pasar del límite de lectura en las grandes:
 *
 *   npx convex run migrations/inspectDeletionOrphans:inspect \
 *     '{"tabla":"weeklyPatientRollup","cursor":null}'
 *
 * y se repite con el `continueCursor` devuelto hasta `isDone: true`.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

const TABLAS = v.union(
  v.literal("clinics"),
  v.literal("clinicPaymentMethods"),
  v.literal("weeklyPatientRollup"),
  v.literal("monthlyPatientRollup"),
  v.literal("plans"),
);

export const inspect = internalQuery({
  args: {
    tabla: TABLAS,
    cursor: v.union(v.string(), v.null()),
    numItems: v.optional(v.number()),
  },
  handler: async (ctx, { tabla, cursor, numItems }) => {
    const pagina = await ctx.db
      .query(tabla)
      .paginate({ cursor, numItems: numItems ?? 500 });

    const existe = new Map<string, boolean>();
    const vivo = async (id: Id<"users"> | Id<"clinics"> | undefined) => {
      if (!id) return true;
      const cached = existe.get(id);
      if (cached !== undefined) return cached;
      const ok = (await ctx.db.get(id)) !== null;
      existe.set(id, ok);
      return ok;
    };

    const huerfanos: Array<{ id: string; motivo: string }> = [];
    for (const doc of pagina.page) {
      if (tabla === "clinics") {
        const c = doc as {
          _id: string;
          ownerUserId: Id<"users">;
          createdBy: Id<"users">;
        };
        if (!(await vivo(c.ownerUserId)))
          huerfanos.push({ id: c._id, motivo: "ownerUserId inexistente" });
        if (!(await vivo(c.createdBy)))
          huerfanos.push({ id: c._id, motivo: "createdBy inexistente" });
      } else if (tabla === "plans") {
        const p = doc as {
          _id: string;
          fisioId: Id<"users">;
          clinicId?: Id<"clinics">;
        };
        if (!(await vivo(p.fisioId)))
          huerfanos.push({ id: p._id, motivo: "fisioId inexistente" });
        if (!(await vivo(p.clinicId)))
          huerfanos.push({ id: p._id, motivo: "clinicId inexistente" });
      } else {
        const r = doc as { _id: string; clinicId: Id<"clinics"> };
        if (!(await vivo(r.clinicId)))
          huerfanos.push({ id: r._id, motivo: "clinicId inexistente" });
      }
    }

    return {
      tabla,
      revisados: pagina.page.length,
      huerfanos,
      continueCursor: pagina.continueCursor,
      isDone: pagina.isDone,
    };
  },
});
