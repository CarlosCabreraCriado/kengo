/**
 * Lecturas del catálogo (plan `rendimiento`, S02): exigen sesión y resuelven
 * las categorías por índice con el mismo resultado que la lectura completa.
 */
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { comoUsuario, crearT, crearUsuario, type T } from "../test.setup";

async function catalogo(t: T) {
  return await t.run(async (ctx) => {
    const hombro = await ctx.db.insert("categories", {
      nombreCategoria: "Hombro",
    });
    const rodilla = await ctx.db.insert("categories", {
      nombreCategoria: "Rodilla",
    });
    const borrada = await ctx.db.insert("categories", {
      nombreCategoria: "Borrada",
    });

    const activo = await ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: "Activo",
    });
    const archivado = await ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: "Archivado",
      archivado: true,
    });
    const sinCategoria = await ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: "Sin categoría",
    });

    const rel = (exerciseId: Id<"exercises">, categoryId: Id<"categories">) =>
      ctx.db.insert("exerciseCategories", { exerciseId, categoryId });
    await rel(activo, hombro);
    await rel(archivado, rodilla);
    await rel(activo, rodilla);
    await rel(activo, borrada);
    await ctx.db.delete(borrada);

    return { activo, archivado, sinCategoria };
  });
}

describe("catálogo de ejercicios", () => {
  it("sin sesión, las lecturas del catálogo fallan", async () => {
    const t = crearT();
    const { activo } = await catalogo(t);

    await expect(
      t.query(api.exercises.queries.listExercises, {}),
    ).rejects.toThrow();
    await expect(
      t.query(api.exercises.queries.listCategories, {}),
    ).rejects.toThrow();
    await expect(
      t.query(api.exercises.queries.getExerciseById, { exerciseId: activo }),
    ).rejects.toThrow();
  });

  it("getExerciseById resuelve categorías por índice, también de archivados", async () => {
    const t = crearT();
    const { activo, archivado, sinCategoria } = await catalogo(t);
    const yo = comoUsuario(t, await crearUsuario(t));

    const a = await yo.query(api.exercises.queries.getExerciseById, {
      exerciseId: activo,
    });
    expect(a?.categorias).toEqual(["Hombro", "Rodilla"]);

    const b = await yo.query(api.exercises.queries.getExerciseById, {
      exerciseId: archivado,
    });
    expect(b?.nombreEjercicio).toBe("Archivado");
    expect(b?.categorias).toEqual(["Rodilla"]);

    const c = await yo.query(api.exercises.queries.getExerciseById, {
      exerciseId: sinCategoria,
    });
    expect(c?.categorias).toEqual([]);
  });

  it("listExercises excluye archivados y trae las mismas categorías que el detalle", async () => {
    const t = crearT();
    const { activo } = await catalogo(t);
    const yo = comoUsuario(t, await crearUsuario(t));

    const lista = await yo.query(api.exercises.queries.listExercises, {});
    expect(lista.map((e) => e.nombreEjercicio).sort()).toEqual([
      "Activo",
      "Sin categoría",
    ]);

    const detalle = await yo.query(api.exercises.queries.getExerciseById, {
      exerciseId: activo,
    });
    expect(lista.find((e) => e._id === activo)?.categorias).toEqual(
      detalle?.categorias,
    );
  });

  it("routines.getById trae las categorías de sus ejercicios", async () => {
    const t = crearT();
    const { activo, archivado } = await catalogo(t);
    const autor = await crearUsuario(t);
    const routineId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("routines", {
        nombre: "Rutina",
        autorId: autor._id,
        visibilidad: "privado",
      });
      await ctx.db.insert("routineExercises", {
        tipo: "repeticiones",
        routineId: id,
        exerciseId: activo,
        sort: 0,
      });
      await ctx.db.insert("routineExercises", {
        tipo: "repeticiones",
        routineId: id,
        exerciseId: archivado,
        sort: 1,
      });
      return id;
    });

    const rutina = await comoUsuario(t, autor).query(
      api.routines.queries.getById,
      {
        routineId,
      },
    );
    expect(rutina.ejercicios.map((e) => e.ejercicio?.categorias)).toEqual([
      ["Hombro", "Rodilla"],
      ["Rodilla"],
    ]);
  });
});
