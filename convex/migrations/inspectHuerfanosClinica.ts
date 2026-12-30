/**
 * Inspección (solo lectura) de restos de clínicas purgadas antes de que la
 * purga fuera con triggers y por lotes (plan `prelanzamiento`, S03):
 *
 *   - `clinicMetricsSnapshot` cuya clínica ya no existe;
 *   - namespaces del agregado `plansByClinicActive` cuya clínica ya no existe
 *     (solo en la primera página, `cursor: null`).
 *
 * No repara nada; si aparecen, la reparación se escribe aparte y la lanza el
 * usuario. Paginada:
 *
 *   npx convex run migrations/inspectHuerfanosClinica:inspect '{"cursor":null}'
 *
 * y se repite con el `continueCursor` devuelto hasta `isDone: true`.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { plansByClinicActive } from "../aggregates/plansByClinicActive";

export const inspect = internalQuery({
  args: {
    cursor: v.union(v.string(), v.null()),
    numItems: v.optional(v.number()),
  },
  handler: async (ctx, { cursor, numItems }) => {
    const existe = new Map<string, boolean>();
    const viva = async (id: Id<"clinics">) => {
      const cached = existe.get(id);
      if (cached !== undefined) return cached;
      const ok = (await ctx.db.get(id)) !== null;
      existe.set(id, ok);
      return ok;
    };

    const pagina = await ctx.db
      .query("clinicMetricsSnapshot")
      .paginate({ cursor, numItems: numItems ?? 500 });
    const snapshots: Array<{
      id: Id<"clinicMetricsSnapshot">;
      clinicId: Id<"clinics">;
    }> = [];
    for (const s of pagina.page) {
      if (!(await viva(s.clinicId)))
        snapshots.push({ id: s._id, clinicId: s.clinicId });
    }

    // Una entrada por clínica con plan activo: son pocas, se listan de una vez.
    const namespaces: Array<Id<"clinics">> = [];
    if (cursor === null) {
      for await (const clinicId of plansByClinicActive.iterNamespaces(ctx)) {
        if (!(await viva(clinicId))) namespaces.push(clinicId);
      }
    }

    return {
      revisados: pagina.page.length,
      clinicMetricsSnapshot: snapshots,
      plansByClinicActive: cursor === null ? namespaces : null,
      continueCursor: pagina.continueCursor,
      isDone: pagina.isDone,
    };
  },
});
