import { v, ConvexError } from "convex/values";
import { mutation } from "../_generated/server";
import { internal } from "../_generated/api";
import { codigoDeAlfabeto } from "../_helpers/randomCode";
import {
  getAuthenticatedUser,
  checkClinicPermission,
  requireActiveSubscription,
} from "../_helpers/permissions";
import {
  assertCapacidadFisios,
  assertCapacidadPacientes,
} from "../_helpers/capacity";

// Todos los códigos generados por la app son invitaciones nominales de un
// único uso con caducidad fija de 30 días. La regla vive aquí (no en cada
// caller) para que cualquier cliente que invoque `create` herede el mismo
// comportamiento sin posibilidad de override.
const USOS_MAXIMOS = 1;
const DIAS_EXPIRACION = 30;

export const create = mutation({
  args: {
    clinicId: v.id("clinics"),
    tipo: v.union(v.literal("fisioterapeuta"), v.literal("paciente")),
    email: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    await checkClinicPermission(ctx, user._id, args.clinicId, [
      "fisio",
      "admin",
    ]);

    // Los códigos son invitaciones nominales: requieren email vinculado
    // tanto para pacientes como para fisios.
    const emailNorm = args.email?.trim().toLowerCase() || undefined;
    if (args.tipo === "paciente" && !emailNorm) {
      throw new ConvexError({
        code: "EMAIL_OBLIGATORIO_PACIENTE",
        message: "Los códigos de paciente deben estar vinculados a un email.",
      });
    }
    // S04 (plan `seguridad`): un código de fisio sin email lo podía canjear
    // cualquiera que lo viera y entrar como profesional de la clínica.
    if (args.tipo === "fisioterapeuta" && !emailNorm) {
      throw new ConvexError({
        code: "EMAIL_OBLIGATORIO",
        message:
          "Los códigos de fisioterapeuta deben estar vinculados a un email.",
      });
    }

    await requireActiveSubscription(ctx, args.clinicId);

    // Validación preventiva de los límites del plan. Aunque `consume` también
    // los verifica, hacerlo aquí evita generar códigos que van a fallar al
    // canjearse y permite mostrar al admin el camino comercial (ventas o
    // variante ilimitada) en el momento de la generación.
    if (args.tipo === "fisioterapeuta") {
      await assertCapacidadFisios(ctx, args.clinicId);
    } else {
      await assertCapacidadPacientes(ctx, args.clinicId);
    }

    const codigo = generateRandomCode(8);
    const fechaExpiracion = new Date(
      Date.now() + DIAS_EXPIRACION * 24 * 60 * 60 * 1000,
    ).toISOString();

    const codeId = await ctx.db.insert("accessCodes", {
      clinicId: args.clinicId,
      codigo,
      tipo: args.tipo,
      activo: true,
      usosMaximos: USOS_MAXIMOS,
      usosActuales: 0,
      fechaExpiracion,
      email: emailNorm,
      creadoPor: user._id,
    });

    return { codeId, codigo };
  },
});

