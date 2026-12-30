import { v } from "convex/values";
import { query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { getAuthenticatedUser } from "../_helpers/permissions";
import { categoriasPorEjercicio } from "./categorias";

/**
 * Helper: enriquece el catálogo completo con sus nombres de categoría.
 * Carga todas las relaciones y categorías en 2 queries (sin N+1). Solo para
 * `listExercises`: para uno o pocos ejercicios, `categoriasPorEjercicio`.
 */
async function enrichWithCategories(
  ctx: QueryCtx,
  exercises: Doc<"exercises">[],
) {
  if (exercises.length === 0) return [];

  const allExCats = await ctx.db.query("exerciseCategories").collect();
  const allCats = await ctx.db.query("categories").collect();

  const catMap = new Map<string, string>();
  for (const c of allCats) {
    catMap.set(c._id, c.nombreCategoria);
  }

  const exCatMap = new Map<string, string[]>();
  for (const ec of allExCats) {
    const name = catMap.get(ec.categoryId);
    if (name) {
      const arr = exCatMap.get(ec.exerciseId) ?? [];
      arr.push(name);
      exCatMap.set(ec.exerciseId, arr);
    }
  }

  return exercises.map((e) => ({
    ...e,
    categorias: exCatMap.get(e._id) ?? [],
  }));
}

export const listCategories = query({
  args: {},
  handler: async (ctx) => {
    await getAuthenticatedUser(ctx);
    return await ctx.db.query("categories").collect();
  },
});

/** Tope de ejercicios por página de `listExercisesPage`. */
const MAX_PAGE_SIZE = 48;

/**
 * Ejercicios que cumplen los filtros por relación (categorías y favoritos), sin
 * mirar aún el nombre ni si están archivados. Con filtros se leen solo los que
 * tocan, por índice; sin ellos, el catálogo entero.
 */
async function candidatos(
  ctx: QueryCtx,
  categoryIds: Id<"categories">[],
  favoritosDe: Id<"users"> | null,
): Promise<Doc<"exercises">[]> {
  const conjuntos: Set<Id<"exercises">>[] = [];

  if (categoryIds.length > 0) {
    const relaciones = await Promise.all(
      [...new Set(categoryIds)].map((categoryId) =>
        ctx.db
          .query("exerciseCategories")
          .withIndex("by_categoryId", (q) => q.eq("categoryId", categoryId))
          .collect(),
      ),
    );
    conjuntos.push(new Set(relaciones.flat().map((r) => r.exerciseId)));
  }
  if (favoritosDe) {
    const favoritos = await ctx.db
      .query("exerciseFavorites")
      .withIndex("by_userId", (q) => q.eq("userId", favoritosDe))
      .collect();
    conjuntos.push(new Set(favoritos.map((f) => f.exerciseId)));
  }

  const [primero, ...resto] = conjuntos;
  if (!primero) return await ctx.db.query("exercises").collect();
  const ids = [...primero].filter((id) => resto.every((c) => c.has(id)));
  const ejercicios = await Promise.all(ids.map((id) => ctx.db.get(id)));
  return ejercicios.filter((e) => e !== null);
}

/**
 * Una página del catálogo ya filtrada y ordenada (D9 del plan `rendimiento`):
 * unos 13 KB frente a los 376 KB de `listExercises`, que se conserva para las
 * apps instaladas.
 *
 * - `search`: parte del nombre, sin distinguir mayúsculas.
 * - `categoryIds`: basta con que tenga una de ellas.
 * - `page` empieza en 1; si se pasa de la última, devuelve la última.
 */
export const listExercisesPage = query({
  args: {
    search: v.optional(v.string()),
    categoryIds: v.optional(v.array(v.id("categories"))),
    soloFavoritos: v.optional(v.boolean()),
    sort: v.optional(v.union(v.literal("nombre"), v.literal("-nombre"))),
    page: v.number(),
    pageSize: v.number(),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const texto = args.search?.trim().toLowerCase() ?? "";
    const sentido = args.sort === "-nombre" ? -1 : 1;

    const encontrados = (
      await candidatos(
        ctx,
        args.categoryIds ?? [],
        args.soloFavoritos ? user._id : null,
      )
    )
      .filter(
        (e) =>
          e.archivado !== true &&
          e.nombreEjercicio.toLowerCase().includes(texto),
      )
      .sort(
        (a, b) =>
          sentido * a.nombreEjercicio.localeCompare(b.nombreEjercicio, "es"),
      );

    const porPagina = Math.min(
      Math.max(1, Math.floor(args.pageSize)),
      MAX_PAGE_SIZE,
    );
    const ultima = Math.max(1, Math.ceil(encontrados.length / porPagina));
    const pagina = Math.min(Math.max(1, Math.floor(args.page)), ultima);
    const visibles = encontrados.slice(
      (pagina - 1) * porPagina,
      pagina * porPagina,
    );
    const categorias = await categoriasPorEjercicio(
      ctx,
      visibles.map((e) => e._id),
    );
    return {
      ejercicios: visibles.map((e) => ({
        ...e,
        categorias: categorias.get(e._id) ?? [],
      })),
      total: encontrados.length,
    };
  },
});

/**
 * Catálogo completo. La app web usa `listExercisesPage`; esta la siguen
 * llamando las apps de iOS y Android ya instaladas.
 */
export const listExercises = query({
  args: {
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // El catálogo solo se sirve con sesión (plan `rendimiento`, S02); el
    // cliente ya hace `skip` sin usuario.
    await getAuthenticatedUser(ctx);
    let exercises: Doc<"exercises">[];

    if (args.search && args.search.trim().length > 0) {
      exercises = await ctx.db
        .query("exercises")
        .withSearchIndex("search_nombre", (q) =>
          q.search("nombreEjercicio", args.search!),
        )
        .collect();
    } else {
      exercises = await ctx.db.query("exercises").collect();
    }

    // Excluir archivados del catálogo. `getExerciseById` los sigue resolviendo
    // para que sigan siendo visibles dentro de planes/rutinas existentes.
    exercises = exercises.filter((e) => e.archivado !== true);

    return await enrichWithCategories(ctx, exercises);
  },
});

export const listFavorites = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];

    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", identity.subject))
      .unique();
    if (!user) return [];

    const favorites = await ctx.db
      .query("exerciseFavorites")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .collect();

    return favorites.map((f) => f.exerciseId);
  },
});

export const getExerciseById = query({
  args: { exerciseId: v.id("exercises") },
  handler: async (ctx, args) => {
    await getAuthenticatedUser(ctx);
    // Resuelve también archivados: siguen visibles en planes/rutinas antiguos.
    const exercise = await ctx.db.get(args.exerciseId);
    if (!exercise) return null;
    const categorias = await categoriasPorEjercicio(ctx, [exercise._id]);
    return { ...exercise, categorias: categorias.get(exercise._id) ?? [] };
  },
});
