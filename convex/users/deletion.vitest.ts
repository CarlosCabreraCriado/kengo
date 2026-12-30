/**
 * Reglas del borrado de cuenta (plan `prelanzamiento`, S01):
 *   - D4: los planes del fisio en clínicas vivas pasan al propietario.
 *   - Borrar al propietario único purga su clínica entera (salvo auditoría y
 *     consentimientos).
 *   - Los agregados quedan coherentes tras el borrado.
 *   - D5: el borrado se rechaza en una sesión de impersonación.
 *
 * Borrado por lotes (S02): fases acotadas, reanudación por el cron y D11.
 *
 * Purga de clínica por lotes (S03): la clínica del propietario único se borra
 * en pasos acotados, también desde la vía de soporte.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { triggers } from "../aggregates/triggers";
import { LOTE } from "./deletionPhases";
import { sessionsByClinic } from "../aggregates/sessionsByClinic";
import { plansByClinicActive } from "../aggregates/plansByClinicActive";
import { executionsByPacienteDolor } from "../aggregates/executionsByPacienteDolor";
import { patientsWithActivePlanByClinic } from "../aggregates/patientsWithActivePlanByClinic";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

/** Escribe con triggers, como lo haría una mutation real. */
async function conTriggers<R>(t: T, fn: (ctx: MutationCtx) => Promise<R>) {
  return await t.run(async (ctx) => fn(triggers.wrapDB(ctx as MutationCtx)));
}

/** Plan activo con un ejercicio, una sesión y una ejecución con dolor. */
async function crearActividad(
  t: T,
  clinicId: Id<"clinics">,
  fisioId: Id<"users">,
  pacienteId: Id<"users">,
) {
  return await conTriggers(t, async (ctx) => {
    const exerciseId = await ctx.db.insert("exercises", {
      tipo: "repeticiones",
      nombreEjercicio: "Sentadilla",
    } as Doc<"exercises">);
    const planId = await ctx.db.insert("plans", {
      titulo: "Plan",
      estado: "activo",
      fechaInicio: "2020-01-01",
      fechaFin: "2099-12-31",
      pacienteId,
      fisioId,
      clinicId,
      version: 1,
    });
    const planExerciseId = await ctx.db.insert("planExercises", {
      tipo: "repeticiones",
      planId,
      exerciseId,
      sort: 0,
    });
    const sessionId = await ctx.db.insert("sessions", {
      pacienteId,
      clinicId,
      fecha: "2026-12-01",
      fechaInicio: "2026-12-01T10:00:00.000Z",
      estado: "completada",
      planIds: [planId],
    });
    await ctx.db.insert("exerciseExecutions", {
      sessionId,
      planExerciseId,
      pacienteId,
      planId,
      clinicId,
      fecha: "2026-12-01",
      fechaHora: "2026-12-01T10:05:00.000Z",
      completado: true,
      dolorEscala: 3,
    });
    await patientsWithActivePlanByClinic.insertIfDoesNotExist(ctx, {
      namespace: clinicId,
      key: null,
      id: pacienteId,
    });
    return { planId, planExerciseId, sessionId };
  });
}

