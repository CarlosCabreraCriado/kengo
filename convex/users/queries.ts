import { v } from "convex/values";
import { query } from "../_generated/server";
import { Id } from "../_generated/dataModel";
import {
  getAuthenticatedUser,
  esPaciente,
  tieneGestion,
} from "../_helpers/permissions";
import {
  assertCanAccessClinic,
  assertCanAccessPaciente,
} from "../_helpers/authorization";
import { getManagedClinicIds } from "../_helpers/patientAccess";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const me = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;

    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", identity.subject))
      .unique();

    if (!user) return null;

    const memberships = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .collect();

    const clinicas = await Promise.all(
      memberships.map(async (m) => {
        const clinic = await ctx.db.get(m.clinicId);
        if (!clinic) return null;
        return {
          clinicId: clinic._id,
          puesto: m.puesto,
          nombre: clinic.nombre,
        };
      }),
    );

    const clinicasFiltered = clinicas.filter(
      (c): c is NonNullable<typeof c> => c !== null,
    );

    const hasFisioAccess = memberships.some((m) => tieneGestion(m.puesto));
    const hasPacienteAccess = memberships.some((m) => esPaciente(m.puesto));

    const detalle = {
      dni: user.dni ?? "",
      telefono: user.telefono ?? "",
      direccion: user.direccion ?? "",
      postal: user.postal ?? "",
    };

    return {
      ...user,
      clinicas: clinicasFiltered,
      esFisio: hasFisioAccess,
      esPaciente: hasPacienteAccess || !hasFisioAccess,
      detalle,
    };
  },
});

/**
 * Pre-check para el flujo "Nuevo paciente" antes de invocar la action de
 * creación. Permite al frontend mostrar confirmación o bloquear según el
 * estado del email tecleado. La verificación definitiva se repite en
 * `upsertPatientWithMembership` — esto es solo UX.
 *
 * Estados devueltos:
 *   - `new`                — el email no existe en la plataforma.
 *   - `invalid_email`      — formato inválido (cliente debería validar también).
 *   - `existing_pending`   — existe pero nunca activó la cuenta
 *                            (externalId="pending-…"). Se trata como nuevo.
 *   - `existing_active`    — existe y está activo en la plataforma. Requiere
 *                            confirmación; sus datos personales NO se modifican.
 *   - `duplicate_in_clinic`— ya es paciente en la clínica activa.
 *   - `staff_in_clinic`    — es fisio/admin de la clínica activa.
 *
 * Seguridad: el requester debe ser fisio/admin de `clinicId`.
 */
export const precheckPatientEmail = query({
  args: { email: v.string(), clinicId: v.id("clinics") },
  handler: async (ctx, args) => {
    const requester = await getAuthenticatedUser(ctx);
    await assertCanAccessClinic(ctx, requester._id, args.clinicId, [
      "fisio",
      "admin",
    ]);

    const email = args.email.toLowerCase().trim();
    if (!EMAIL_REGEX.test(email)) {
      return { status: "invalid_email" as const };
    }

    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();

    if (!user) return { status: "new" as const };

    const isPending = user.externalId.startsWith("pending-");
    if (isPending) {
      return {
        status: "existing_pending" as const,
        firstName: user.firstName,
        lastName: user.lastName,
      };
    }

    const membership = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId_clinicId", (q) =>
        q.eq("userId", user._id).eq("clinicId", args.clinicId),
      )
      .unique();

    if (membership?.puesto === "paciente") {
      return { status: "duplicate_in_clinic" as const };
    }
    if (membership && tieneGestion(membership.puesto)) {
      return { status: "staff_in_clinic" as const };
    }

    return {
      status: "existing_active" as const,
      firstName: user.firstName,
      lastName: user.lastName,
    };
  },
});

export const getById = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const requester = await getAuthenticatedUser(ctx);
    if (requester._id !== args.userId) {
      // Solo se permite consultar datos de otro usuario cuando existe una
      // relación clínica-profesional vigente (fisio/admin sobre un paciente).
      await assertCanAccessPaciente(ctx, requester._id, args.userId);
      const user = await ctx.db.get(args.userId);
      if (!user) return null;
      // S05: el cliente oculta «Editar paciente» a los miembros del equipo
      // que también son pacientes (`updatePatient` los rechaza).
      const membresias = await ctx.db
        .query("clinicMemberships")
        .withIndex("by_userId", (q) => q.eq("userId", args.userId))
        .collect();
      return {
        ...user,
        esEquipo: membresias.some((m) => tieneGestion(m.puesto)),
      };
    }
    return await ctx.db.get(args.userId);
  },
});

