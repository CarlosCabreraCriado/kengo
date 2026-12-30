import { ConvexError, v } from "convex/values";
import { mutation, internalMutation } from "../_generated/server";
import {
  checkClinicPermission,
  getAuthenticatedUser,
  requireActiveSubscription,
  requireAnyActiveSubscriptionForUser,
} from "../_helpers/permissions";
import {
  assertCanAccessPaciente,
  esPacientePuro,
} from "../_helpers/authorization";
import {
  DIAS_VIGENCIA_MAX,
  ERROR_ENLACE_SOLO_PACIENTES,
  USOS_MAX,
  estaVigente,
  finVigenciaMs,
  motivoNoVigente,
} from "../_helpers/accessTokenVigencia";

const DIA_MS = 24 * 60 * 60 * 1000;

function buildUrl(token: string): string {
  const appUrl = (process.env["APP_URL"] as string) || "https://kengoapp.com";
  return `${appUrl}/magic?t=${token}`;
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const create = mutation({
  args: {
    userId: v.id("users"),
    usosMaximos: v.optional(v.number()),
    diasExpiracion: v.optional(v.number()),
    /**
     * Clínica activa del fisio. Cuando se proporciona, valida estrictamente
     * contra esa clínica (regla multiclínica: la activa manda). Sin ella,
     * fallback a "any" para compatibilidad transitoria.
     */
    clinicId: v.optional(v.id("clinics")),
  },
  handler: async (ctx, args) => {
    const requester = await getAuthenticatedUser(ctx);
    if (args.clinicId) {
      await checkClinicPermission(ctx, requester._id, args.clinicId, [
        "fisio",
        "admin",
      ]);
      await requireActiveSubscription(ctx, args.clinicId);
    } else {
      await requireAnyActiveSubscriptionForUser(ctx, requester._id);
    }
    // El magic link concede acceso a la sesión de `userId`. Exigimos que sea
    // un paciente que el solicitante gestiona; de lo contrario cualquier fisio
    // podría acuñar un enlace de login para un usuario arbitrario (ATO).
    await assertCanAccessPaciente(ctx, requester._id, args.userId);
    const targetId = args.userId;
    if (!(await esPacientePuro(ctx, targetId))) {
      throw new ConvexError(ERROR_ENLACE_SOLO_PACIENTES);
    }

    // D9: el cliente instalado solo envía `clinicId`; los topes se aplican
    // siempre en servidor y nunca se admiten valores mayores.
    const token = randomToken();
    const dias = Math.min(
      args.diasExpiracion ?? DIAS_VIGENCIA_MAX,
      DIAS_VIGENCIA_MAX,
    );
    const usosMaximos = Math.min(args.usosMaximos ?? USOS_MAX, USOS_MAX);
    const fechaExpiracion = new Date(Date.now() + dias * DIA_MS).toISOString();

    const id = await ctx.db.insert("accessTokens", {
      userId: targetId,
      token,
      usosActuales: 0,
      usosMaximos: usosMaximos > 0 ? usosMaximos : USOS_MAX,
      fechaExpiracion,
      activo: true,
      creadoPor: requester._id,
    });

    return { id: id as string, url: buildUrl(token) };
  },
});

export const revoke = mutation({
  args: { id: v.id("accessTokens") },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedUser(ctx);
    const token = await ctx.db.get(args.id);
    if (!token) return { ok: true };
    // B-10: solo quien gestiona al paciente objetivo (o el propio paciente)
    // puede revocar su token de acceso.
    await assertCanAccessPaciente(ctx, actor._id, token.userId);
    await ctx.db.patch(args.id, { activo: false });
    return { ok: true };
  },
});

export const incrementUsage = internalMutation({
  args: { id: v.id("accessTokens") },
  handler: async (ctx, args) => {
    const token = await ctx.db.get(args.id);
    if (!token) return;
    await ctx.db.patch(args.id, {
      usosActuales: token.usosActuales + 1,
      ultimoUso: new Date().toISOString(),
    });
  },
});

export const validateAndConsume = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const tok = await ctx.db
      .query("accessTokens")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();

    if (!tok) return { valid: false, error: "TOKEN_NO_ENCONTRADO" as const };
    const motivo = motivoNoVigente(tok, Date.now());
    if (motivo) return { valid: false, error: motivo };

    const user = await ctx.db.get(tok.userId);
    if (!user) return { valid: false, error: "USUARIO_NO_ENCONTRADO" as const };
    // D6: cubre los enlaces emitidos antes de la regla a usuarios que son (o
    // han pasado a ser) staff, sin migración.
    if (!(await esPacientePuro(ctx, user._id))) {
      return { valid: false, error: "TOKEN_REVOCADO" as const };
    }

    await ctx.db.patch(tok._id, {
      usosActuales: tok.usosActuales + 1,
      ultimoUso: new Date().toISOString(),
    });

    return {
      valid: true as const,
      email: user.email,
      userId: user._id as string,
      firstName: user.firstName,
    };
  },
});

/** Vida mínima restante para reutilizar un magic link en vez de acuñar otro. */
const MIN_VIDA_REUTILIZABLE_MS = 7 * 24 * 60 * 60 * 1000;

export const getOrCreateForUser = internalMutation({
  args: {
    pacienteId: v.id("users"),
    creadoPor: v.id("users"),
  },
  handler: async (ctx, args) => {
    // Punto único de acuñación para `sendByEmail` y el flujo de PDF: exigimos
    // que `creadoPor` gestione al paciente destinatario del magic link.
    await assertCanAccessPaciente(ctx, args.creadoPor, args.pacienteId);
    // D6: el staff nunca tiene enlace. Devolvemos `null` (no lanzamos) para que
    // el alta y el PDF sigan adelante sin enlace; `sendByEmail` lo traduce a
    // un error legible.
    if (!(await esPacientePuro(ctx, args.pacienteId))) return null;

    const existing = await ctx.db
      .query("accessTokens")
      .withIndex("by_userId", (q) => q.eq("userId", args.pacienteId))
      .collect();

    // Solo se reutiliza un token vigente y con margen de vida: el enlace se
    // envía con la promesa de 30 días y reaprovechar uno a punto de caducar
    // (p. ej. el que generó otra clínica para un paciente multiclínica) deja
    // al paciente sin acceso a los pocos días. Uno agotado no se reutiliza.
    const ahora = Date.now();
    const minFin = ahora + MIN_VIDA_REUTILIZABLE_MS;
    const activo = existing.find(
      (t) => estaVigente(t, ahora) && finVigenciaMs(t) > minFin,
    );
    if (activo) return { token: activo.token, url: buildUrl(activo.token) };

    const token = randomToken();
    const fechaExpiracion = new Date(
      ahora + DIAS_VIGENCIA_MAX * DIA_MS,
    ).toISOString();

    await ctx.db.insert("accessTokens", {
      userId: args.pacienteId,
      token,
      usosActuales: 0,
      usosMaximos: USOS_MAX,
      fechaExpiracion,
      activo: true,
      creadoPor: args.creadoPor,
    });

    return { token, url: buildUrl(token) };
  },
});
