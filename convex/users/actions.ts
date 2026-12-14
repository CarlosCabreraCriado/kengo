"use node";

import { ConvexError, v } from "convex/values";
import { action } from "../_generated/server";
import { api, internal } from "../_generated/api";
import { Id } from "../_generated/dataModel";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getSiteUrl(): string {
  return process.env["SITE_URL"]!;
}

function getAppUrl(): string {
  return process.env["APP_URL"] || "https://kengoapp.com";
}

/**
 * Crea un paciente completo desde el flujo "añadir paciente" del fisio.
 *
 * Orquesta:
 *  1. Validar email/clínica
 *  2. Crear cuenta Better-Auth (si tiene password) — requireEmailVerification=false
 *  3. Crear/upsert documento `users` + clinicMembership(puesto=paciente)
 *  4. Auto-asignar al fisio creador como responsable
 *  5. Generar magic link (access token, 30 días) y código de acceso nominal
 *     (accessCode tipo paciente, email vinculado, 1 uso, 30 días)
 *  6. Enviar email al paciente con ambos
 *
 * Idempotente: si el email ya existe en la app, reutiliza el usuario y
 * solo asegura la membresía. El password se omite si la cuenta ya existe.
 */
export const createPatient = action({
  args: {
    firstName: v.string(),
    lastName: v.string(),
    email: v.string(),
    telefono: v.optional(v.string()),
    password: v.optional(v.string()),
    clinicId: v.id("clinics"),
    /**
     * Cuando el email ya pertenece a un usuario activo en la plataforma, esta
     * bandera autoriza la vinculación a la clínica sin sobrescribir sus datos
     * personales. Debe haberse precedido del flujo de confirmación en UI.
     */
    confirmReuseExisting: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{
    success: boolean;
    error?: string;
    code?: string;
    userId?: string;
    accessToken?: { id: string; url: string };
    codigoAcceso?: string;
    emailEnviado?: boolean;
    /** El paciente ya tenía cuenta en otra clínica: sin código de registro. */
    cuentaExistente?: boolean;
  }> => {
    const firstName = args.firstName.trim();
    const lastName = args.lastName.trim();
    const email = args.email.toLowerCase().trim();

    if (!firstName || !lastName) {
      return { success: false, error: "Nombre y apellidos son obligatorios", code: "DATOS_INVALIDOS" };
    }
    if (!EMAIL_REGEX.test(email)) {
      return { success: false, error: "Email no válido", code: "DATOS_INVALIDOS" };
    }

    // Bloquea la creación si la clínica no tiene suscripción operativa.
    // Lanza ConvexError({ code: "SUBSCRIPTION_INACTIVE" }) — el frontend lo
    // captura globalmente en SubscriptionGateService.
    await ctx.runQuery(internal.billing.internal.assertActiveSubscription, {
      clinicId: args.clinicId,
    });

    // Validar que el requester sea fisio/admin de la clínica destino antes de
    // cualquier escritura. Cierra el gap de poder llamar la action con un
    // clinicId arbitrario.
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return { success: false, error: "No autenticado", code: "NO_AUTENTICADO" };
    }
    try {
      await ctx.runQuery(internal.users.internal.assertCanCreatePatientInClinic, {
        externalId: identity.subject,
        clinicId: args.clinicId,
      });
    } catch {
      return {
        success: false,
        error: "No tienes acceso a esta clínica",
        code: "SIN_ACCESO_CLINICA",
      };
    }

    // Upsert usuario + membresía ANTES del sign-up Better-Auth. Inserta la
    // fila `users` con `externalId="pending-<email>"`; el trigger
    // `auth.ts:onCreate` que dispara el sign-up posterior detectará ese
    // pending y reescribirá `externalId` al id BA real. Si invertimos el
    // orden, el trigger crearía la fila con externalId real y este upsert
    // la vería como "usuario activo preexistente" lanzando
    // REQUIRES_CONFIRMATION para CUALQUIER email nuevo.
    //
    // La mutation puede lanzar ConvexError con códigos estructurados que
    // aquí mapeamos a respuestas user-friendly:
    //   - DUPLICADO_EN_CLINICA  → el paciente ya existe en esta clínica.
    //   - STAFF_EN_CLINICA      → el email pertenece a un profesional.
    //   - REQUIRES_CONFIRMATION → existe activo en otra clínica, requiere
    //                             confirmar reuse.
    //   - LIMITE_PACIENTES_ALCANZADO → cap de pacientes de la variante base.
    let userId: string;
    let created: boolean;
    let cuentaExistente: boolean;
    try {
      const result = await ctx.runMutation(
        internal.users.mutations.upsertPatientWithMembership,
        {
          email,
          firstName,
          lastName,
          telefono: args.telefono,
          clinicId: args.clinicId,
          confirmReuseExisting: args.confirmReuseExisting === true,
        },
      );
      userId = result.userId as unknown as string;
      created = result.created;
      cuentaExistente = result.cuentaExistente;
    } catch (err) {
      if (err instanceof ConvexError) {
        const data = err.data as { code?: string; message?: string } | undefined;
        const code = data?.code;
        if (
          code === "DUPLICADO_EN_CLINICA" ||
          code === "STAFF_EN_CLINICA" ||
          code === "REQUIRES_CONFIRMATION" ||
          code === "LIMITE_PACIENTES_ALCANZADO"
        ) {
          return {
            success: false,
            error: data?.message ?? "No se pudo vincular el paciente.",
            code,
          };
        }
      }
      throw err;
    }
    void created;

    // Crear cuenta Better-Auth si no existe y se proporciona password. Va
    // DESPUÉS del upsert: el trigger `auth.ts:onCreate` ve la fila `users`
    // en estado `pending-<email>` y hace rebind del externalId al id BA
    // real (ver `auth.ts:99-126`).
    const exists = await ctx.runQuery(internal.auth.queries.emailExists, { email });
    if (!exists && args.password && args.password.length >= 6) {
      const siteUrl = getSiteUrl();
      const name = `${firstName} ${lastName}`.trim();
      try {
        // Origin requerido por el plugin crossDomain de Better-Auth: las
        // llamadas server-to-server desde Node no añaden Origin automáticamente.
        const res = await fetch(`${siteUrl}/api/auth/sign-up/email`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: getAppUrl(),
          },
          body: JSON.stringify({ email, password: args.password, name }),
        });
        if (!res.ok) {
          const body = await res.text();
          console.error("[createPatient] Better-Auth signup failed:", res.status, body);
          // No abortamos — el paciente queda en estado pending y podrá
          // activar con el magic link / código generados a continuación.
        }
      } catch (err) {
        console.error("[createPatient] Better-Auth signup error:", err);
      }
    }

    // Resolver el fisio creador (autenticado) — reutilizamos la identity ya
    // validada arriba. Necesario para autoasignación y atribución del access
    // token.
    const requester = await ctx.runQuery(
      internal.users.internal.getRequesterByExternalId,
      { externalId: identity.subject },
    );

    // Auto-asignar al fisio creador como responsable del paciente en la
    // clínica primaria. La asignación es idempotente; si falla por cualquier
    // razón (red, permisos), no abortamos la creación: el fisio puede
    // arreglarlo desde /mis-pacientes/asignacion.
    if (requester) {
      try {
        await ctx.runMutation(api.assignments.mutations.assign, {
          pacienteId: userId as Id<"users">,
          fisioId: requester._id as Id<"users">,
          clinicId: args.clinicId,
        });
      } catch (err) {
        console.warn("[createPatient] auto-assign failed:", err);
      }
    }

    if (!requester) throw new Error("Usuario fisio no encontrado");

    // A partir de aquí el alta YA está escrita (usuario + membresía). Ningún
    // paso posterior debe lanzar: el fisio vería un error sobre un alta que
    // sí se hizo, y al reintentar recibiría "ya está registrado".

    // Magic link de 30 días: el paciente entra sin contraseña.
    let accessToken: { id: string; url: string } | undefined;
    try {
      const tokenResult = await ctx.runMutation(
        internal.accessTokens.mutations.getOrCreateForUser,
        {
          pacienteId: userId as Id<"users">,
          creadoPor: requester._id as Id<"users">,
        },
      );
      // `null` si el usuario es staff en alguna clínica (D6): sin enlace.
      if (tokenResult) accessToken = { id: "", url: tokenResult.url };
    } catch (err) {
      console.warn("[createPatient] generación de magic link falló:", err);
    }

    // Paciente que ya usaba Kengo en otra clínica: ya tiene credenciales. Ni
    // código de registro (el registro le diría "este email ya está
    // registrado") ni invitación: solo un aviso de la clínica nueva.
    if (cuentaExistente) {
      let emailEnviado = false;
      try {
        const clinica = await ctx.runQuery(
          internal.clinics.internal.getById,
          { clinicId: args.clinicId },
        );
        const nombreFisio = `${requester.firstName ?? ""} ${requester.lastName ?? ""}`.trim();
        // Su nombre real: el upsert no pisa los datos de una cuenta activa,
        // así que el del formulario puede no coincidir.
        const paciente = await ctx.runQuery(
          internal.users.internal.resolveUser,
          { idOrUuid: userId },
        );
        emailEnviado = await ctx.runAction(
          internal.email.actions.sendPatientAddedToClinicEmail,
          {
            to: email,
            nombre: paciente?.firstName || firstName,
            // Sin enlace si es staff (D6): el email lleva al login.
            accessUrl: accessToken?.url,
            nombreFisio: nombreFisio || undefined,
            nombreClinica: clinica?.nombre || undefined,
          },
        );
      } catch (err) {
        console.warn("[createPatient] aviso de vinculación falló:", err);
      }
      return {
        success: true,
        userId: userId as string,
        accessToken,
        codigoAcceso: undefined,
        emailEnviado,
        cuentaExistente: true,
      };
    }

    // Código de acceso nominal vinculado al email del paciente — alternativa
    // al magic link si el paciente prefiere registrarse manualmente o pierde
    // el enlace. Los defaults (1 uso, 30 días) los aplica el handler de
    // `accessCodes.mutations.create`.
    let codigoAcceso: string | undefined;
    try {
      const codigoResult = await ctx.runMutation(
        api.accessCodes.mutations.create,
        {
          clinicId: args.clinicId,
          tipo: "paciente",
          email,
        },
      );
      codigoAcceso = codigoResult.codigo;
    } catch (err) {
      console.warn("[createPatient] generación de código falló:", err);
    }

    // Enviar email al paciente con magic link + código. Fire-and-forget:
    // si el envío falla, no abortamos la creación.
    let emailEnviado = false;
    if (codigoAcceso && accessToken) {
      try {
        const clinica = await ctx.runQuery(
          internal.clinics.internal.getById,
          { clinicId: args.clinicId },
        );
        const nombreFisio = `${requester.firstName ?? ""} ${requester.lastName ?? ""}`.trim();
        emailEnviado = await ctx.runAction(
          internal.email.actions.sendPatientInvitationEmail,
          {
            to: email,
            nombre: firstName,
            accessUrl: accessToken.url,
            codigo: codigoAcceso,
            nombreFisio: nombreFisio || undefined,
            nombreClinica: clinica?.nombre || undefined,
          },
        );
      } catch (err) {
        console.warn("[createPatient] envío de email falló:", err);
      }
    }

    return {
      success: true,
      userId: userId as string,
      accessToken,
      codigoAcceso,
      emailEnviado,
      cuentaExistente: false,
    };
  },
});
