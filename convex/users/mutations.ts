import { ConvexError, v } from "convex/values";
import { FunctionReference } from "convex/server";
import { mutation, internalMutation } from "../_generated/server";
import { internal } from "../_generated/api";
import { Id } from "../_generated/dataModel";
import { DEFAULT_TZ, isValidIanaTimezone } from "../_helpers/datetime";
import {
  checkClinicPermission,
  getAuthenticatedUser,
  requireActiveSubscription,
  requireAnyActiveSubscriptionForUser,
  tieneGestion,
} from "../_helpers/permissions";
import { assertCanAccessPaciente } from "../_helpers/authorization";
import {
  assertCapacidadPacientes,
  assertCapacidadFisios,
} from "../_helpers/capacity";
import { getManagedClinicIds } from "../_helpers/patientAccess";
import { mutation as mutationWithTriggers } from "../_helpers/mutationWithTriggers";
import { cascadeRemovePatient } from "../_helpers/patientCascade";

function buildSearchableText(
  firstName?: string | null,
  lastName?: string | null,
  email?: string | null,
): string {
  return [firstName ?? "", lastName ?? "", email ?? ""]
    .map((s) => s.toLowerCase().trim())
    .filter(Boolean)
    .join(" ");
}

export const upsertFromAuth = internalMutation({
  args: {
    externalId: v.string(),
    email: v.string(),
    firstName: v.string(),
    lastName: v.string(),
    emailVerified: v.boolean(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.externalId))
      .unique();

    const searchableText = buildSearchableText(
      args.firstName,
      args.lastName,
      args.email,
    );

    if (existing) {
      await ctx.db.patch(existing._id, {
        email: args.email,
        firstName: args.firstName,
        lastName: args.lastName,
        emailVerified: args.emailVerified,
        searchableText,
      });
      return existing._id;
    }

    // Fallback por email: si un fisio creó al paciente con
    // `upsertPatientWithMembership`, el registro existe como `pending-<email>`.
    // Al activar la cuenta vía Better-Auth, no hay que duplicar el `users`
    // (eso desacopla la conversación previa y rompe `listMessages` con
    // "No tienes acceso"). Promovemos el pending al externalId real.
    const email = args.email.toLowerCase().trim();
    const byEmail = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();

    if (byEmail) {
      if (byEmail.externalId.startsWith("pending-")) {
        await ctx.db.patch(byEmail._id, {
          externalId: args.externalId,
          email: args.email,
          firstName: args.firstName,
          lastName: args.lastName,
          emailVerified: args.emailVerified,
          searchableText,
        });
        return byEmail._id;
      }
      // Colisión: ya hay otra cuenta activa con este email vinculada a un
      // externalId distinto. No fusionamos (riesgo de mezclar identidades);
      // abortamos el sign-in para forzar resolución manual.
      throw new Error(
        "Conflicto: este email ya está vinculado a otra cuenta. Contacta con soporte.",
      );
    }

    return await ctx.db.insert("users", {
      externalId: args.externalId,
      email: args.email,
      firstName: args.firstName,
      lastName: args.lastName,
      emailVerified: args.emailVerified,
      searchableText,
    });
  },
});

/**
 * Actualiza datos del perfil del usuario autenticado (campos no sensibles).
 */
export const updateProfile = mutation({
  args: {
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    email: v.optional(v.string()),
    telefono: v.optional(v.string()),
    direccion: v.optional(v.string()),
    postal: v.optional(v.string()),
    numeroColegiado: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);

    const patch: Record<string, unknown> = {};
    if (args.firstName !== undefined) patch["firstName"] = args.firstName;
    if (args.lastName !== undefined) patch["lastName"] = args.lastName;
    // S05 (plan `seguridad`): el email no se cambia desde el perfil (no hay
    // verificación, D7). El argumento se conserva porque las apps instaladas
    // lo reenvían siempre; se ignora sin error.
    if (args.telefono !== undefined) patch["telefono"] = args.telefono;
    if (args.direccion !== undefined) patch["direccion"] = args.direccion;
    if (args.postal !== undefined) patch["postal"] = args.postal;
    if (args.numeroColegiado !== undefined)
      patch["numeroColegiado"] = args.numeroColegiado;

    if (Object.keys(patch).length === 0) return user._id;

    if (args.firstName !== undefined || args.lastName !== undefined) {
      patch["searchableText"] = buildSearchableText(
        args.firstName ?? user.firstName,
        args.lastName ?? user.lastName,
        user.email?.toLowerCase().trim(),
      );
    }

    await ctx.db.patch(user._id, patch);
    return user._id;
  },
});

