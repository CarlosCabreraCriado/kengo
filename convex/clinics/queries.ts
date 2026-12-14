import { v } from "convex/values";
import { query } from "../_generated/server";
import { getAuthenticatedUser, tieneGestion } from "../_helpers/permissions";
import { assertCanAccessClinic } from "../_helpers/authorization";
import { batchGet, batchGetMap } from "../_helpers/batchGet";

export const myClinicsList = query({
  args: {},
  handler: async (ctx) => {
    const user = await getAuthenticatedUser(ctx);

    const memberships = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .collect();

    const uniqueClinicIds = Array.from(
      new Set(memberships.map((m) => m.clinicId)),
    );
    const [clinicsMap, allFiles] = await Promise.all([
      batchGetMap(ctx, uniqueClinicIds),
      Promise.all(
        uniqueClinicIds.map((clinicId) =>
          ctx.db
            .query("clinicFiles")
            .withIndex("by_clinicId", (q) => q.eq("clinicId", clinicId))
            .collect(),
        ),
      ),
    ]);

    const filesByClinic = new Map(
      uniqueClinicIds.map((id, i) => [id, allFiles[i] ?? []]),
    );

    return memberships
      .map((m) => {
        const clinic = clinicsMap.get(m.clinicId);
        if (!clinic) return null;
        const imagenes = (filesByClinic.get(m.clinicId) ?? []).map((f) => ({
          id: f._id,
          fileId: f.fileId,
        }));
        return { ...clinic, puesto: m.puesto, imagenes };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);
  },
});

/**
 * Miembros de una clínica. Con puesto de gestión, el documento completo de
 * cada miembro. Sin él (paciente), solo el staff y sus datos de contacto
 * profesional (D13, plan `seguridad`): nunca otros pacientes ni DNI,
 * dirección, fecha de nacimiento o `externalId`.
 */
export const getMembers = query({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    await assertCanAccessClinic(ctx, user._id, args.clinicId);

    const clinic = await ctx.db.get(args.clinicId);
    const ownerUserId = clinic?.ownerUserId;

    const memberships = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", args.clinicId))
      .collect();
    const gestiona = memberships.some(
      (m) => m.userId === user._id && tieneGestion(m.puesto),
    );
    const visibles = gestiona
      ? memberships
      : memberships.filter((m) => tieneGestion(m.puesto));

    const users = await batchGet(
      ctx,
      visibles.map((m) => m.userId),
    );

    return visibles
      .map((m, i) => {
        const u = users[i];
        if (!u) return null;
        const isOwner = ownerUserId !== undefined && u._id === ownerUserId;
        if (gestiona) return { ...u, puesto: m.puesto, isOwner };
        return {
          _id: u._id,
          _creationTime: u._creationTime,
          firstName: u.firstName,
          lastName: u.lastName,
          avatar: u.avatar,
          email: u.email,
          emailVerified: u.emailVerified,
          telefono: u.telefono,
          numeroColegiado: u.numeroColegiado,
          puesto: m.puesto,
          isOwner,
        };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);
  },
});
