/**
 * Guarda de la sincronización con Directus (plan `prelanzamiento`, S05): una
 * respuesta vacía o truncada no archiva el catálogo ni borra relaciones.
 */
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { crearT, type T } from "../test.setup";
import { conjuntoVivoSospechoso } from "./internal";

async function catalogo(t: T, n: number): Promise<Id<"exercises">[]> {
  return await t.run(async (ctx) => {
    const categoria = await ctx.db.insert("categories", {
      nombreCategoria: "Hombro",
      directusId: 1,
    });
    const ids: Id<"exercises">[] = [];
    for (let i = 1; i <= n; i++) {
      const id = await ctx.db.insert("exercises", {
        tipo: "repeticiones",
        nombreEjercicio: `Ejercicio ${i}`,
        directusId: i,
        archivado: false,
      });
      await ctx.db.insert("exerciseCategories", {
        exerciseId: id,
        categoryId: categoria,
        directusId: 100 + i,
      });
      ids.push(id);
    }
    return ids;
  });
}

async function estado(t: T) {
  return await t.run(async (ctx) => ({
    archivados: (await ctx.db.query("exercises").collect()).filter(
      (e) => e.archivado === true,
    ).length,
    relaciones: (await ctx.db.query("exerciseCategories").collect()).length,
  }));
}

describe("conjuntoVivoSospechoso", () => {
  it("solo marca respuestas vacías o por debajo de la mitad cuando hay catálogo", () => {
    expect(conjuntoVivoSospechoso(0, 0)).toBe(false);
    expect(conjuntoVivoSospechoso(0, 10)).toBe(true);
    expect(conjuntoVivoSospechoso(4, 10)).toBe(true);
    expect(conjuntoVivoSospechoso(5, 10)).toBe(false);
    expect(conjuntoVivoSospechoso(12, 10)).toBe(false);
  });
});

describe("archiveMissingExercises / removeMissingExerciseCategories", () => {
  it("con respuesta vacía de Directus no archiva ni borra nada", async () => {
    const t = crearT();
    await catalogo(t, 4);

    await expect(
      t.mutation(internal.sync.internal.archiveMissingExercises, {
        aliveDirectusIds: [],
      }),
    ).rejects.toThrow(/se aborta el archivado/);
    await expect(
      t.mutation(internal.sync.internal.removeMissingExerciseCategories, {
        aliveDirectusIds: [],
      }),
    ).rejects.toThrow(/se aborta el borrado/);

    expect(await estado(t)).toEqual({ archivados: 0, relaciones: 4 });
  });

  it("con una respuesta por debajo del 50 % tampoco toca el catálogo", async () => {
    const t = crearT();
    await catalogo(t, 4);

    await expect(
      t.mutation(internal.sync.internal.archiveMissingExercises, {
        aliveDirectusIds: [1],
      }),
    ).rejects.toThrow();
    await expect(
      t.mutation(internal.sync.internal.removeMissingExerciseCategories, {
        aliveDirectusIds: [101],
      }),
    ).rejects.toThrow();

    expect(await estado(t)).toEqual({ archivados: 0, relaciones: 4 });
  });

  it("con una respuesta normal sigue archivando lo que desaparece", async () => {
    const t = crearT();
    const ids = await catalogo(t, 4);

    const arch = await t.mutation(
      internal.sync.internal.archiveMissingExercises,
      { aliveDirectusIds: [1, 2, 3] },
    );
    const rem = await t.mutation(
      internal.sync.internal.removeMissingExerciseCategories,
      { aliveDirectusIds: [101, 102, 103] },
    );

    expect(arch).toEqual({ archived: 1 });
    expect(rem).toEqual({ removed: 1 });
    const cuarto = await t.run(async (ctx) => ctx.db.get(ids[3]));
    expect(cuarto?.archivado).toBe(true);
    expect(await estado(t)).toEqual({ archivados: 1, relaciones: 3 });
  });
});