/**
 * Sincroniza la zona horaria IANA del dispositivo del usuario autenticado.
 * La llama el cliente al arrancar y al volver de background (resume) cuando
 * detecta un cambio. Define el "día" del usuario para sessions/executions/
 * rollups (fallback Europe/Madrid mientras no esté sincronizada).
 *
 * Nunca lanza por TZ inválida (no debe romper el arranque de la app):
 * devuelve `{ accepted: false }` y no toca nada.
 *
 * La primera vez que un usuario sincroniza una TZ distinta de Madrid se
 * programa la reparación histórica de fechas (ejecuciones selladas con el
 * día Madrid en la ventana nocturna) — una única vez por usuario.
 */
export const syncTimezone = mutation({
  args: {
    timezone: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);

    if (!isValidIanaTimezone(args.timezone)) {
      console.warn(
        `[tz_sync] user=${user._id} timezone inválida recibida: ${JSON.stringify(
          args.timezone.slice(0, 80),
        )}`,
      );
      return { accepted: false as const };
    }

    if (user.timezone === args.timezone) return { accepted: true as const };

    await ctx.db.patch(user._id, {
      timezone: args.timezone,
      timezoneUpdatedAt: Date.now(),
    });

    if (
      user.timezone === undefined &&
      args.timezone !== DEFAULT_TZ &&
      user.tzRepairDoneAt === undefined
    ) {
      // Alias tipado: `_generated/api.d.ts` no incluye el módulo nuevo hasta
      // el codegen del deploy (mismo patrón que repairSessionsIntegrity).
      const repairForUser = (
        internal.migrations as Record<string, Record<string, unknown>>
      )["repairTimezoneFechas"]["repairForUser"] as FunctionReference<
        "mutation",
        "internal",
        { userId: Id<"users"> }
      >;
      await ctx.scheduler.runAfter(0, repairForUser, { userId: user._id });
    }

    return { accepted: true as const };
  },
});

/**
 * Actualiza el avatar del usuario autenticado.
 * El cliente sube el archivo a R2 vía `storage/actions.generateUploadUrl` y
 * pasa la `key` resultante (ej. `avatars/<uuid>.jpg`) que se renderiza
 * después con `assetUrl(key)`.
 */
export const updateAvatar = mutation({
  args: {
    key: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await getAuthenticatedUser(ctx);
    if (args.key !== undefined && !args.key.startsWith("avatars/")) {
      throw new Error("Key de avatar inválida");
    }
    await ctx.db.patch(user._id, { avatar: args.key ?? undefined });
    return user._id;
  },
});

/**
 * Crea (o actualiza) el documento de usuario y su clinicMembership como paciente.
 * NO crea la cuenta Better-Auth ni envía email — eso es responsabilidad de la
 * action `createPatient` que orquesta todo.
 *
 * Reglas de preservación de datos (evita que un fisio sobrescriba a otros
 * usuarios de la plataforma):
 *  - Email no existe → inserta nuevo usuario con los datos del form.
 *  - Existe pero pending (`externalId="pending-…"`) → patchea datos del form
 *    (la "creación" inicial nunca fue confirmada por el propio usuario).
 *  - Existe activo, ya es paciente en clinicId → `DUPLICADO_EN_CLINICA`.
 *  - Existe activo, es fisio/admin en clinicId → `STAFF_EN_CLINICA`.
 *  - Existe activo, sin membership en clinicId y sin `confirmReuseExisting` →
 *    `REQUIRES_CONFIRMATION` (la action debe relanzar pidiendo confirmación).
 *  - Existe activo + `confirmReuseExisting=true` → NO toca firstName/lastName/
 *    telefono; solo añade la membresía como paciente.
 *
 * Devuelve `{ userId, created, cuentaExistente }`. `created` es true solo cuando se inserta
 * un documento `users` nuevo.
 */
