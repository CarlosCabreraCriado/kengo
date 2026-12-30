import { v } from "convex/values";
import { query } from "../_generated/server";
import {
  getAuthenticatedUser,
  PUESTOS_GESTION,
  tieneGestion,
} from "../_helpers/permissions";
import { Id } from "../_generated/dataModel";
import { assertCanAccessClinic } from "../_helpers/authorization";
import { batchGetMap } from "../_helpers/batchGet";

export const listByClinic = query({
  args: { clinicId: v.id("clinics") },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    await assertCanAccessClinic(ctx, user._id, args.clinicId, PUESTOS_GESTION);

    const assignments = await ctx.db
      .query("assignments")
      .withIndex("by_clinicId", (q) => q.eq("clinicId", args.clinicId))
      .collect();

    const userIds = [
      ...assignments.map((a) => a.pacienteId),
      ...assignments.map((a) => a.fisioId),
    ];
    const usersMap = await batchGetMap(ctx, userIds);

    // Solo lo que pinta el cliente (`asignaciones.service.ts`), no el
    // documento `users` completo (S06, plan `seguridad`).
    const resumen = (id: Id<"users">) => {
      const u = usersMap.get(id);
      return u
        ? {
            _id: u._id,
            firstName: u.firstName,
            lastName: u.lastName,
            avatar: u.avatar,
          }
        : null;
    };
    return assignments.map((a) => ({
      ...a,
      paciente: resumen(a.pacienteId),
      fisio: resumen(a.fisioId),
    }));
  },
});

export const getFisioResponsable = query({
  args: {
    pacienteId: v.id("users"),
    clinicId: v.id("clinics"),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const membership = await assertCanAccessClinic(
      ctx,
      user._id,
      args.clinicId,
    );
    // Un paciente solo puede consultar su propio responsable (S06).
    if (!tieneGestion(membership.puesto) && args.pacienteId !== user._id) {
      throw new Error("No tienes acceso a este recurso");
    }

    const assignment = await ctx.db
      .query("assignments")
      .withIndex("by_pacienteId_clinicId", (q) =>
        q.eq("pacienteId", args.pacienteId).eq("clinicId", args.clinicId),
      )
      .unique();

    if (!assignment) return null;

    const fisio = await ctx.db.get(assignment.fisioId);
    if (!fisio) return null;

    return {
      _id: assignment._id,
      pacienteId: assignment.pacienteId,
      fisioId: assignment.fisioId,
      clinicId: assignment.clinicId,
      _creationTime: assignment._creationTime,
      fisioNombre: fisio.firstName,
      fisioApellido: fisio.lastName,
      fisioEmail: fisio.email,
      fisioAvatar: fisio.avatar,
    };
  },
});
