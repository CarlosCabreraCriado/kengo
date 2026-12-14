/**
 * `inspectPendientes` cuenta solo lo que bloquea promover un campo
 * (plan `rendimiento`, S09): las rutinas privadas sin `clinicId` no cuentan.
 */
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import { crearClinica, crearT, crearUsuario } from "../test.setup";

describe("migrations/inspectPendientes", () => {
  it("cuenta tipo ausente y rutinas de clínica sin clinicId", async () => {
    const t = crearT();
    const autor = await crearUsuario(t);
    const clinica = await crearClinica(t, autor);
    await t.run(async (ctx) => {
      await ctx.db.insert("exercises", { nombreEjercicio: "Sin tipo" });
      await ctx.db.insert("exercises", {
        nombreEjercicio: "Con tipo",
        tipo: "repeticiones",
      });
      await ctx.db.insert("routines", {
        nombre: "Privada",
        autorId: autor._id,
        visibilidad: "privado",
      });
      await ctx.db.insert("routines", {
        nombre: "De clínica",
        autorId: autor._id,
        visibilidad: "clinica",
        clinicId: clinica._id,
      });
    });

    const res = await t.query(internal.migrations.inspectPendientes.inspect, {});
    expect(res.exercisesSinTipo).toEqual({ total: 2, pendientes: 1 });
    expect(res.planExercisesSinTipo).toEqual({ total: 0, pendientes: 0 });
    expect(res.rutinasClinicaSinClinicId).toBe(0);
  });
});
