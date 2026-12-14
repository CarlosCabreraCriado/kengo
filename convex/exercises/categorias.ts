import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

/**
 * Nombres de categoría de unos pocos ejercicios, por índice (plan
 * `rendimiento`, S02): `exerciseCategories.by_exerciseId` + `db.get` de cada
 * categoría, memoizado. Para el catálogo entero (`listExercises`) sigue
 * siendo más barata una sola pasada por las dos tablas.
 *
 * El orden coincide con el de la lectura completa: dentro de un mismo
 * ejercicio, el índice devuelve las relaciones por `_creationTime`. Una
 * relación cuya categoría ya no existe se omite.
 */
export async function categoriasPorEjercicio(
  ctx: Pick<QueryCtx, "db">,
  exerciseIds: Id<"exercises">[],
): Promise<Map<Id<"exercises">, string[]>> {
  const nombres = new Map<Id<"categories">, string | null>();
  const resultado = new Map<Id<"exercises">, string[]>();

  for (const exerciseId of new Set(exerciseIds)) {
    const relaciones = await ctx.db
      .query("exerciseCategories")
      .withIndex("by_exerciseId", (q) => q.eq("exerciseId", exerciseId))
      .collect();
    const lista: string[] = [];
    for (const rel of relaciones) {
      if (!nombres.has(rel.categoryId)) {
        const cat = await ctx.db.get(rel.categoryId);
        nombres.set(rel.categoryId, cat?.nombreCategoria ?? null);
      }
      const nombre = nombres.get(rel.categoryId);
      if (nombre) lista.push(nombre);
    }
    resultado.set(exerciseId, lista);
  }
  return resultado;
}