export const upsertPatientWithMembership = internalMutation({
  args: {
    email: v.string(),
    firstName: v.string(),
    lastName: v.string(),
    telefono: v.optional(v.string()),
    clinicId: v.id("clinics"),
    confirmReuseExisting: v.boolean(),
  },
  handler: async (ctx, args) => {
    const email = args.email.toLowerCase().trim();
    let user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();

    let created = false;
    // true cuando se vincula una cuenta ACTIVA que ya usaba Kengo en otra
    // clínica: ya tiene credenciales, así que no hay que invitarla a
    // registrarse sino avisarla de la nueva clínica.
    let cuentaExistente = false;
    if (!user) {
      const searchableText = buildSearchableText(
        args.firstName,
        args.lastName,
        email,
      );
      const userId = await ctx.db.insert("users", {
        externalId: `pending-${email}`,
        email,
        emailVerified: false,
        firstName: args.firstName,
        lastName: args.lastName,
        telefono: args.telefono,
        searchableText,
      });
      user = await ctx.db.get(userId);
      created = true;
    } else {
      const isPending = user.externalId.startsWith("pending-");
      if (isPending) {
        // El usuario fue creado por otro fisio pero nunca activó la cuenta:
        // permitimos sobrescribir los datos con los del form actual.
        const searchableText = buildSearchableText(
          args.firstName,
          args.lastName,
          email,
        );
        await ctx.db.patch(user._id, {
          firstName: args.firstName,
          lastName: args.lastName,
          ...(args.telefono !== undefined && { telefono: args.telefono }),
          searchableText,
        });
      } else {
        // Usuario activo: comprobar membership en la clínica destino antes
        // de exigir confirmación, para que los códigos de error sean precisos.
        const existing = await ctx.db
          .query("clinicMemberships")
          .withIndex("by_userId_clinicId", (q) =>
            q.eq("userId", user!._id).eq("clinicId", args.clinicId),
          )
          .unique();

        if (existing?.puesto === "paciente") {
          throw new ConvexError({
            code: "DUPLICADO_EN_CLINICA",
            message: "Este paciente ya está registrado en tu clínica.",
          });
        }
        if (existing && tieneGestion(existing.puesto)) {
          throw new ConvexError({
            code: "STAFF_EN_CLINICA",
            message:
              "Este email pertenece a un profesional de esta clínica.",
          });
        }

        if (!args.confirmReuseExisting) {
          throw new ConvexError({
            code: "REQUIRES_CONFIRMATION",
            message:
              "Este email ya está registrado en la plataforma. Confirma la vinculación.",
          });
        }

        // Confirmado: vinculamos sin tocar nombre/apellidos/teléfono globales.
        cuentaExistente = true;
      }
    }

    if (!user) throw new Error("Error creando usuario");

    // Garantizar membresía como paciente (idempotente para los casos pending
    // y nuevo; para "activo confirmado" se ejecuta aquí porque ya sabemos que
    // no había membresía conflictiva).
    const existingMembership = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId_clinicId", (q) =>
        q.eq("userId", user!._id).eq("clinicId", args.clinicId),
      )
      .unique();

    if (!existingMembership) {
      // Cap de pacientes de la variante base: solo bloquea el alta neta.
      await assertCapacidadPacientes(ctx, args.clinicId);
      await ctx.db.insert("clinicMemberships", {
        userId: user._id,
        clinicId: args.clinicId,
        puesto: "paciente",
      });
    }

    return { userId: user._id as Id<"users">, created, cuentaExistente };
  },
});

/**
 * Actualiza datos básicos de un paciente y reconcilia sus membresías de
 * paciente en las clínicas que gestiona el fisio.
 *
 * S05 (plan `seguridad`):
 *   - Nunca edita al propio fisio ni a un miembro del staff (fisio/admin en
 *     cualquier clínica, aunque también sea paciente).
 *   - Solo reconcilia membresías `paciente`; la gestión de puestos de staff es
 *     exclusiva de `clinicMemberships.add/promoteToAdmin/expel*`.
 *   - El email solo se corrige en un paciente pendiente de activar y sin
 *     colisionar con otro usuario; reenviar el actual se ignora.
 */
