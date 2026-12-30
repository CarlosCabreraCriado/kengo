/**
 * Idempotencia de las alertas por evento de sesión (plan `rendimiento`, S03).
 *
 * `createCommentAlert` y `createDolorAltoAlert` no duplican al reintentar;
 * las alertas de otra ejecución, sesión o paciente no interfieren.
 */
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

async function escenario(t: T) {
  const clinica = await crearClinica(t);
  const paciente = await crearUsuario(t);
  const otro = await crearUsuario(t);
  await crearMembresia(t, paciente, clinica, "paciente");
  await crearMembresia(t, otro, clinica, "paciente");
  return await t.run(async (ctx) => {
    const exerciseId = await ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: "Sentadilla",
    });
    const planId = await ctx.db.insert("plans", {
      titulo: "Plan",
      estado: "activo",
      pacienteId: paciente._id,
      fisioId: clinica.ownerUserId!,
      clinicId: clinica._id,
      fechaInicio: "2026-12-01",
      version: 1,
    });
    const planExerciseId = await ctx.db.insert("planExercises", {
      tipo: "repeticiones",
      planId,
      exerciseId,
      sort: 0,
    });
    const nuevaSesion = () =>
      ctx.db.insert("sessions", {
        pacienteId: paciente._id,
        clinicId: clinica._id,
        fecha: "2026-12-14",
        fechaInicio: "2026-12-14T09:00:00.000Z",
        estado: "completada",
      });
    const sesion1 = await nuevaSesion();
    const sesion2 = await nuevaSesion();
    const ejecucion = (sessionId: Id<"sessions">) =>
      ctx.db.insert("exerciseExecutions", {
        sessionId,
        planExerciseId,
        pacienteId: paciente._id,
        planId,
        clinicId: clinica._id,
        fecha: "2026-12-14",
        fechaHora: "2026-12-14T09:10:00.000Z",
        completado: true,
      });
    const ej1 = await ejecucion(sesion1);
    const ej2 = await ejecucion(sesion1);
    return {
      clinicId: clinica._id,
      pacienteId: paciente._id,
      otroId: otro._id,
      sesion1,
      sesion2,
      ej1,
      ej2,
    };
  });
}

async function todas(t: T) {
  return await t.run(async (ctx) => ctx.db.query("physioAlerts").collect());
}

describe("createCommentAlert", () => {
  it("por ejecución: un reintento devuelve la misma alerta", async () => {
    const t = crearT();
    const e = await escenario(t);
    const args = {
      pacienteId: e.pacienteId,
      sessionId: e.sesion1,
      exerciseExecutionId: e.ej1,
      texto: "Me molesta",
    };
    const id1 = await t.mutation(
      internal.alerts.internal.createCommentAlert,
      args,
    );
    const id2 = await t.mutation(internal.alerts.internal.createCommentAlert, {
      ...args,
      texto: "Otro texto",
    });
    expect(id2).toBe(id1);

    // Otra ejecución de la misma sesión: alerta nueva.
    const id3 = await t.mutation(internal.alerts.internal.createCommentAlert, {
      ...args,
      exerciseExecutionId: e.ej2,
    });
    expect(id3).not.toBe(id1);

    const lista = await todas(t);
    expect(lista).toHaveLength(2);
    expect(lista.find((a) => a._id === id1)?.texto).toBe("Me molesta");
  });

  it("general de sesión: reescribe el texto y vuelve a pendiente", async () => {
    const t = crearT();
    const e = await escenario(t);
    // Comentario de una ejecución en la misma sesión: no cuenta como general.
    await t.mutation(internal.alerts.internal.createCommentAlert, {
      pacienteId: e.pacienteId,
      sessionId: e.sesion1,
      exerciseExecutionId: e.ej1,
      texto: "Ejercicio",
    });

    const base = { pacienteId: e.pacienteId, sessionId: e.sesion1 };
    const id1 = await t.mutation(internal.alerts.internal.createCommentAlert, {
      ...base,
      texto: "Primera",
    });
    await t.run(async (ctx) => ctx.db.patch(id1!, { estado: "revisada" }));
    const id2 = await t.mutation(internal.alerts.internal.createCommentAlert, {
      ...base,
      texto: "Segunda",
    });
    expect(id2).toBe(id1);
    const doc = await t.run(async (ctx) => ctx.db.get(id1!));
    expect(doc?.texto).toBe("Segunda");
    expect(doc?.estado).toBe("pendiente");

    // Otra sesión: alerta nueva.
    const id3 = await t.mutation(internal.alerts.internal.createCommentAlert, {
      pacienteId: e.pacienteId,
      sessionId: e.sesion2,
      texto: "Tercera",
    });
    expect(id3).not.toBe(id1);
    expect(await todas(t)).toHaveLength(3);
  });

  it("texto vacío no crea nada", async () => {
    const t = crearT();
    const e = await escenario(t);
    const id = await t.mutation(internal.alerts.internal.createCommentAlert, {
      pacienteId: e.pacienteId,
      sessionId: e.sesion1,
      texto: "   ",
    });
    expect(id).toBeNull();
    expect(await todas(t)).toHaveLength(0);
  });
});

describe("createDolorAltoAlert", () => {
  it("una sola alerta por sesión; otra sesión crea otra", async () => {
    const t = crearT();
    const e = await escenario(t);
    // Un comentario general en la misma sesión no bloquea la de dolor.
    await t.mutation(internal.alerts.internal.createCommentAlert, {
      pacienteId: e.pacienteId,
      sessionId: e.sesion1,
      texto: "Nota",
    });
    const args = {
      pacienteId: e.pacienteId,
      sessionId: e.sesion1,
      dolorEscala: 9,
    };
    const id1 = await t.mutation(
      internal.alerts.internal.createDolorAltoAlert,
      args,
    );
    const id2 = await t.mutation(
      internal.alerts.internal.createDolorAltoAlert,
      args,
    );
    expect(id2).toBe(id1);
    const id3 = await t.mutation(
      internal.alerts.internal.createDolorAltoAlert,
      {
        ...args,
        sessionId: e.sesion2,
      },
    );
    expect(id3).not.toBe(id1);

    const lista = await todas(t);
    expect(lista.filter((a) => a.tipo === "dolor_alto")).toHaveLength(2);
    expect(lista.find((a) => a._id === id1)).toMatchObject({
      severidad: "alta",
      estado: "pendiente",
      clinicId: e.clinicId,
      dolorEscala: 9,
    });
  });
});
