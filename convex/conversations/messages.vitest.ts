/**
 * S01 (plan `rendimiento`): chat paginado y `markAsRead` por índice.
 */
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  comoUsuario,
  crearClinica,
  crearMembresia,
  crearT,
  crearUsuario,
  type T,
} from "../test.setup";

async function escenario(numMensajes: number) {
  const t = crearT();
  const clinica = await crearClinica(t);
  const otra = await crearClinica(t);
  const fisio = await crearUsuario(t);
  const paciente = await crearUsuario(t);
  const ajeno = await crearUsuario(t);
  await crearMembresia(t, fisio, clinica, "fisio");
  await crearMembresia(t, paciente, clinica, "paciente");
  await crearMembresia(t, ajeno, otra, "admin");
  const conversationId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("conversations", {
      pacienteId: paciente._id,
      fisioId: fisio._id,
      clinicId: clinica._id,
      pacienteUnreadCount: 0,
      fisioUnreadCount: 0,
    });
    // Alterna remitente: pares del fisio, impares del paciente.
    for (let i = 0; i < numMensajes; i++) {
      await ctx.db.insert("messages", {
        conversationId: id,
        senderId: i % 2 === 0 ? fisio._id : paciente._id,
        text: `m${i}`,
      });
    }
    return id;
  });
  return { t, clinica, fisio, paciente, ajeno, conversationId };
}

async function todasLasPaginas(
  t: T,
  user: Doc<"users">,
  conversationId: Id<"conversations">,
  numItems: number,
) {
  const textos: string[] = [];
  let cursor: string | null = null;
  let paginas = 0;
  for (;;) {
    const r: {
      page: { text: string }[];
      isDone: boolean;
      continueCursor: string;
    } = await comoUsuario(t, user).query(
      api.conversations.queries.listMessagesPaginated,
      { conversationId, paginationOpts: { numItems, cursor } },
    );
    paginas++;
    expect(r.page.length).toBeLessThanOrEqual(numItems);
    textos.push(...r.page.map((m) => m.text));
    if (r.isDone) break;
    cursor = r.continueCursor;
  }
  return { textos, paginas };
}

describe("conversations.queries.listMessagesPaginated", () => {
  it("devuelve páginas consecutivas, de la más reciente a la más antigua, sin huecos ni duplicados", async () => {
    const { t, paciente, conversationId } = await escenario(120);
    const { textos, paginas } = await todasLasPaginas(
      t,
      paciente,
      conversationId,
      50,
    );
    expect(paginas).toBe(3);
    const esperado = Array.from({ length: 120 }, (_, i) => `m${119 - i}`);
    expect(textos).toEqual(esperado);
  });

  it("mantiene la forma de cada mensaje", async () => {
    const { t, fisio, conversationId } = await escenario(1);
    const r = await comoUsuario(t, fisio).query(
      api.conversations.queries.listMessagesPaginated,
      { conversationId, paginationOpts: { numItems: 50, cursor: null } },
    );
    expect(r.page).toHaveLength(1);
    expect(Object.keys(r.page[0]).sort()).toEqual([
      "_creationTime",
      "_id",
      "conversationId",
      "readAt",
      "senderId",
      "text",
    ]);
    expect(r.page[0].readAt).toBeNull();
  });

  it("rechaza a quien no participa", async () => {
    const { t, ajeno, conversationId } = await escenario(3);
    await expect(
      comoUsuario(t, ajeno).query(
        api.conversations.queries.listMessagesPaginated,
        { conversationId, paginationOpts: { numItems: 50, cursor: null } },
      ),
    ).rejects.toThrow(/No tienes acceso/);
  });

  it("rechaza al participante que perdió la membresía", async () => {
    const { t, paciente, clinica, conversationId } = await escenario(3);
    await t.run(async (ctx) => {
      const m = await ctx.db
        .query("clinicMemberships")
        .withIndex("by_userId_clinicId", (q) =>
          q.eq("userId", paciente._id).eq("clinicId", clinica._id),
        )
        .unique();
      await ctx.db.delete(m!._id);
    });
    await expect(
      comoUsuario(t, paciente).query(
        api.conversations.queries.listMessagesPaginated,
        { conversationId, paginationOpts: { numItems: 50, cursor: null } },
      ),
    ).rejects.toThrow(/No tienes acceso/);
  });
});