/** Minúsculas y sin tildes, para comparar texto de búsqueda. */
function normalizarBusqueda(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function tokensBusqueda(texto: string): string[] {
  return normalizarBusqueda(texto).split(/\s+/).filter(Boolean);
}

/**
 * Cada token del término es prefijo de alguna palabra del usuario (nombre,
 * apellidos o email; el email cuenta también por sus partes).
 */
function coincideBusqueda(
  u: {
    firstName?: string;
    lastName?: string;
    email?: unknown;
    searchableText?: unknown;
  },
  tokens: string[],
): boolean {
  const base =
    typeof u.searchableText === "string" && u.searchableText.length > 0
      ? u.searchableText
      : [u.firstName, u.lastName, typeof u.email === "string" ? u.email : ""]
          .filter(Boolean)
          .join(" ");
  const palabras = normalizarBusqueda(base)
    .split(/[\s@._+-]+/)
    .filter(Boolean);
  const completo = normalizarBusqueda(base).split(/\s+/).filter(Boolean);
  const todas = [...palabras, ...completo];
  return tokens.every((tok) => todas.some((p) => p.startsWith(tok)));
}

/**
 * Lista pacientes (puesto="paciente") de una o varias clínicas. Deduplica
 * por userId cuando un paciente pertenece a múltiples clínicas del fisio.
 *
 * Por defecto excluye a los fisios/admins que actúan como sus propios
 * pacientes (`tambienEsPaciente === true`): no se contabilizan ni aparecen
 * en el listado clínico habitual. Pasar `includeFisiosAsPatient: true` para
 * incluirlos — cada entrada llevará `esEquipo: true` para que el frontend
 * pueda marcarlos con badge.
 */
export const listPatientsByClinic = query({
  args: {
    clinicId: v.optional(v.id("clinics")),
    clinicIds: v.optional(v.array(v.id("clinics"))),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
    includeFisiosAsPatient: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);

    const resolvedIds =
      args.clinicIds ?? (args.clinicId ? [args.clinicId] : []);
    if (resolvedIds.length === 0) {
      return { results: [], total: 0 };
    }

    // Solo clínicas donde quien llama gestiona: un paciente no lista a los
    // demás pacientes de su clínica (S06, plan `seguridad`).
    const userClinicIds = new Set(await getManagedClinicIds(ctx, user._id));
    for (const cid of resolvedIds) {
      if (!userClinicIds.has(cid)) {
        throw new Error("No tienes acceso a esta clínica");
      }
    }

    const allMemberships = await Promise.all(
      resolvedIds.map((cid) =>
        ctx.db
          .query("clinicMemberships")
          .withIndex("by_clinicId", (q) => q.eq("clinicId", cid))
          .collect(),
      ),
    );

    const includeFisios = args.includeFisiosAsPatient === true;
    const equipoUserIds = new Set<Id<"users">>();
    const allowedUserIds = new Set<Id<"users">>();
    for (const m of allMemberships.flat()) {
      if (esPaciente(m.puesto)) {
        allowedUserIds.add(m.userId);
      } else if (includeFisios && m.tambienEsPaciente === true) {
        allowedUserIds.add(m.userId);
        equipoUserIds.add(m.userId);
      }
    }

    let filtered: Array<{
      _id: Id<"users">;
      _creationTime: number;
      firstName: string;
      lastName: string;
      [k: string]: unknown;
    }>;

    // Se parte siempre de las membresías de la clínica: el índice
    // `search_users` es global (sin campo de filtro por clínica), y tomar sus
    // N primeros resultados para filtrar después dejaba fuera a pacientes
    // propios en cuanto había más coincidencias en otras clínicas (S04).
    const userIds = Array.from(allowedUserIds);
    const users = await Promise.all(userIds.map((id) => ctx.db.get(id)));
    filtered = users.filter((u): u is NonNullable<typeof u> => u !== null);

    const tokens = tokensBusqueda(args.search ?? "");
    if (tokens.length > 0) {
      filtered = filtered.filter((u) => coincideBusqueda(u, tokens));
    }

    filtered.sort((a, b) =>
      `${a.firstName} ${a.lastName}`.localeCompare(
        `${b.firstName} ${b.lastName}`,
      ),
    );

    const total = filtered.length;
    const offset = args.offset ?? 0;
    const limit = args.limit ?? filtered.length;
    const results = filtered
      .slice(offset, offset + limit)
      .map((u) => ({ ...u, esEquipo: equipoUserIds.has(u._id) }));

    return { results, total };
  },
});
