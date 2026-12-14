/**
 * Inspección (solo lectura) de los campos que el esquema aún declara
 * «opcionales durante la migración» (plan `rendimiento`, S09):
 *
 *   - `tipo` ausente en `exercises`, `planExercises` y `routineExercises`;
 *   - rutinas `visibilidad: "clinica"` sin `clinicId` (las privadas no lo
 *     llevan por diseño, así que el campo no puede ser obligatorio).
 *
 * Un campo solo se promueve a obligatorio con 0 pendientes. (`conversations.
 * archivedAt` dio 0 y se eliminó del esquema en la misma sesión.)
 *
 *   npx convex run migrations/inspectPendientes:inspect
 */

import { internalQuery } from "../_generated/server";

export const inspect = internalQuery({
  args: {},
  handler: async (ctx) => {
    const sinTipo = async (
      tabla: "exercises" | "planExercises" | "routineExercises",
    ) => {
      let total = 0;
      let pendientes = 0;
      for await (const doc of ctx.db.query(tabla)) {
        total += 1;
        if (doc.tipo === undefined) pendientes += 1;
      }
      return { total, pendientes };
    };

    let rutinasClinicaSinClinicId = 0;
    for await (const r of ctx.db
      .query("routines")
      .withIndex("by_visibilidad", (q) => q.eq("visibilidad", "clinica"))) {
      if (r.clinicId === undefined) rutinasClinicaSinClinicId += 1;
    }

    return {
      exercisesSinTipo: await sinTipo("exercises"),
      planExercisesSinTipo: await sinTipo("planExercises"),
      routineExercisesSinTipo: await sinTipo("routineExercises"),
      rutinasClinicaSinClinicId,
    };
  },
});