describe("conversations.queries.listMessages (apps publicadas)", () => {
  it("devuelve en orden cronológico los últimos 200 mensajes", async () => {
    const { t, fisio, conversationId } = await escenario(230);
    const r = await comoUsuario(t, fisio).query(
      api.conversations.queries.listMessages,
      { conversationId },
    );
    expect(r).toHaveLength(200);
    expect(r[0].text).toBe("m30");
    expect(r[199].text).toBe("m229");
  });

  it("devuelve el hilo completo si es corto", async () => {
    const { t, fisio, conversationId } = await escenario(5);
    const r = await comoUsuario(t, fisio).query(
      api.conversations.queries.listMessages,
      { conversationId },
    );
    expect(r.map((m) => m.text)).toEqual(["m0", "m1", "m2", "m3", "m4"]);
  });

  it("rechaza a quien no participa", async () => {
    const { t, ajeno, conversationId } = await escenario(1);
    await expect(
      comoUsuario(t, ajeno).query(api.conversations.queries.listMessages, {
        conversationId,
      }),
    ).rejects.toThrow(/No tienes acceso/);
  });
});

describe("conversations.mutations.markAsRead", () => {
  it("marca solo los no leídos del otro participante y conserva los ya leídos", async () => {
    const { t, paciente, fisio, conversationId } = await escenario(6);
    // m0 (fisio) ya estaba leído desde antes; los pares son del fisio.
    const antiguoReadAt = 1_000;
    await t.run(async (ctx) => {
      const msgs = await ctx.db
        .query("messages")
        .withIndex("by_conversationId", (q) =>
          q.eq("conversationId", conversationId),
        )
        .collect();
      await ctx.db.patch(msgs[0]._id, { readAt: antiguoReadAt });
      await ctx.db.patch(conversationId, {
        pacienteUnreadCount: 2,
        fisioUnreadCount: 3,
      });
    });

    await comoUsuario(t, paciente).mutation(
      api.conversations.mutations.markAsRead,
      { conversationId },
    );

    const { msgs, conv } = await t.run(async (ctx) => ({
      msgs: await ctx.db
        .query("messages")
        .withIndex("by_conversationId", (q) =>
          q.eq("conversationId", conversationId),
        )
        .collect(),
      conv: (await ctx.db.get(conversationId))!,
    }));
    const porTexto = new Map(msgs.map((m) => [m.text, m]));
    expect(porTexto.get("m0")!.readAt).toBe(antiguoReadAt);
    for (const txt of ["m2", "m4"]) {
      expect(porTexto.get(txt)!.readAt).toBeGreaterThan(antiguoReadAt);
    }
    // Los del propio paciente siguen sin leer (los lee el fisio).
    for (const txt of ["m1", "m3", "m5"]) {
      expect(porTexto.get(txt)!.readAt).toBeUndefined();
    }
    expect(conv.pacienteUnreadCount).toBe(0);
    expect(conv.fisioUnreadCount).toBe(3);
    expect(porTexto.get("m1")!.senderId).toBe(paciente._id);
    expect(porTexto.get("m2")!.senderId).toBe(fisio._id);
  });

  it("rechaza a quien no participa sin tocar nada", async () => {
    const { t, ajeno, conversationId } = await escenario(2);
    await expect(
      comoUsuario(t, ajeno).mutation(api.conversations.mutations.markAsRead, {
        conversationId,
      }),
    ).rejects.toThrow(/No tienes acceso/);
    const leidos = await t.run(async (ctx) =>
      (
        await ctx.db
          .query("messages")
          .withIndex("by_conversationId", (q) =>
            q.eq("conversationId", conversationId),
          )
          .collect()
      ).filter((m) => m.readAt !== undefined),
    );
    expect(leidos).toHaveLength(0);
  });
});