// `convex-test` programa con `setTimeout`: los timers falsos deben estar
// activos antes de que se programe nada.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Ejecuta todo lo programado (fases, acción final y efectos de billing). */
async function drenar(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

/** Inicia el borrado por lotes y lo deja terminar. */
async function borrarUsuario(
  t: T,
  userId: Id<"users">,
  clinicasAPurgar?: Id<"clinics">[],
) {
  const deletionId = await t.mutation(
    internal.users.deletionPhases.startAccountDeletion,
    { userId, clinicasAPurgar },
  );
  await drenar(t);
  return deletionId;
}

/** Cancela lo programado: simula que la cadena de fases se ha cortado. */
async function cortarCadena(t: T) {
  await t.run(async (ctx) => {
    const pendientes = await ctx.db.system
      .query("_scheduled_functions")
      .filter((q) => q.eq(q.field("state.kind"), "pending"))
      .collect();
    for (const f of pendientes) await ctx.scheduler.cancel(f._id);
  });
}

async function contadores(
  t: T,
  clinicId: Id<"clinics">,
  pacienteId: Id<"users">,
) {
  return await t.run(async (ctx) => ({
    sesiones: await sessionsByClinic.count(ctx, { namespace: clinicId }),
    planesActivos: await plansByClinicActive.count(ctx, {
      namespace: clinicId,
    }),
    ejecucionesConDolor: await executionsByPacienteDolor.count(ctx, {
      namespace: [pacienteId, clinicId],
    }),
    pacientesActivos: await patientsWithActivePlanByClinic.count(ctx, {
      namespace: clinicId,
    }),
  }));
}

describe("borrado de cuenta · reglas (S01)", () => {
  it("D4: borrar un fisio no propietario conserva sus planes con el propietario como fisio", async () => {
    const t = crearT();
    const owner = await crearUsuario(t);
    const clinica = await crearClinica(t, owner);
    await crearMembresia(t, owner, clinica, "admin");
    const fisio = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio");
    const paciente = await crearUsuario(t);
    await crearMembresia(t, paciente, clinica, "paciente");
    const { planId, planExerciseId } = await crearActividad(
      t,
      clinica._id,
      fisio._id,
      paciente._id,
    );

    await borrarUsuario(t, fisio._id);

    await t.run(async (ctx) => {
      const plan = await ctx.db.get(planId);
      expect(plan?.fisioId).toBe(owner._id);
      expect(await ctx.db.get(planExerciseId)).not.toBeNull();
      expect(await ctx.db.get(fisio._id)).toBeNull();
      const programadas = await ctx.db.system
        .query("_scheduled_functions")
        .collect();
      expect(
        programadas.some(
          (f) =>
            f.name.includes("syncQuantityFromMemberships") &&
            (f.args[0] as { clinicId: string }).clinicId === clinica._id,
        ),
      ).toBe(true);
    });

    // El plan sigue activo y contando en su clínica.
    const c = await contadores(t, clinica._id, paciente._id);
    expect(c.planesActivos).toBe(1);
    expect(c.pacientesActivos).toBe(1);
  });

  it("borrar un paciente deja los agregados de la clínica coherentes", async () => {
    const t = crearT();
    const owner = await crearUsuario(t);
    const clinica = await crearClinica(t, owner);
    await crearMembresia(t, owner, clinica, "admin");
    const paciente = await crearUsuario(t);
    await crearMembresia(t, paciente, clinica, "paciente");
    await crearActividad(t, clinica._id, owner._id, paciente._id);

    expect(await contadores(t, clinica._id, paciente._id)).toEqual({
      sesiones: 1,
      planesActivos: 1,
      ejecucionesConDolor: 1,
      pacientesActivos: 1,
    });

    await borrarUsuario(t, paciente._id);

    expect(await contadores(t, clinica._id, paciente._id)).toEqual({
      sesiones: 0,
      planesActivos: 0,
      ejecucionesConDolor: 0,
      pacientesActivos: 0,
    });
    // Un paciente no ocupa plaza: no se reajusta la suscripción.
    await t.run(async (ctx) => {
      const programadas = await ctx.db.system
        .query("_scheduled_functions")
        .collect();
      expect(
        programadas.some((f) => f.name.includes("syncQuantityFromMemberships")),
      ).toBe(false);
    });
  });

  it("borrar al propietario único purga su clínica salvo auditoría y consentimientos", async () => {
    const t = crearT();
    const owner = await crearUsuario(t);
    const clinica = await crearClinica(t, owner);
    await crearMembresia(t, owner, clinica, "admin");
    const paciente = await crearUsuario(t);
    await crearMembresia(t, paciente, clinica, "paciente");
    await crearActividad(t, clinica._id, owner._id, paciente._id);
    await t.run(async (ctx) => {
      await ctx.db.insert("clinicPaymentMethods", {
        clinicId: clinica._id,
        stripeCustomerId: "cus_x",
        stripePaymentMethodId: "pm_x",
        aportadaPorUserId: owner._id,
        tipo: "card",
        attachedAt: 1,
        origen: "webhook",
      });
      const rollup = {
        pacienteId: paciente._id,
        clinicId: clinica._id,
        diasCompletados: 1,
        diasParciales: 0,
        diasFallidos: 0,
        diasDescanso: 0,
        adherencia: 1,
        rachaMaxima: 1,
        sesionesCount: 1,
        actualizadoEn: 1,
        stale: false,
      };
      await ctx.db.insert("weeklyPatientRollup", {
        ...rollup,
        anioSemana: "2026-W49",
      });
      await ctx.db.insert("monthlyPatientRollup", {
        ...rollup,
        anioMes: "2026-12",
      });
      await ctx.db.insert("clinicOwnershipAudit", {
        clinicId: clinica._id,
        toUserId: owner._id,
        via: "self",
        createdAt: 1,
      });
      await ctx.db.insert("consents", {
        userId: owner._id,
        tipo: "terminos_privacidad",
        version: "1",
        aceptadoEn: 1,
        origen: "test",
      });
    });

    const deletionId = await borrarUsuario(t, owner._id, [clinica._id]);

    await t.run(async (ctx) => {
      expect(await ctx.db.get(clinica._id)).toBeNull();
      expect(await ctx.db.get(owner._id)).toBeNull();
      for (const tabla of [
        "clinicPaymentMethods",
        "weeklyPatientRollup",
        "monthlyPatientRollup",
        "plans",
        "planExercises",
        "sessions",
        "exerciseExecutions",
        "clinicMemberships",
      ] as const) {
        expect(await ctx.db.query(tabla).collect(), tabla).toHaveLength(0);
      }
      expect(await ctx.db.query("clinicOwnershipAudit").collect()).toHaveLength(
        1,
      );
      expect(await ctx.db.query("consents").collect()).toHaveLength(1);
      const borrado = await ctx.db.get(deletionId);
      expect(borrado?.terminadoEn).toBeDefined();
      expect(borrado?.clinicasAPurgar).toEqual([]);
    });
    expect(await contadores(t, clinica._id, paciente._id)).toEqual({
      sesiones: 0,
      planesActivos: 0,
      ejecucionesConDolor: 0,
      pacientesActivos: 0,
    });
  });
});

describe("borrado de cuenta · impersonación (D5)", () => {
  async function crearSesion(t: T, impersonatedBy: string | null) {
    const doc = (await t.mutation(components.betterAuth.adapter.create, {
      input: {
        model: "session",
        data: {
          expiresAt: Date.now() + 60_000,
          token: `tok-${Math.random()}`,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          userId: "ba-user",
          impersonatedBy,
        },
      },
    })) as { _id: string };
    return doc._id;
  }

  it("isImpersonatedSession distingue la sesión impersonada", async () => {
    const t = crearT();
    const normal = await crearSesion(t, null);
    const impersonada = await crearSesion(t, "ba-tecnico");
    expect(
      await t.query(internal.users.deletionInternal.isImpersonatedSession, {
        sessionId: normal,
      }),
    ).toBe(false);
    expect(
      await t.query(internal.users.deletionInternal.isImpersonatedSession, {
        sessionId: impersonada,
      }),
    ).toBe(true);
  });

  it("deleteMyAccount se rechaza en una sesión impersonada sin borrar nada", async () => {
    const t = crearT();
    const user = await crearUsuario(t);
    const sessionId = await crearSesion(t, "ba-tecnico");
    await expect(
      t
        .withIdentity({
          subject: user.externalId,
          email: user.email,
          sessionId,
        })
        .action(api.users.deletionActions.deleteMyAccount, {
          confirmacionEmail: user.email,
        }),
    ).rejects.toThrow("IMPERSONATION_FORBIDDEN");
    await t.run(async (ctx) => {
      expect(await ctx.db.get(user._id)).not.toBeNull();
    });
  });
});

describe("borrado de cuenta por lotes (S02)", () => {
  /** Paciente con más ejecuciones y mensajes que el tamaño de lote. */
  async function pacienteVoluminoso(t: T, ejecuciones = 450, mensajes = 260) {
    const owner = await crearUsuario(t);
    const clinica = await crearClinica(t, owner);
    await crearMembresia(t, owner, clinica, "admin");
    const paciente = await crearUsuario(t);
    await crearMembresia(t, paciente, clinica, "paciente");
    const { planId, planExerciseId, sessionId } = await crearActividad(
      t,
      clinica._id,
      owner._id,
      paciente._id,
    );
    // Plan del propietario con otro paciente: no debe tocarse.
    const otro = await crearUsuario(t);
    await crearMembresia(t, otro, clinica, "paciente");
    const ajeno = await crearActividad(t, clinica._id, owner._id, otro._id);
    await conTriggers(t, async (ctx) => {
      for (let i = 0; i < ejecuciones - 1; i++) {
        await ctx.db.insert("exerciseExecutions", {
          sessionId,
          planExerciseId,
          pacienteId: paciente._id,
          planId,
          clinicId: clinica._id,
          fecha: "2026-12-01",
          fechaHora: "2026-12-01T10:05:00.000Z",
          completado: true,
        });
      }
      const conversationId = await ctx.db.insert("conversations", {
        pacienteId: paciente._id,
        fisioId: owner._id,
        clinicId: clinica._id,
        pacienteUnreadCount: 0,
        fisioUnreadCount: 0,
      });
      for (let i = 0; i < mensajes; i++) {
        await ctx.db.insert("messages", {
          conversationId,
          senderId: paciente._id,
          text: `m${i}`,
        });
      }
    });
    return { owner, clinica, paciente, otro, ajeno };
  }

  async function restos(t: T, pacienteId: Id<"users">) {
    return await t.run(async (ctx) => ({
      usuario: await ctx.db.get(pacienteId),
      ejecuciones: (
        await ctx.db
          .query("exerciseExecutions")
          .withIndex("by_pacienteId_fecha", (q) =>
            q.eq("pacienteId", pacienteId),
          )
          .collect()
      ).length,
      conversaciones: (
        await ctx.db
          .query("conversations")
          .withIndex("by_pacienteId_lastMessageAt", (q) =>
            q.eq("pacienteId", pacienteId),
          )
          .collect()
      ).length,
      mensajes: (await ctx.db.query("messages").collect()).length,
    }));
  }

  it("un usuario con más documentos que el lote queda borrado del todo, en varias fases", async () => {
    const t = crearT();
    const { paciente, otro, ajeno, clinica } = await pacienteVoluminoso(t);

    const deletionId = await borrarUsuario(t, paciente._id);

    expect(await restos(t, paciente._id)).toEqual({
      usuario: null,
      ejecuciones: 0,
      conversaciones: 0,
      mensajes: 0,
    });
    await t.run(async (ctx) => {
      const borrado = await ctx.db.get(deletionId);
      expect(borrado?.fase).toBe("externo");
      expect(borrado?.terminadoEn).toBeDefined();
      expect(borrado?.error).toBeUndefined();
      // Ninguna invocación toca más de un lote: hicieron falta varias.
      const fases = (
        await ctx.db.system.query("_scheduled_functions").collect()
      ).filter((f) => f.name.includes("runPhase"));
      expect(fases.length).toBeGreaterThanOrEqual(
        Math.ceil((450 + 260) / LOTE),
      );
      // Lo ajeno sigue intacto.
      expect(await ctx.db.get(ajeno.planId)).not.toBeNull();
      expect(await ctx.db.get(ajeno.sessionId)).not.toBeNull();
    });
    const c = await contadores(t, clinica._id, otro._id);
    expect(c.planesActivos).toBe(1);
    expect(c.sesiones).toBe(1);
    expect(c.ejecucionesConDolor).toBe(1);
  });

  it("una cadena cortada a mitad se reanuda con el cron sin duplicar ni saltarse nada", async () => {
    const t = crearT();
    const { paciente, ajeno } = await pacienteVoluminoso(t);

    const deletionId = await t.mutation(
      internal.users.deletionPhases.startAccountDeletion,
      { userId: paciente._id },
    );
    // Avanza un lote y corta la cadena (como si la siguiente fase fallara).
    await cortarCadena(t);
    await t.mutation(internal.users.deletionPhases.runPhase, { deletionId });
    await cortarCadena(t);

    const aMitad = await restos(t, paciente._id);
    expect(aMitad.usuario).not.toBeNull();
    expect(aMitad.mensajes + aMitad.ejecuciones).toBeGreaterThan(0);

    // Reejecutar la fase en curso es idempotente.
    await t.mutation(internal.users.deletionPhases.runPhase, { deletionId });
    await cortarCadena(t);

    // Sin avance reciente → el cron la relanza.
    await t.run(async (ctx) => {
      await ctx.db.patch(deletionId, { ultimoAvanceEn: 0 });
    });
    await t.mutation(internal.users.deletionPhases.resumeStalledDeletions, {});
    await drenar(t);

    expect(await restos(t, paciente._id)).toEqual({
      usuario: null,
      ejecuciones: 0,
      conversaciones: 0,
      mensajes: 0,
    });
    await t.run(async (ctx) => {
      const borrado = await ctx.db.get(deletionId);
      expect(borrado?.reanudaciones).toBe(1);
      expect(borrado?.terminadoEn).toBeDefined();
      expect(await ctx.db.get(ajeno.planId)).not.toBeNull();
      expect(await ctx.db.get(ajeno.planExerciseId)).not.toBeNull();
    });
  });

  it("el cron no insiste tras 5 reanudaciones y anota el error", async () => {
    const t = crearT();
    const user = await crearUsuario(t);
    const deletionId = await t.mutation(
      internal.users.deletionPhases.startAccountDeletion,
      { userId: user._id },
    );
    await cortarCadena(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(deletionId, { ultimoAvanceEn: 0, reanudaciones: 5 });
    });
    await t.mutation(internal.users.deletionPhases.resumeStalledDeletions, {});
    await t.run(async (ctx) => {
      const borrado = await ctx.db.get(deletionId);
      expect(borrado?.error).toMatch(/5 reanudaciones/);
      expect(borrado?.reanudaciones).toBe(5);
      const pendientes = (
        await ctx.db.system.query("_scheduled_functions").collect()
      ).filter((f) => f.state.kind === "pending");
      expect(pendientes).toHaveLength(0);
    });
  });

  it("startAccountDeletion es idempotente con un borrado abierto", async () => {
    const t = crearT();
    const user = await crearUsuario(t);
    const a = await t.mutation(
      internal.users.deletionPhases.startAccountDeletion,
      { userId: user._id },
    );
    const b = await t.mutation(
      internal.users.deletionPhases.startAccountDeletion,
      { userId: user._id },
    );
    expect(b).toBe(a);
  });

  it("D11: durante el borrado getAuthenticatedUser rechaza al usuario", async () => {
    const t = crearT();
    const user = await crearUsuario(t);
    await comoUsuario(t, user).query(api.users.deletion.preflight, {});
    await t.mutation(internal.users.deletionPhases.startAccountDeletion, {
      userId: user._id,
    });
    await cortarCadena(t);
    await expect(
      comoUsuario(t, user).query(api.users.deletion.preflight, {}),
    ).rejects.toThrow("ACCOUNT_DELETION_IN_PROGRESS");
  });

  it("D11: el email con un borrado abierto no puede volver a registrarse", async () => {
    const t = crearT();
    const email = "borrandose@test.kengo";
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        externalId: "ba-borrado",
        email: "otro@test.kengo",
        emailVerified: true,
        firstName: "Otro",
        lastName: "Usuario",
      });
      await ctx.db.delete(userId);
      await ctx.db.insert("accountDeletions", {
        userId,
        email,
        externalId: "ba-borrado",
        fase: "externo",
        clinicasAPurgar: [],
        iniciadoEn: 1,
        ultimoAvanceEn: 1,
        reanudaciones: 0,
      });
    });
    const res = await t.fetch("/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:4200",
      },
      body: JSON.stringify({ email, password: "nueva-123456", name: "Nuevo" }),
    });
    expect(res.status).not.toBe(200);
    await t.run(async (ctx) => {
      expect(
        await ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", email))
          .collect(),
      ).toHaveLength(0);
    });
  });

  it("deleteMyAccount inicia el borrado y responde { ok: true }", async () => {
    const t = crearT();
    const user = await crearUsuario(t);
    const res = await comoUsuario(t, user).action(
      api.users.deletionActions.deleteMyAccount,
      { confirmacionEmail: user.email },
    );
    expect(res).toEqual({ ok: true });
    // Reintento con el borrado en marcha: misma respuesta, sin otro borrado.
    // (La cadena corta para que la fila `users` siga existiendo.)
    await cortarCadena(t);
    expect(
      await comoUsuario(t, user).action(
        api.users.deletionActions.deleteMyAccount,
        { confirmacionEmail: user.email },
      ),
    ).toEqual({ ok: true });
    await t.run(async (ctx) => {
      expect(await ctx.db.query("accountDeletions").collect()).toHaveLength(1);
    });
  });
});

