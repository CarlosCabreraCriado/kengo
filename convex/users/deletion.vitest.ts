/**
 * Reglas del borrado de cuenta (plan `prelanzamiento`, S01):
 *   - D4: los planes del fisio en clínicas vivas pasan al propietario.
 *   - Borrar al propietario único purga su clínica entera (salvo auditoría y
 *     consentimientos).
 *   - Los agregados quedan coherentes tras el borrado.
 *   - D5: el borrado se rechaza en una sesión de impersonación.
 */
import { describe, expect, it } from "vitest";
import { api, components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { triggers } from "../aggregates/triggers";
import { sessionsByClinic } from "../aggregates/sessionsByClinic";
import { plansByClinicActive } from "../aggregates/plansByClinicActive";
import { executionsByPacienteDolor } from "../aggregates/executionsByPacienteDolor";
import { patientsWithActivePlanByClinic } from "../aggregates/patientsWithActivePlanByClinic";
import {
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

describe("borrado de cuenta · collectAndDeleteConvex", () => {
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

    const res = await t.mutation(
      internal.migrations.deleteUserByEmailMutation.collectAndDeleteConvex,
      { userId: fisio._id },
    );
    expect(res.stats.plansReassigned).toBe(1);
    expect(res.stats.plans).toBe(0);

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

    await t.mutation(
      internal.migrations.deleteUserByEmailMutation.collectAndDeleteConvex,
      { userId: paciente._id },
    );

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

    const { purgada } = await t.mutation(
      internal.users.deletionInternal.purgeClinicForAccountDeletion,
      { clinicId: clinica._id, ownerUserId: owner._id },
    );
    expect(purgada).toBe(true);
    await t.mutation(
      internal.migrations.deleteUserByEmailMutation.collectAndDeleteConvex,
      { userId: owner._id },
    );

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
      expect(await ctx.db.query("clinicOwnershipAudit").collect()).toHaveLength(1);
      expect(await ctx.db.query("consents").collect()).toHaveLength(1);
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
        .withIdentity({ subject: user.externalId, email: user.email, sessionId })
        .action(api.users.deletionActions.deleteMyAccount, {
          confirmacionEmail: user.email,
        }),
    ).rejects.toThrow("IMPERSONATION_FORBIDDEN");
    await t.run(async (ctx) => {
      expect(await ctx.db.get(user._id)).not.toBeNull();
    });
  });
});