export const updatePatient = mutationWithTriggers({
  args: {
    patientId: v.id("users"),
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    email: v.optional(v.string()),
    telefono: v.optional(v.string()),
    /**
     * Clínica activa del fisio en el frontend. Cuando se proporciona se
     * valida estrictamente contra esa clínica (regla multiclínica: la activa
     * manda). Si no se pasa, fallback al chequeo "any" — deuda transitoria.
     */
    clinicId: v.optional(v.id("clinics")),
    clinicMemberships: v.optional(
      v.array(
        v.object({
          clinicId: v.id("clinics"),
          // Los tres literales se conservan por compatibilidad de firma; solo
          // `paciente` se acepta.
          puesto: v.union(
            v.literal("fisio"),
            v.literal("paciente"),
            v.literal("admin"),
          ),
        }),
      ),
    ),
  },
  handler: async (ctx, args) => {
    const fisio = await getAuthenticatedUser(ctx);
    if (args.clinicId) {
      await checkClinicPermission(ctx, fisio._id, args.clinicId, [
        "fisio",
        "admin",
      ]);
      await requireActiveSubscription(ctx, args.clinicId);
    } else {
      await requireAnyActiveSubscriptionForUser(ctx, fisio._id);
    }
    const patientId: Id<"users"> = args.patientId;
    if (patientId === fisio._id) {
      throw new ConvexError({
        code: "NO_ACCESO",
        message: "Edita tus propios datos desde tu perfil.",
      });
    }
    // El paciente debe ser accesible por el fisio (miembro paciente de una
    // clínica que gestiona). Sin esto, un fisio podía editar datos o
    // reconciliar membresías de un paciente de una clínica ajena.
    await assertCanAccessPaciente(ctx, fisio._id, patientId);

    const membresiasPaciente = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId", (q) => q.eq("userId", patientId))
      .collect();
    if (membresiasPaciente.some((m) => tieneGestion(m.puesto))) {
      throw new ConvexError({
        code: "NO_ACCESO",
        message:
          "No puedes editar los datos de un miembro del equipo de una clínica.",
      });
    }

    const current = await ctx.db.get(patientId);
    if (!current) {
      throw new ConvexError({
        code: "NO_ENCONTRADO",
        message: "Paciente no encontrado.",
      });
    }

    // Patch de datos básicos
    const patch: Record<string, unknown> = {};
    if (args.firstName !== undefined) patch["firstName"] = args.firstName;
    if (args.lastName !== undefined) patch["lastName"] = args.lastName;
    if (args.telefono !== undefined) patch["telefono"] = args.telefono;

    const emailActual = current.email.toLowerCase().trim();
    const emailNuevo = args.email?.toLowerCase().trim();
    const cambiaEmail = !!emailNuevo && emailNuevo !== emailActual;
    if (cambiaEmail) {
      if (!current.externalId.startsWith("pending-")) {
        throw new ConvexError({
          code: "EMAIL_NO_EDITABLE",
          message:
            "El email de un paciente que ya ha activado su cuenta no se puede cambiar. Escribe a soporte si necesitas corregirlo.",
        });
      }
      const otros = await ctx.db
        .query("users")
        .withIndex("by_email", (q) => q.eq("email", emailNuevo))
        .collect();
      if (otros.some((u) => u._id !== patientId)) {
        throw new ConvexError({
          code: "EMAIL_EN_USO",
          message: "Ya existe una cuenta con ese email.",
        });
      }
      patch["email"] = emailNuevo;
      patch["externalId"] = `pending-${emailNuevo}`;

      // El código nominal del paciente está vinculado a su email: se corrige
      // en las clínicas donde es paciente.
      for (const m of membresiasPaciente) {
        const codigos = await ctx.db
          .query("accessCodes")
          .withIndex("by_clinicId", (q) => q.eq("clinicId", m.clinicId))
          .collect();
        for (const c of codigos) {
          if (
            c.tipo === "paciente" &&
            c.email?.toLowerCase().trim() === emailActual
          ) {
            await ctx.db.patch(c._id, { email: emailNuevo });
          }
        }
      }
    }

    if (
      args.firstName !== undefined ||
      args.lastName !== undefined ||
      cambiaEmail
    ) {
      patch["searchableText"] = buildSearchableText(
        args.firstName ?? current.firstName,
        args.lastName ?? current.lastName,
        cambiaEmail ? emailNuevo : emailActual,
      );
    }

    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(patientId, patch);
    }

    // Reconciliar membresías de paciente si se proporcionan. La reconciliación
    // se limita ESTRICTAMENTE a las clínicas que el fisio gestiona: nunca se
    // tocan las membresías del paciente en clínicas ajenas.
    if (args.clinicMemberships) {
      for (const m of args.clinicMemberships) {
        if (m.puesto !== "paciente") {
          throw new ConvexError({
            code: "NO_ACCESO",
            message:
              "Los puestos de fisio o admin se gestionan desde el equipo de la clínica.",
          });
        }
      }

      const managedClinicIds = new Set(
        (await getManagedClinicIds(ctx, fisio._id)).map((id) => String(id)),
      );
      for (const m of args.clinicMemberships) {
        if (!managedClinicIds.has(String(m.clinicId))) {
          throw new ConvexError({
            code: "NO_ACCESO",
            message:
              "No puedes modificar membresías en una clínica que no gestionas.",
          });
        }
      }

      const deseadas = new Set(
        args.clinicMemberships.map((m) => String(m.clinicId)),
      );
      const existentes = new Set(
        membresiasPaciente.map((m) => String(m.clinicId)),
      );

      // Bajas (solo membresías `paciente` en clínicas gestionadas; el usuario
      // no tiene otras, se ha comprobado arriba), con la misma cascada que
      // `clinicMemberships.remove`.
      for (const m of membresiasPaciente) {
        if (!managedClinicIds.has(String(m.clinicId))) continue;
        if (deseadas.has(String(m.clinicId))) continue;
        await ctx.db.delete(m._id);
        await cascadeRemovePatient(ctx, patientId, m.clinicId);
      }

      // Altas
      for (const m of args.clinicMemberships) {
        if (existentes.has(String(m.clinicId))) continue;
        await ctx.db.insert("clinicMemberships", {
          userId: patientId,
          clinicId: m.clinicId,
          puesto: "paciente",
        });
        existentes.add(String(m.clinicId));
      }
    }

    return patientId;
  },
});
