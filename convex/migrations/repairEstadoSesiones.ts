/**
 * Reparación: sesiones cerradas cuyo `estado` contradice sus propios totales
 * (p. ej. «completada» con 5 de 13). Las dejaba así
 * `recomputeAggregatesAndCheckAutoCloseImpl`, que refrescaba los conteos de
 * una sesión ya cerrada sin recalcular el estado (corregido en el plan
 * `rendimiento`, S09).
 *
 * Solo mira la coherencia interna (`estado` frente a `computeEstadoSesion` de
 * los totales guardados): NO recalcula esperados contra los planes de hoy, así
 * que no toca las sesiones cuyos totales difieren del cálculo actual porque los
 * planes cambiaron después (aceptadas como historia tal cual).
 *
 * Paginada; dry-run por defecto:
 *   npx convex run migrations/repairEstadoSesiones:run '{"cursor":null}'
 *   npx convex run migrations/repairEstadoSesiones:run '{"cursor":null,"apply":true}'
 * y se repite con el `continueCursor` devuelto hasta `isDone: true`.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_helpers/mutationWithTriggers";
import { computeEstadoSesion } from "../_helpers/sessionCounting";

export const run = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    apply: v.optional(v.boolean()),
    numItems: v.optional(v.number()),
  },
  handler: async (ctx, { cursor, apply = false, numItems }) => {
    const pagina = await ctx.db
      .query("sessions")
      .paginate({ cursor, numItems: numItems ?? 500 });

    const incoherentes: Array<{
      sessionId: string;
      fecha: string | undefined;
      antes: string;
      despues: string;
    }> = [];
    for (const s of pagina.page) {
      // Legacy sin fecha o sin totales: no hay contra qué comparar.
      if (s.estado === "en_curso" || s.fecha === undefined) continue;
      if (s.totalEsperados === undefined) continue;
      const estado = computeEstadoSesion({
        totalEsperados: s.totalEsperados,
        totalCompletados: s.totalCompletados ?? 0,
        totalExtras: s.totalExtras ?? 0,
      });
      if (estado === s.estado) continue;
      incoherentes.push({
        sessionId: s._id,
        fecha: s.fecha,
        antes: s.estado,
        despues: estado,
      });
      if (!apply) continue;
      await ctx.db.patch(s._id, { estado });
      await ctx.runMutation(internal.rollups.internal.recomputeDayAndPropagate, {
        pacienteId: s.pacienteId,
        fecha: s.fecha,
      });
      await ctx.scheduler.runAfter(0, internal.snapshots.internal.recomputePatient, {
        pacienteId: s.pacienteId,
      });
    }

    return {
      apply,
      revisadas: pagina.page.length,
      incoherentes,
      isDone: pagina.isDone,
      continueCursor: pagina.continueCursor,
    };
  },
});