export const consume = mutation({
  args: {
    codigo: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const codigoNorm = args.codigo.trim().toUpperCase();

    // Buscar codigo
    const codeDoc = await ctx.db
      .query("accessCodes")
      .withIndex("by_codigo", (q) => q.eq("codigo", codigoNorm))
      .unique();

    if (!codeDoc) {
      throw new ConvexError({
        code: "CODIGO_NO_ENCONTRADO",
        message: "El código no existe",
      });
    }

    // Validar activo
    if (!codeDoc.activo) {
      throw new ConvexError({
        code: "CODIGO_INACTIVO",
        message: "El código ha sido desactivado",
      });
    }

    // Validar expiracion
    if (codeDoc.fechaExpiracion) {
      const ahora = new Date();
      const expiracion = new Date(codeDoc.fechaExpiracion);
      if (ahora > expiracion) {
        throw new ConvexError({
          code: "CODIGO_EXPIRADO",
          message: "El código ha expirado",
        });
      }
    }

    // Validar usos
    if (
      codeDoc.usosMaximos !== undefined &&
      codeDoc.usosActuales >= codeDoc.usosMaximos
    ) {
      throw new ConvexError({
        code: "CODIGO_AGOTADO",
        message: "El código ha alcanzado el límite de usos",
      });
    }

    // Validar email si el codigo esta vinculado a uno especifico
    if (codeDoc.email) {
      if (user.email.toLowerCase() !== codeDoc.email.toLowerCase()) {
        throw new ConvexError({
          code: "EMAIL_NO_COINCIDE",
          message: "Este código está vinculado a otro email",
        });
      }
    }

    // Verificar si ya es miembro de la clinica
    const existingMembership = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId_clinicId", (q) =>
        q.eq("userId", user._id).eq("clinicId", codeDoc.clinicId),
      )
      .unique();

    if (existingMembership) {
      // Caso especial: el usuario ya pertenece a la clínica como paciente y
      // recibe una invitación como fisio. En lugar de rechazar, promovemos
      // la membresía existente (mismo `_id`, sin crear duplicados). Cualquier
      // otra colisión (fisio→fisio, admin→fisio, paciente→paciente, etc.)
      // sigue siendo YA_VINCULADO porque no hay nada que promover.
      const esPromocion =
        existingMembership.puesto === "paciente" &&
        codeDoc.tipo === "fisioterapeuta";

      if (!esPromocion) {
        throw new ConvexError({
          code: "YA_VINCULADO",
          message: "Ya estás vinculado a esta clínica",
        });
      }

      // Replicar las mismas garantías que la rama "alta nueva": al promover
      // a fisio la quantity facturable sube en +1, así que aplicamos el
      // límite de autoservicio y disparamos el sync con Stripe. (La promoción
      // libera un slot de paciente, así que el cap de pacientes no aplica.)
      await assertCapacidadFisios(ctx, codeDoc.clinicId);
      // B-10: promover a fisio añade un asiento facturable; exigir suscripción
      // operativa (un código emitido antes de un impago no debe subir la
      // quantity de una clínica que Stripe no podrá cobrar).
      await requireActiveSubscription(ctx, codeDoc.clinicId);

      await ctx.db.patch(existingMembership._id, {
        puesto: "fisio",
        tambienEsPaciente: true,
      });
      await ctx.db.patch(codeDoc._id, {
        usosActuales: codeDoc.usosActuales + 1,
      });
      await ctx.scheduler.runAfter(
        0,
        internal.billing.internal.syncQuantityFromMemberships,
        { clinicId: codeDoc.clinicId },
      );

      const clinic = await ctx.db.get(codeDoc.clinicId);
      return {
        clinicId: codeDoc.clinicId,
        nombreClinica: clinic?.nombre ?? "",
        tipo: codeDoc.tipo,
        promovido: true,
      };
    }

    const puesto: "fisio" | "paciente" =
      codeDoc.tipo === "fisioterapeuta" ? "fisio" : "paciente";

    // Si el código es de fisio, validar que la clínica no supera el límite
    // de plan autoservicio. La quantity facturada incluye fisio + admin.
    // Si es de paciente, aplicar el cap de pacientes de la variante base.
    if (puesto === "fisio") {
      await assertCapacidadFisios(ctx, codeDoc.clinicId);
      // B-10: alta de fisio = asiento facturable; exigir suscripción operativa.
      await requireActiveSubscription(ctx, codeDoc.clinicId);
    } else {
      await assertCapacidadPacientes(ctx, codeDoc.clinicId);
    }

    await ctx.db.insert("clinicMemberships", {
      userId: user._id,
      clinicId: codeDoc.clinicId,
      puesto,
      tambienEsPaciente: puesto === "fisio" ? true : undefined,
    });

    await ctx.db.patch(codeDoc._id, {
      usosActuales: codeDoc.usosActuales + 1,
    });

    // Auto-asignar al fisio que generó el código como responsable del
    // paciente recién canjeado. Solo si el creador sigue siendo miembro
    // fisio/admin de la clínica; si no, se omite y el paciente queda sin
    // responsable (visible desde /mis-pacientes/asignacion).
    if (puesto === "paciente") {
      const creadorMembership = await ctx.db
        .query("clinicMemberships")
        .withIndex("by_userId_clinicId", (q) =>
          q.eq("userId", codeDoc.creadoPor).eq("clinicId", codeDoc.clinicId),
        )
        .unique();
      if (
        creadorMembership &&
        (creadorMembership.puesto === "fisio" ||
          creadorMembership.puesto === "admin")
      ) {
        const existingAssignment = await ctx.db
          .query("assignments")
          .withIndex("by_pacienteId_clinicId", (q) =>
            q.eq("pacienteId", user._id).eq("clinicId", codeDoc.clinicId),
          )
          .unique();
        if (!existingAssignment) {
          await ctx.db.insert("assignments", {
            pacienteId: user._id,
            fisioId: codeDoc.creadoPor,
            clinicId: codeDoc.clinicId,
          });
        }
      }
    }

    // Si el nuevo miembro es fisio, sincronizar quantity con Stripe.
    if (puesto === "fisio") {
      await ctx.scheduler.runAfter(
        0,
        internal.billing.internal.syncQuantityFromMemberships,
        { clinicId: codeDoc.clinicId },
      );
    }

    const clinic = await ctx.db.get(codeDoc.clinicId);

    return {
      clinicId: codeDoc.clinicId,
      nombreClinica: clinic?.nombre ?? "",
      tipo: codeDoc.tipo,
      promovido: false,
    };
  },
});

export const deactivate = mutation({
  args: { codeId: v.id("accessCodes") },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const code = await ctx.db.get(args.codeId);
    if (!code) return;
    // B-10: solo un fisio/admin de la clínica del código puede (des)activarlo.
    await checkClinicPermission(ctx, user._id, code.clinicId, [
      "fisio",
      "admin",
    ]);
    await ctx.db.patch(args.codeId, { activo: false });
  },
});

export const reactivate = mutation({
  args: { codeId: v.id("accessCodes") },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    const code = await ctx.db.get(args.codeId);
    if (!code) return;
    await checkClinicPermission(ctx, user._id, code.clinicId, [
      "fisio",
      "admin",
    ]);
    await ctx.db.patch(args.codeId, { activo: true });
  },
});

function generateRandomCode(length: number): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return codigoDeAlfabeto(chars, length);
}
