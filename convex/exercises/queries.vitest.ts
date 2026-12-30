/**
 * Lecturas del catálogo (plan `rendimiento`, S02): exigen sesión y resuelven
 * las categorías por índice con el mismo resultado que la lectura completa.
 */
import type { FunctionArgs } from "convex/server";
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

describe("listExercisesPage", () => {
  /** Seis ejercicios visibles, uno archivado y dos categorías. */
  async function sembrar(t: T) {
    const usuario = await crearUsuario(t);
    const otro = await crearUsuario(t);
    const datos = await t.run(async (ctx) => {
      const crearCategoria = (nombreCategoria: string) =>
        ctx.db.insert("categories", { nombreCategoria });
      const hombro = await crearCategoria("Hombro");
      const rodilla = await crearCategoria("Rodilla");
      const crear = async (
        nombreEjercicio: string,
        categorias: Id<"categories">[] = [],
        archivado?: boolean,
      ) => {
        const id = await ctx.db.insert("exercises", {
          tipo: "repeticiones",
          nombreEjercicio,
          archivado,
        });
        for (const categoryId of categorias) {
          await ctx.db.insert("exerciseCategories", {
            exerciseId: id,
            categoryId,
          });
        }
        return id;
      };
      // Desordenados a propósito.
      const zancada = await crear("Zancada", [rodilla]);
      const elevacion = await crear("Elevación lateral", [hombro]);
      await crear("Ángel en pared", [hombro, rodilla]);
      const sentadilla = await crear("Sentadilla", [rodilla]);
      await crear("Plancha");
      await crear("Puente lateral");
      const archivado = await crear("Lateral antiguo", [hombro], true);

      const favorito = (userId: Id<"users">, exerciseId: Id<"exercises">) =>
        ctx.db.insert("exerciseFavorites", { userId, exerciseId });
      await favorito(usuario._id, zancada);
      await favorito(usuario._id, elevacion);
      await favorito(usuario._id, archivado);
      await favorito(otro._id, sentadilla);
      return { hombro, rodilla };
    });
    const yo = comoUsuario(t, usuario);
    const pedir = async (
      args: Partial<
        FunctionArgs<typeof api.exercises.queries.listExercisesPage>
      > = {},
    ) => {
      const r = await yo.query(api.exercises.queries.listExercisesPage, {
        page: 1,
        pageSize: 24,
        ...args,
      });
      return { nombres: r.ejercicios.map((e) => e.nombreEjercicio), ...r };
    };
    return { ...datos, pedir };
  }

  it("sin sesión falla", async () => {
    await expect(
      crearT().query(api.exercises.queries.listExercisesPage, {
        page: 1,
        pageSize: 24,
      }),
    ).rejects.toThrow();
  });

  it("sin filtros trae los no archivados por orden alfabético, con sus categorías", async () => {
    const { pedir } = await sembrar(crearT());
    const r = await pedir();
    expect(r.nombres).toEqual([
      "Ángel en pared",
      "Elevación lateral",
      "Plancha",
      "Puente lateral",
      "Sentadilla",
      "Zancada",
    ]);
    expect(r.total).toBe(6);
    expect(r.ejercicios[0].categorias).toEqual(["Hombro", "Rodilla"]);
    expect(r.ejercicios[2].categorias).toEqual([]);

    const alReves = await pedir({ sort: "-nombre" });
    expect(alReves.nombres).toEqual([...r.nombres].reverse());
  });

  it("busca por cualquier parte del nombre, sin distinguir mayúsculas", async () => {
    const { pedir } = await sembrar(crearT());
    const r = await pedir({ search: "  LATERAL " });
    expect(r.nombres).toEqual(["Elevación lateral", "Puente lateral"]);
    expect(r.total).toBe(2);
  });

  it("varias categorías suman, sin repetir ejercicios", async () => {
    const { pedir, hombro, rodilla } = await sembrar(crearT());
    expect((await pedir({ categoryIds: [hombro] })).nombres).toEqual([
      "Ángel en pared",
      "Elevación lateral",
    ]);
    expect((await pedir({ categoryIds: [hombro, rodilla] })).nombres).toEqual([
      "Ángel en pared",
      "Elevación lateral",
      "Sentadilla",
      "Zancada",
    ]);
  });

  it("los favoritos son los míos, y se combinan con los demás filtros", async () => {
    const { pedir, hombro } = await sembrar(crearT());
    expect((await pedir({ soloFavoritos: true })).nombres).toEqual([
      "Elevación lateral",
      "Zancada",
    ]);
    expect(
      (await pedir({ soloFavoritos: true, categoryIds: [hombro] })).nombres,
    ).toEqual(["Elevación lateral"]);
    const nada = await pedir({ soloFavoritos: true, search: "plancha" });
    expect(nada).toMatchObject({ nombres: [], total: 0 });
  });

  it("pagina, y al pasarse de la última devuelve la última", async () => {
    const { pedir } = await sembrar(crearT());
    const segunda = await pedir({ page: 2, pageSize: 4 });
    expect(segunda.nombres).toEqual(["Sentadilla", "Zancada"]);
    expect(segunda.total).toBe(6);
    expect((await pedir({ page: 9, pageSize: 4 })).nombres).toEqual(
      segunda.nombres,
    );
  });

  it("no deja pedir el catálogo entero de una vez", async () => {
    const t = crearT();
    const { pedir } = await sembrar(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert("exercises", {
          tipo: "repeticiones",
          nombreEjercicio: `Relleno ${i}`,
        });
      }
    });
    const r = await pedir({ pageSize: 1000 });
    expect(r.ejercicios).toHaveLength(48);
    expect(r.total).toBe(66);
  });
});