describe("purga de clínica por lotes (S03)", () => {
  /**
   * Propietario único de una clínica con más documentos que el lote en varias
   * tablas (planExercises, ejecuciones, mensajes, routineExercises).
   */
  async function clinicaVoluminosa(t: T, owner?: Doc<"users">) {
    const propietario = owner ?? (await crearUsuario(t));
    const clinica = await crearClinica(t, propietario);
    await crearMembresia(t, propietario, clinica, "admin");
    const paciente = await crearUsuario(t);
    await crearMembresia(t, paciente, clinica, "paciente");
    const { planId, planExerciseId, sessionId } = await crearActividad(
      t,
      clinica._id,
      propietario._id,
      paciente._id,
    );
    await conTriggers(t, async (ctx) => {
      const exerciseId = (await ctx.db.get(planExerciseId))!.exerciseId;
      for (let i = 0; i < 250; i++) {
        await ctx.db.insert("planExercises", {
          tipo: "repeticiones",
          planId,
          exerciseId,
          sort: i + 1,
        });
      }
      for (let i = 0; i < 450; i++) {
        await ctx.db.insert("exerciseExecutions", {
          sessionId,
          planExerciseId,
          pacienteId: paciente._id,
          planId,
          clinicId: clinica._id,
          fecha: "2026-12-01",
          fechaHora: "2026-12-01T10:05:00.000Z",
          completado: true,
        });
      }
      const conversationId = await ctx.db.insert("conversations", {
        pacienteId: paciente._id,
        fisioId: propietario._id,
        clinicId: clinica._id,
        pacienteUnreadCount: 0,
        fisioUnreadCount: 0,
      });
      for (let i = 0; i < 260; i++) {
        await ctx.db.insert("messages", {
          conversationId,
          senderId: paciente._id,
          text: `m${i}`,
        });
      }
      const routineId = await ctx.db.insert("routines", {
        nombre: "Rutina",
        autorId: propietario._id,
        visibilidad: "clinica",
        clinicId: clinica._id,
      });
      for (let i = 0; i < 210; i++) {
        await ctx.db.insert("routineExercises", {
          tipo: "repeticiones",
          routineId,
          exerciseId,
          sort: i,
        });
      }
      await ctx.db.insert("clinicMetricsSnapshot", {
        clinicId: clinica._id,
        ventana: "7d",
        pacientesActivos: 1,
        adherenciaPromedio: 1,
        sesionesUltimos7d: 1,
        alertasPendientes: 0,
        actualizadoEn: 1,
      });
    });
    return { owner: propietario, clinica, paciente };
  }

  /** Filas que quedan de la clínica en las tablas que se purgan. */
  async function restosClinica(t: T, clinicId: Id<"clinics">) {
    return await t.run(async (ctx) => ({
      clinica: await ctx.db.get(clinicId),
      planes: (
        await ctx.db
          .query("plans")
          .withIndex("by_clinicId_estado", (q) => q.eq("clinicId", clinicId))
          .collect()
      ).length,
      sesiones: (
        await ctx.db
          .query("sessions")
          .withIndex("by_clinicId_fecha", (q) => q.eq("clinicId", clinicId))
          .collect()
      ).length,
      ejecuciones: (
        await ctx.db
          .query("exerciseExecutions")
          .withIndex("by_clinicId_fecha", (q) => q.eq("clinicId", clinicId))
          .collect()
      ).length,
      conversaciones: (
        await ctx.db
          .query("conversations")
          .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
          .collect()
      ).length,
      rutinas: (
        await ctx.db
          .query("routines")
          .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
          .collect()
      ).length,
      membresias: (
        await ctx.db
          .query("clinicMemberships")
          .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
          .collect()
      ).length,
      metricas: (
        await ctx.db
          .query("clinicMetricsSnapshot")
          .withIndex("by_clinicId_ventana", (q) => q.eq("clinicId", clinicId))
          .collect()
      ).length,
    }));
  }

  const VACIA = {
    clinica: null,
    planes: 0,
    sesiones: 0,
    ejecuciones: 0,
    conversaciones: 0,
    rutinas: 0,
    membresias: 0,
    metricas: 0,
  };

  /** Filas huérfanas de hijos (sin padre): deben quedar a cero. */
  async function hijosRestantes(t: T) {
    return await t.run(async (ctx) => ({
      planExercises: (await ctx.db.query("planExercises").collect()).length,
      mensajes: (await ctx.db.query("messages").collect()).length,
      routineExercises: (await ctx.db.query("routineExercises").collect())
        .length,
    }));
  }

  it("borrar al propietario único de una clínica grande la purga entera por lotes", async () => {
    const t = crearT();
    const { owner, clinica, paciente } = await clinicaVoluminosa(t);

    const deletionId = await borrarUsuario(t, owner._id, [clinica._id]);

    expect(await restosClinica(t, clinica._id)).toEqual(VACIA);
    expect(await hijosRestantes(t)).toEqual({
      planExercises: 0,
      mensajes: 0,
      routineExercises: 0,
    });
    expect(await contadores(t, clinica._id, paciente._id)).toEqual({
      sesiones: 0,
      planesActivos: 0,
      ejecucionesConDolor: 0,
      pacientesActivos: 0,
    });
    await t.run(async (ctx) => {
      const borrado = await ctx.db.get(deletionId);
      expect(borrado?.terminadoEn).toBeDefined();
      expect(borrado?.clinicasAPurgar).toEqual([]);
      // El paciente sigue existiendo: solo pierde la clínica.
      expect(await ctx.db.get(paciente._id)).not.toBeNull();
      // Ninguna invocación toca más de un lote: hicieron falta varias.
      const fases = (
        await ctx.db.system.query("_scheduled_functions").collect()
      ).filter((f) => f.name.includes("runPhase"));
      expect(fases.length).toBeGreaterThanOrEqual(
        Math.ceil((250 + 450 + 260 + 210) / LOTE),
      );
    });
  });

  it("una purga cortada a mitad se reanuda con el cron y recoge lo creado entretanto", async () => {
    const t = crearT();
    const { owner, clinica, paciente } = await clinicaVoluminosa(t);

    const deletionId = await t.mutation(
      internal.users.deletionPhases.startAccountDeletion,
      { userId: owner._id, clinicasAPurgar: [clinica._id] },
    );
    await cortarCadena(t);
    await t.mutation(internal.users.deletionPhases.runPhase, { deletionId });
    await cortarCadena(t);

    const aMitad = await restosClinica(t, clinica._id);
    expect(aMitad.clinica).not.toBeNull();
    expect(aMitad.ejecuciones).toBeGreaterThan(0);

    // El paciente sigue entrando y registra otra sesión entre dos pasos.
    await conTriggers(t, async (ctx) => {
      await ctx.db.insert("sessions", {
        pacienteId: paciente._id,
        clinicId: clinica._id,
        fecha: "2026-12-14",
        fechaInicio: "2026-12-14T10:00:00.000Z",
        estado: "completada",
        planIds: [],
      });
    });

    await t.run(async (ctx) => {
      await ctx.db.patch(deletionId, { ultimoAvanceEn: 0 });
    });
    await t.mutation(internal.users.deletionPhases.resumeStalledDeletions, {});
    await drenar(t);

    expect(await restosClinica(t, clinica._id)).toEqual(VACIA);
    expect(await hijosRestantes(t)).toEqual({
      planExercises: 0,
      mensajes: 0,
      routineExercises: 0,
    });
    expect((await contadores(t, clinica._id, paciente._id)).sesiones).toBe(0);
    await t.run(async (ctx) => {
      const borrado = await ctx.db.get(deletionId);
      expect(borrado?.reanudaciones).toBe(1);
      expect(borrado?.terminadoEn).toBeDefined();
    });
  });

  it("otra clínica del mismo propietario con más miembros no se toca", async () => {
    const t = crearT();
    const { owner, clinica } = await clinicaVoluminosa(t);
    const otra = await crearClinica(t, owner);
    await crearMembresia(t, owner, otra, "admin");
    const admin = await crearUsuario(t);
    await crearMembresia(t, admin, otra, "admin");
    const paciente = await crearUsuario(t);
    await crearMembresia(t, paciente, otra, "paciente");
    const { planId, sessionId } = await crearActividad(
      t,
      otra._id,
      admin._id,
      paciente._id,
    );

    await borrarUsuario(t, owner._id, [clinica._id]);

    expect(await restosClinica(t, clinica._id)).toEqual(VACIA);
    await t.run(async (ctx) => {
      const viva = await ctx.db.get(otra._id);
      expect(viva).not.toBeNull();
      expect(viva?.ownerUserId).toBe(admin._id);
      expect(await ctx.db.get(planId)).not.toBeNull();
      expect(await ctx.db.get(sessionId)).not.toBeNull();
    });
    const c = await contadores(t, otra._id, paciente._id);
    expect(c.planesActivos).toBe(1);
    expect(c.sesiones).toBe(1);
    expect(c.pacientesActivos).toBe(1);
  });

  it("la vía de soporte valida el nombre, simula sin tocar y purga por lotes", async () => {
    const t = crearT();
    const { clinica } = await clinicaVoluminosa(t);
    const run = internal.migrations.deleteClinicCascade.run;

    await expect(
      t.mutation(run, {
        clinicId: clinica._id,
        confirmName: "Otra",
        apply: true,
      }),
    ).rejects.toThrow(/NAME_MISMATCH|no coincide/);

    const simulado = await t.mutation(run, {
      clinicId: clinica._id,
      confirmName: clinica.nombre,
    });
    expect(simulado.applied).toBe(false);
    await drenar(t);
    expect((await restosClinica(t, clinica._id)).clinica).not.toBeNull();

    const aplicado = await t.mutation(run, {
      clinicId: clinica._id,
      confirmName: clinica.nombre,
      apply: true,
    });
    expect(aplicado.applied).toBe(true);
    await drenar(t);
    expect(await restosClinica(t, clinica._id)).toEqual(VACIA);
    await t.run(async (ctx) => {
      const lotes = (
        await ctx.db.system.query("_scheduled_functions").collect()
      ).filter((f) => f.name.includes("purgeClinicBatch"));
      expect(lotes.length).toBeGreaterThan(1);
    });
  });

  it("inspectHuerfanosClinica lista métricas de clínicas que ya no existen", async () => {
    const t = crearT();
    const viva = await crearClinica(t);
    const muerta = await crearClinica(t);
    await t.run(async (ctx) => {
      for (const clinicId of [viva._id, muerta._id]) {
        await ctx.db.insert("clinicMetricsSnapshot", {
          clinicId,
          ventana: "7d",
          pacientesActivos: 0,
          adherenciaPromedio: 0,
          sesionesUltimos7d: 0,
          alertasPendientes: 0,
          actualizadoEn: 1,
        });
      }
      await ctx.db.delete(muerta._id);
    });
    const res = await t.query(
      internal.migrations.inspectHuerfanosClinica.inspect,
      { cursor: null },
    );
    expect(res.revisados).toBe(2);
    expect(res.clinicMetricsSnapshot.map((s) => s.clinicId)).toEqual([
      muerta._id,
    ]);
    expect(res.plansByClinicActive).toEqual([]);
    expect(res.isDone).toBe(true);
  });
});
