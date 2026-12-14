/**
 * Regresión S04 (plan `seguridad`): el PDF del plan (lleva el enlace mágico del
 * paciente) se autorizaba contra las clínicas del fisio del plan, no contra
 * `plan.clinicId`, y el blob se quedaba para siempre en `_storage`.
 */
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

async function crearPlan(
  t: T,
  clinica: Doc<"clinics">,
  fisio: Doc<"users">,
  paciente: Doc<"users">,
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("plans", {
      titulo: "Plan S04",
      estado: "activo",
      pacienteId: paciente._id,
      fisioId: fisio._id,
      clinicId: clinica._id,
      version: 1,
    }),
  );
}

describe("pdf.internal.getPlanDataForPdf", () => {
  it("un fisio de la clínica del plan lo genera, con la clínica del plan", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const fisio = await crearUsuario(t);
    const paciente = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio");
    await crearMembresia(t, paciente, clinica, "paciente");
    const planId = await crearPlan(t, clinica, fisio, paciente);

    const data = await t.query(internal.pdf.internal.getPlanDataForPdf, {
      planId,
      requesterExternalId: fisio.externalId,
    });
    expect(data.clinica.id).toBe(clinica._id);
    expect(data.paciente.email).toBe(paciente.email);
  });

  it("un fisio que comparte otra clínica con el autor y el paciente no lo genera", async () => {
    const t = crearT();
    const clinicaPlan = await crearClinica(t);
    const otra = await crearClinica(t);
    const autor = await crearUsuario(t);
    const paciente = await crearUsuario(t);
    const intruso = await crearUsuario(t);
    await crearMembresia(t, autor, clinicaPlan, "fisio");
    await crearMembresia(t, paciente, clinicaPlan, "paciente");
    // Antes bastaba con ser gestión en una clínica común al autor y al paciente.
    await crearMembresia(t, autor, otra, "fisio");
    await crearMembresia(t, paciente, otra, "paciente");
    await crearMembresia(t, intruso, otra, "admin");
    const planId = await crearPlan(t, clinicaPlan, autor, paciente);

    await expect(
      t.query(internal.pdf.internal.getPlanDataForPdf, {
        planId,
        requesterExternalId: intruso.externalId,
      }),
    ).rejects.toThrow("No autorizado");
  });

  it("el paciente del plan no lo genera", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const fisio = await crearUsuario(t);
    const paciente = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio");
    await crearMembresia(t, paciente, clinica, "paciente");
    const planId = await crearPlan(t, clinica, fisio, paciente);

    await expect(
      t.query(internal.pdf.internal.getPlanDataForPdf, {
        planId,
        requesterExternalId: paciente.externalId,
      }),
    ).rejects.toThrow("No autorizado");
  });
});

describe("pdf.internal.deleteStoredPdf", () => {
  it("borra el blob y es idempotente", async () => {
    const t = crearT();
    const storageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["%PDF"], { type: "application/pdf" })),
    );
    await t.mutation(internal.pdf.internal.deleteStoredPdf, { storageId });
    await t.mutation(internal.pdf.internal.deleteStoredPdf, { storageId });
    const blob = await t.run(async (ctx) => ctx.storage.get(storageId));
    expect(blob).toBeNull();
  });
});
