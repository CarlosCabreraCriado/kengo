/**
 * Robustez del webhook de Stripe (plan `rendimiento`, S07).
 *
 * - `metadata.orgId` inválido → `normalizeClinicId` devuelve null (el webhook
 *   sella el evento y responde 200 sin efectos).
 * - Dos eventos con el mismo `event.created` → estado final estable sea cual
 *   sea el orden de entrega.
 * - Dos entregas concurrentes del mismo evento → solo una lo procesa.
 * - Purga semanal de `stripeWebhookEvents` > 90 días.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { rangoEvento } from "./_webhookHelpers";
import { crearClinica, crearT, type T } from "../test.setup";

const DIA = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 14, 12, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("normalizeClinicId", () => {
  it("acepta el id de una clínica existente", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const r = await t.query(internal.billing.internal.normalizeClinicId, {
      orgId: clinica._id,
    });
    expect(r).toBe(clinica._id);
  });

  it("rechaza texto arbitrario, ids de otra tabla y clínicas borradas", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const borrada = await crearClinica(t);
    await t.run(async (ctx) => ctx.db.delete(borrada._id));

    for (const orgId of [
      "",
      "org_123",
      "clinica-de-prueba",
      clinica.ownerUserId!,
      borrada._id,
    ]) {
      const r = await t.query(internal.billing.internal.normalizeClinicId, {
        orgId,
      });
      expect(r, orgId).toBeNull();
    }
  });
});

describe("guarda de orden con el mismo segundo", () => {
  async function conBilling(t: T): Promise<Id<"clinics">> {
    const clinica = await crearClinica(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("clinicBilling", {
        clinicId: clinica._id,
        estadoLocal: "trialing",
        stripeSubscriptionId: "sub_1",
        lastStripeEventMs: T0 - 60_000,
        actualizadoEn: T0,
      });
    });
    return clinica._id;
  }

  const ms = T0 - 1000;

  async function aplicarUpdated(t: T, clinicId: Id<"clinics">) {
    await t.mutation(internal.billing.internal.applySubscriptionEvent, {
      clinicId,
      status: "active",
      eventCreatedMs: ms,
      eventRank: rangoEvento("customer.subscription.updated"),
      stripeSubscriptionId: "sub_1",
    });
  }
  async function aplicarDeleted(t: T, clinicId: Id<"clinics">) {
    await t.mutation(internal.billing.internal.markCanceled, {
      clinicId,
      eventCreatedMs: ms,
      eventRank: rangoEvento("customer.subscription.deleted"),
      stripeSubscriptionId: "sub_1",
    });
  }
  async function estado(t: T, clinicId: Id<"clinics">) {
    return await t.run(async (ctx) =>
      ctx.db
        .query("clinicBilling")
        .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
        .unique(),
    );
  }

  it("updated → deleted: queda cancelada", async () => {
    const t = crearT();
    const clinicId = await conBilling(t);
    await aplicarUpdated(t, clinicId);
    await aplicarDeleted(t, clinicId);
    const b = await estado(t, clinicId);
    expect(b?.estadoLocal).toBe("canceled");
    expect(b?.lastStripeEventRank).toBe(2);
  });

  it("deleted → updated: el updated del mismo segundo no la reactiva", async () => {
    const t = crearT();
    const clinicId = await conBilling(t);
    await aplicarDeleted(t, clinicId);
    await aplicarUpdated(t, clinicId);
    const b = await estado(t, clinicId);
    expect(b?.estadoLocal).toBe("canceled");
  });

  it("un evento de un segundo posterior sí se aplica tras una cancelación", async () => {
    const t = crearT();
    const clinicId = await conBilling(t);
    await aplicarDeleted(t, clinicId);
    await t.mutation(internal.billing.internal.applySubscriptionEvent, {
      clinicId,
      status: "active",
      eventCreatedMs: ms + 1000,
      eventRank: rangoEvento("customer.subscription.updated"),
      stripeSubscriptionId: "sub_1",
    });
    expect((await estado(t, clinicId))?.estadoLocal).toBe("active");
  });
});

describe("reclamo de eventos", () => {
  const args = {
    eventId: "evt_1",
    eventType: "customer.subscription.updated",
    createdMs: T0,
  };

  it("una segunda entrega concurrente no lo procesa", async () => {
    const t = crearT();
    const a = await t.mutation(
      internal.billing.internal.claimWebhookEvent,
      args,
    );
    const b = await t.mutation(
      internal.billing.internal.claimWebhookEvent,
      args,
    );
    expect(a).toEqual({ skip: false });
    expect(b).toEqual({ skip: false, enCurso: true });
  });

  it("procesado y sellado → las entregas siguientes se saltan", async () => {
    const t = crearT();
    await t.mutation(internal.billing.internal.claimWebhookEvent, args);
    await t.mutation(internal.billing.internal.markWebhookEventProcessed, {
      eventId: args.eventId,
    });
    const r = await t.mutation(
      internal.billing.internal.claimWebhookEvent,
      args,
    );
    expect(r).toEqual({ skip: true });
  });

  it("si el intento falla y libera el reclamo, el reintento lo reprocesa", async () => {
    const t = crearT();
    await t.mutation(internal.billing.internal.claimWebhookEvent, args);
    await t.mutation(internal.billing.internal.releaseWebhookEvent, {
      eventId: args.eventId,
    });
    const r = await t.mutation(
      internal.billing.internal.claimWebhookEvent,
      args,
    );
    expect(r).toEqual({ skip: false });
  });

  it("un reclamo caducado (intento que murió sin liberar) se vuelve a reclamar", async () => {
    const t = crearT();
    await t.mutation(internal.billing.internal.claimWebhookEvent, args);
    vi.setSystemTime(T0 + 6 * 60 * 1000);
    const r = await t.mutation(
      internal.billing.internal.claimWebhookEvent,
      args,
    );
    expect(r).toEqual({ skip: false });
  });

  it("un registro anterior al campo `claimedAt` sin sellar se reprocesa", async () => {
    const t = crearT();
    await t.run(async (ctx) => {
      await ctx.db.insert("stripeWebhookEvents", { ...args });
    });
    const r = await t.mutation(
      internal.billing.internal.claimWebhookEvent,
      args,
    );
    expect(r).toEqual({ skip: false });
  });
});

describe("purgeOldWebhookEvents", () => {
  it("borra solo los registros de más de 90 días", async () => {
    const t = crearT();
    await t.run(async (ctx) => {
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_viejo",
        eventType: "invoice.paid",
        createdMs: T0,
        processedAt: T0,
      });
    });
    vi.setSystemTime(T0 + 80 * DIA);
    await t.run(async (ctx) => {
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_reciente",
        eventType: "invoice.paid",
        createdMs: T0 + 80 * DIA,
        processedAt: T0 + 80 * DIA,
      });
    });
    vi.setSystemTime(T0 + 91 * DIA);

    const r = await t.mutation(
      internal.billing.internal.purgeOldWebhookEvents,
      {},
    );
    expect(r).toEqual({ borrados: 1 });
    const quedan = await t.run(async (ctx) =>
      ctx.db.query("stripeWebhookEvents").collect(),
    );
    expect(quedan.map((e) => e.eventId)).toEqual(["evt_reciente"]);
  });
});
