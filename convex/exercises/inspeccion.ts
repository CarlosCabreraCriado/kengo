import { internalQuery } from "../_generated/server";

/**
 * Medida del catálogo para decidir D5 (plan `rendimiento`, S02). Solo lectura;
 * la lanza el usuario: `npx convex run exercises/inspeccion:medirCatalogo`.
 * `kbListExercises` aproxima el JSON que devuelve `listExercises` (sin
 * archivados y con los nombres de categoría embebidos).
 */
export const medirCatalogo = internalQuery({
  args: {},
  handler: async (ctx) => {
    const ejercicios = await ctx.db.query("exercises").collect();
    const relaciones = await ctx.db.query("exerciseCategories").collect();
    const categorias = await ctx.db.query("categories").collect();

    const nombre = new Map(categorias.map((c) => [c._id, c.nombreCategoria]));
    const porEjercicio = new Map<string, string[]>();
    for (const r of relaciones) {
      const n = nombre.get(r.categoryId);
      if (!n) continue;
      const arr = porEjercicio.get(r.exerciseId) ?? [];
      arr.push(n);
      porEjercicio.set(r.exerciseId, arr);
    }
    const visibles = ejercicios.filter((e) => e.archivado !== true);
    const payload = visibles.map((e) => ({
      ...e,
      categorias: porEjercicio.get(e._id) ?? [],
    }));

    return {
      ejercicios: ejercicios.length,
      visibles: visibles.length,
      archivados: ejercicios.length - visibles.length,
      relaciones: relaciones.length,
      categorias: categorias.length,
      kbListExercises: Math.round(JSON.stringify(payload).length / 1024),
    };
  },
});
