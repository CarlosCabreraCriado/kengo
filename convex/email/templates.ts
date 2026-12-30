/**
 * Templates HTML para emails de Kengo.
 * Funciones puras que devuelven strings HTML.
 */

const BRAND_COLOR = "#e75c3e";
const BRAND_COLOR_DARK = "#d4503a";

function baseLayout(content: string, footerText: string): string {
  return `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f5f5f5;">
  <table role="presentation" style="width: 100%; border-collapse: collapse;">
    <tr>
      <td align="center" style="padding: 40px 20px;">
        <table role="presentation" style="width: 100%; max-width: 600px; border-collapse: collapse; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, ${BRAND_COLOR} 0%, ${BRAND_COLOR_DARK} 100%); padding: 40px 30px; text-align: center;">
              <h1 style="margin: 0; color: #ffffff; font-size: 32px; font-weight: 700; letter-spacing: -0.5px;">Kengo</h1>
              <p style="margin: 10px 0 0 0; color: rgba(255, 255, 255, 0.9); font-size: 14px;">Tu plataforma de fisioterapia</p>
            </td>
          </tr>
          <!-- Content -->
          <tr>
            <td style="padding: 40px 30px;">
              ${content}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="background-color: #f9f9f9; padding: 24px 30px; border-top: 1px solid #eaeaea;">
              <p style="margin: 0; color: #888888; font-size: 12px; text-align: center; line-height: 1.5;">
                ${footerText}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();
}

function ctaButton(href: string, text: string): string {
  return `
<table role="presentation" style="width: 100%; border-collapse: collapse;">
  <tr>
    <td align="center">
      <a href="${href}"
         style="display: inline-block; background-color: ${BRAND_COLOR}; color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-size: 16px; font-weight: 600;">
        ${text}
      </a>
    </td>
  </tr>
</table>`;
}

function codeBlock(codigo: string, label: string): string {
  return `
<div style="background-color: #f8f8f8; border: 2px dashed ${BRAND_COLOR}; border-radius: 12px; padding: 24px; text-align: center; margin: 24px 0;">
  <p style="margin: 0 0 8px 0; color: #666666; font-size: 14px;">${label}</p>
  <p style="margin: 0; font-family: ui-monospace, monospace; font-size: 40px; font-weight: 700; letter-spacing: 0.2em; color: #1a1a1a;">${codigo}</p>
</div>`;
}

// ─── TEMPLATES ───

export function welcomeEmailTemplate(nombre: string, appUrl: string): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ¡Hola ${nombre}!
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Bienvenido a <strong style="color: ${BRAND_COLOR};">Kengo</strong>. Tu cuenta ha sido creada exitosamente.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Entra en la plataforma para crear tu clínica, vincularte con un código de invitación o seguir el plan que tu fisioterapeuta te asigne.
</p>
${ctaButton(`${appUrl}/login`, "Entrar a Kengo")}`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Si no creaste esta cuenta, puedes ignorar este mensaje.",
  );
}

export function passwordResetEmailTemplate(
  codigo: string,
  nombre?: string,
): string {
  const greeting = nombre ? `¡Hola ${nombre}!` : "¡Hola!";

  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ${greeting}
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hemos recibido una solicitud para restablecer tu contraseña en <strong style="color: ${BRAND_COLOR};">Kengo</strong>.
</p>
${codeBlock(codigo, "Tu código de verificación:")}
<p style="margin: 0 0 12px 0; color: #4a4a4a; font-size: 14px; line-height: 1.6;">
  Introduce este código en la aplicación para crear una nueva contraseña.
</p>
<p style="margin: 0 0 24px 0; color: ${BRAND_COLOR}; font-size: 14px; font-weight: 500; line-height: 1.6;">
  Este código expira en 15 minutos.
</p>
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5;">
  Si no solicitaste restablecer tu contraseña, puedes ignorar este email. Tu cuenta está segura.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Por seguridad, nunca compartas este código con nadie.",
  );
}

export function emailVerificationTemplate(
  codigo: string,
  nombre?: string,
): string {
  const greeting = nombre ? `¡Hola ${nombre}!` : "¡Hola!";

  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ${greeting}
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Utiliza el siguiente código para verificar tu dirección de email en <strong style="color: ${BRAND_COLOR};">Kengo</strong>.
</p>
${codeBlock(codigo, "Tu código de verificación:")}
<p style="margin: 0 0 12px 0; color: #4a4a4a; font-size: 14px; line-height: 1.6;">
  Introduce este código en la aplicación para completar la verificación de tu email.
</p>
<p style="margin: 0 0 24px 0; color: ${BRAND_COLOR}; font-size: 14px; font-weight: 500; line-height: 1.6;">
  Este código expira en 15 minutos.
</p>
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5;">
  Si no solicitaste verificar tu email, puedes ignorar este mensaje.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Por seguridad, nunca compartas este código con nadie.",
  );
}

export function planPdfEmailTemplate(
  nombrePaciente: string,
  nombreFisio: string,
  tituloPlan: string,
  nombreClinica: string,
  appUrl: string,
): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ¡Hola ${nombrePaciente}!
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Tu fisioterapeuta <strong style="color: ${BRAND_COLOR};">${nombreFisio}</strong> de <strong>${nombreClinica}</strong> te ha enviado tu plan de tratamiento.
</p>
<div style="background-color: #f8f8f8; border-left: 4px solid ${BRAND_COLOR}; border-radius: 8px; padding: 16px 20px; margin: 24px 0;">
  <p style="margin: 0 0 4px 0; color: #666666; font-size: 13px;">Plan de tratamiento:</p>
  <p style="margin: 0; font-size: 18px; font-weight: 600; color: #1a1a1a;">${tituloPlan}</p>
</div>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Encontraras el PDF adjunto en este correo con todos los detalles de tus ejercicios.
</p>
${ctaButton(`${appUrl}/login`, "Acceder a Kengo")}`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Si no esperabas este mensaje, puedes ignorarlo.",
  );
}

export function contactFormTemplate(
  nombre: string,
  email: string,
  asunto: string,
  mensaje: string,
): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ${asunto}
</h2>
<div style="background-color: #f8f8f8; border-left: 4px solid ${BRAND_COLOR}; border-radius: 8px; padding: 16px 20px; margin: 0 0 24px 0;">
  <p style="margin: 0 0 4px 0; color: #666666; font-size: 13px;">De:</p>
  <p style="margin: 0; font-size: 16px; font-weight: 600; color: #1a1a1a;">${nombre}</p>
  <p style="margin: 4px 0 0 0; font-size: 14px; color: #4a4a4a;">
    <a href="mailto:${email}" style="color: ${BRAND_COLOR}; text-decoration: none;">${email}</a>
  </p>
</div>
<div style="background-color: #fafafa; border-radius: 8px; padding: 20px; margin: 0 0 24px 0;">
  <p style="margin: 0; color: #4a4a4a; font-size: 15px; line-height: 1.7; white-space: pre-wrap;">${mensaje}</p>
</div>
${ctaButton(`mailto:${email}?subject=Re: ${asunto}`, "Responder")}`;

  return baseLayout(
    content,
    "Este mensaje fue enviado desde el formulario de contacto de kengoapp.com.",
  );
}

/** Escapa texto de usuario antes de interpolarlo en HTML. */
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface LeadEmailData {
  nombre: string;
  clinica: string;
  numFisios: string;
  ciudad: string;
  telefono: string;
  email: string;
  preferenciaContacto: "telefono" | "whatsapp" | "email";
}

const PREFERENCIA_LABEL: Record<LeadEmailData["preferenciaContacto"], string> =
  {
    telefono: "Llamada de teléfono",
    whatsapp: "WhatsApp",
    email: "Email",
  };

/**
 * Aviso interno de un lead del formulario «Te llamamos» de la landing.
 * El CTA lleva al canal que la clínica ha elegido.
 */
export function leadNotificationTemplate(lead: LeadEmailData): string {
  const e = {
    nombre: escapeHtml(lead.nombre),
    clinica: escapeHtml(lead.clinica),
    numFisios: escapeHtml(lead.numFisios),
    ciudad: escapeHtml(lead.ciudad),
    telefono: escapeHtml(lead.telefono),
    email: escapeHtml(lead.email),
  };
  const digitos = lead.telefono.replace(/\D/g, "");
  // wa.me exige prefijo internacional; si viene un móvil nacional, se asume +34.
  const waNumero = digitos.length === 9 ? `34${digitos}` : digitos;

  const cta =
    lead.preferenciaContacto === "whatsapp"
      ? ctaButton(`https://wa.me/${waNumero}`, "Escribir por WhatsApp")
      : lead.preferenciaContacto === "email"
        ? ctaButton(
            `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent("Kengo · tu demo")}`,
            "Responder por email",
          )
        : ctaButton(`tel:${encodeURIComponent(lead.telefono)}`, "Llamar");

  const fila = (etiqueta: string, valor: string) => `
  <tr>
    <td style="padding: 8px 0; color: #666666; font-size: 14px; width: 40%;">${etiqueta}</td>
    <td style="padding: 8px 0; color: #1a1a1a; font-size: 15px; font-weight: 600;">${valor}</td>
  </tr>`;

  const content = `
<h2 style="margin: 0 0 8px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Nuevo lead: ${e.clinica}
</h2>
<p style="margin: 0 0 24px 0; color: #4a4a4a; font-size: 15px; line-height: 1.6;">
  Hemos prometido respuesta en <strong>menos de 24 h</strong>.
</p>
<table role="presentation" style="width: 100%; border-collapse: collapse; background-color: #f8f8f8; border-left: 4px solid ${BRAND_COLOR}; border-radius: 8px; padding: 16px 20px; margin: 0 0 24px 0;">
  ${fila("Nombre", e.nombre)}
  ${fila("Clínica", e.clinica)}
  ${fila("Nº de fisios", e.numFisios)}
  ${fila("Ciudad", e.ciudad)}
  ${fila("Teléfono", e.telefono)}
  ${fila("Email", e.email)}
  ${fila("Prefiere", PREFERENCIA_LABEL[lead.preferenciaContacto])}
</table>
${cta}`;

  return baseLayout(
    content,
    "Lead recibido desde el formulario «Te llamamos» de www.kengoapp.com. Queda guardado en la tabla leads de Convex.",
  );
}

export function trialEndingTemplate(
  nombreAdmin: string,
  clinicaNombre: string,
  diasRestantes: number,
  portalUrl: string,
  opciones: { tieneMetodoPago: boolean; trialEnd?: number } = {
    tieneMetodoPago: false,
  },
): string {
  const diasTexto =
    diasRestantes <= 0
      ? "hoy"
      : diasRestantes === 1
        ? "mañana"
        : `en ${diasRestantes} días`;

  if (opciones.tieneMetodoPago) {
    // Ya hay tarjeta: la prueba termina cobrando sola. Recordatorio del
    // primer cargo, sin pedir ninguna acción.
    const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Tu periodo de prueba termina ${diasTexto}
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${nombreAdmin}, el periodo de prueba de <strong style="color: ${BRAND_COLOR};">${clinicaNombre}</strong> termina el ${fechaLarga(opciones.trialEnd)}.
</p>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Ya tienes una tarjeta guardada, así que no tienes que hacer nada: ese día se realizará el primer cargo de forma automática, con el impuesto que corresponda a la dirección fiscal de la clínica (IGIC si está en Canarias; inversión del sujeto pasivo en el resto). Después, un cargo cada mes y la factura en este mismo correo.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Si prefieres no continuar, puedes cancelar antes de esa fecha desde la pantalla de suscripción sin ningún coste.
</p>
${ctaButton(portalUrl, "Ver suscripción")}`;

    return baseLayout(
      content,
      "Este email fue enviado por Kengo.<br>Eres administrador de la clínica.",
    );
  }

  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Tu trial termina ${diasTexto}
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${nombreAdmin}, el periodo de prueba de <strong style="color: ${BRAND_COLOR};">${clinicaNombre}</strong> está a punto de finalizar.
</p>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Para que tu equipo pueda seguir trabajando sin interrupciones, añade un método de pago antes de que termine.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Al añadirlo te pediremos la dirección fiscal y el NIF/CIF de la clínica: con ellos emitimos la factura con el régimen correcto (IGIC si la clínica está en Canarias; inversión del sujeto pasivo en el resto).
</p>
${ctaButton(portalUrl, "Activar suscripción")}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Si no añades método de pago, la suscripción quedará suspendida hasta que se regularice.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Eres administrador de la clínica.",
  );
}

export function welcomeAfterCheckoutTemplate(
  nombreAdmin: string,
  clinicaNombre: string,
  portalUrl: string,
  /** Fin del trial en ms si la tarjeta se guardó durante la prueba. */
  trialEnd?: number,
): string {
  const estadoTexto = trialEnd
    ? `hemos guardado el método de pago de <strong style="color: ${BRAND_COLOR};">${clinicaNombre}</strong>. Tu periodo de prueba sigue hasta el ${fechaLarga(trialEnd)}: ese día se realizará el primer cargo, con el impuesto que corresponda a tu dirección fiscal, y después uno cada mes. Recibirás cada factura en este mismo correo.`
    : `la suscripción de <strong style="color: ${BRAND_COLOR};">${clinicaNombre}</strong> ya está activa. Recibirás cada mes la factura en este mismo correo.`;

  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Bienvenido a Kengo
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${nombreAdmin}, ${estadoTexto}
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Desde el portal de cliente puedes cambiar el método de pago, descargar facturas y cancelar la suscripción cuando lo necesites.
</p>
${ctaButton(portalUrl, "Gestionar suscripción")}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Eres el propietario de la clínica en Kengo: solo tú puedes modificar la suscripción.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Eres el propietario de la clínica.",
  );
}

export function subscriptionCanceledTemplate(
  nombreAdmin: string,
  clinicaNombre: string,
  reactivateUrl: string,
): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Tu suscripción se ha cancelado
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${nombreAdmin}, hemos confirmado la cancelación de la suscripción de <strong style="color: ${BRAND_COLOR};">${clinicaNombre}</strong>.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Los datos de la clínica se conservan: tus pacientes siguen accediendo a sus rutinas y tú puedes reactivar la suscripción cuando quieras, sin perder nada.
</p>
${ctaButton(reactivateUrl, "Reactivar suscripción")}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Si esto fue un error o tienes dudas, contesta a este correo y te ayudamos.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Eres el propietario de la clínica.",
  );
}

export function paymentFailedTemplate(
  nombreAdmin: string,
  clinicaNombre: string,
  portalUrl: string,
): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Hubo un problema con el pago
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${nombreAdmin}, no hemos podido cobrar la última factura de <strong style="color: ${BRAND_COLOR};">${clinicaNombre}</strong>.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Te avisamos pronto para que puedas resolverlo sin que tu equipo pierda acceso. Tienes unos días de margen para actualizar el método de pago antes de que la suscripción quede suspendida.
</p>
${ctaButton(portalUrl, "Actualizar método de pago")}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Si ya has actualizado el pago, puedes ignorar este mensaje.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Eres administrador de la clínica.",
  );
}

export function migrationAnnouncementTemplate(
  nombreAdmin: string,
  clinicaNombre: string,
  diasGracia: number,
  portalUrl: string,
): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Hemos lanzado planes de suscripción en Kengo
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${nombreAdmin}, te escribimos como administrador/a de <strong style="color: ${BRAND_COLOR};">${clinicaNombre}</strong> para anunciarte un cambio importante.
</p>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  A partir de ahora, Kengo funciona con un modelo de suscripción mensual escalado por número de fisioterapeutas:
</p>
<table role="presentation" style="width: 100%; border-collapse: collapse; margin: 0 0 24px 0; background-color: #f8f8f8; border-radius: 12px; overflow: hidden;">
  <tr>
    <td style="padding: 16px 20px; border-bottom: 1px solid #eaeaea; color: #4a4a4a; font-size: 15px;">
      <strong>Lonely — 1 fisio</strong>
    </td>
    <td style="padding: 16px 20px; border-bottom: 1px solid #eaeaea; text-align: right; color: #1a1a1a; font-size: 15px; font-weight: 600;">
      89 € / mes
    </td>
  </tr>
  <tr>
    <td style="padding: 16px 20px; border-bottom: 1px solid #eaeaea; color: #4a4a4a; font-size: 15px;">
      <strong>Smart — 2 a 4 fisios</strong>
    </td>
    <td style="padding: 16px 20px; border-bottom: 1px solid #eaeaea; text-align: right; color: #1a1a1a; font-size: 15px; font-weight: 600;">
      249 € / mes
    </td>
  </tr>
  <tr>
    <td style="padding: 16px 20px; color: #4a4a4a; font-size: 15px;">
      <strong>Medium — 5 a 9 fisios</strong>
    </td>
    <td style="padding: 16px 20px; text-align: right; color: #1a1a1a; font-size: 15px; font-weight: 600;">
      449 € / mes
    </td>
  </tr>
</table>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Para que tengas tiempo suficiente, hemos activado un periodo de prueba de <strong style="color: ${BRAND_COLOR};">${diasGracia} días sin tarjeta</strong> en tu clínica. Cuando quieras, entra en el panel de suscripción y añade un método de pago.
</p>
${ctaButton(portalUrl, "Ver plan y activar suscripción")}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Si no añades método de pago al final del periodo de prueba, la cuenta quedará suspendida hasta que se regularice. Tus pacientes seguirán pudiendo acceder con normalidad.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Eres administrador de la clínica.",
  );
}

export function enterpriseInvitationTemplate(
  nombreAdmin: string,
  clinicaNombre: string,
  fisiosActuales: number,
  contactUrl: string,
): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Plan a medida para ${clinicaNombre}
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${nombreAdmin}, te escribimos como administrador/a de <strong style="color: ${BRAND_COLOR};">${clinicaNombre}</strong>.
</p>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hemos lanzado planes de suscripción mensual en Kengo. Tu clínica cuenta actualmente con <strong>${fisiosActuales} fisioterapeutas</strong>, lo que excede el plan estándar de hasta 9 fisios. Por eso queremos prepararte un plan a medida que se ajuste a tu equipo.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Mientras cerramos los detalles, tu clínica seguirá funcionando con normalidad. Cuéntanos cómo prefieres organizarlo y nuestro equipo te enviará una propuesta.
</p>
${ctaButton(contactUrl, "Hablar con ventas")}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Si tienes dudas, responde a este correo y te ayudamos.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Eres administrador de la clínica.",
  );
}

export function accessLinkEmailTemplate(
  nombre: string,
  accessUrl: string,
): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ¡Hola ${nombre}!
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Tu fisioterapeuta te ha enviado un enlace para acceder a tus ejercicios y planes de tratamiento en <strong style="color: ${BRAND_COLOR};">Kengo</strong>.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Pulsa el botón de abajo para acceder directamente a tu cuenta. No necesitas recordar ninguna contraseña.
</p>
${ctaButton(accessUrl, "Acceder a mis ejercicios")}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Este enlace es personal y te permitirá acceder a tu cuenta de forma segura.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Si no esperabas este enlace, puedes ignorar este mensaje.",
  );
}

export function therapistInvitationTemplate(
  nombreColega: string | null,
  nombreClinica: string,
  invitacionUrl: string,
  codigo: string,
): string {
  const remitente = nombreColega
    ? `<strong>${nombreColega}</strong> de <strong>${nombreClinica}</strong>`
    : `<strong>${nombreClinica}</strong>`;

  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ¡Hola!
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  ${remitente} te ha invitado a unirte como fisioterapeuta en <strong style="color: ${BRAND_COLOR};">Kengo</strong>.
</p>
<p style="margin: 0 0 24px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Pulsa el botón para aceptar la invitación. Si ya tienes cuenta entrarás directamente; si no, te ayudaremos a crearla.
</p>
${ctaButton(invitacionUrl, "Aceptar invitación")}
<p style="margin: 30px 0 12px 0; color: #4a4a4a; font-size: 14px; line-height: 1.6; text-align: center;">
  ¿El botón no funciona? Usa este código manualmente desde la app:
</p>
${codeBlock(codigo, "Tu código de invitación:")}
<p style="margin: 0 0 12px 0; color: ${BRAND_COLOR}; font-size: 14px; font-weight: 500; line-height: 1.6; text-align: center;">
  El enlace y el código expiran en 30 días.
</p>
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Solo este email puede usar el código. Si no esperabas esta invitación, puedes ignorar el mensaje.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Si no esperabas esta invitación, puedes ignorarla.",
  );
}

export function patientInvitationTemplate(
  nombre: string,
  accessUrl: string,
  codigo: string,
  nombreFisio: string | null,
  nombreClinica: string | null,
): string {
  const remitente = nombreFisio
    ? nombreClinica
      ? `<strong>${nombreFisio}</strong> de <strong>${nombreClinica}</strong>`
      : `<strong>${nombreFisio}</strong>`
    : nombreClinica
      ? `tu fisioterapeuta de <strong>${nombreClinica}</strong>`
      : "tu fisioterapeuta";

  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ¡Hola ${nombre}!
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  ${remitente} te ha invitado a <strong style="color: ${BRAND_COLOR};">Kengo</strong> para que sigas tus ejercicios y planes de tratamiento.
</p>
<p style="margin: 0 0 24px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  La forma más rápida es pulsar el botón. Entrarás directamente sin contraseña:
</p>
${ctaButton(accessUrl, "Acceder a mis ejercicios")}
<p style="margin: 30px 0 12px 0; color: #4a4a4a; font-size: 15px; line-height: 1.6; text-align: center;">
  ¿Prefieres registrarte tú mismo? Usa este código en la pantalla de registro:
</p>
${codeBlock(codigo, "Tu código de acceso:")}
<p style="margin: 0 0 12px 0; color: ${BRAND_COLOR}; font-size: 14px; font-weight: 500; line-height: 1.6; text-align: center;">
  El enlace y el código expiran en 30 días.
</p>
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Solo este email puede usar el código. Si no esperabas esta invitación, puedes ignorar el mensaje.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Si no esperabas esta invitación, puedes ignorarla.",
  );
}

/**
 * Aviso a un paciente que YA usaba Kengo en otra clínica y al que una clínica
 * nueva acaba de vincular. A diferencia de `patientInvitationTemplate`, no le
 * invita a registrarse (ya tiene cuenta y el registro le respondería "este
 * email ya está registrado") ni incluye código de acceso.
 */
export function patientAddedToClinicTemplate(
  nombre: string,
  /**
   * Enlace mágico. Ausente cuando el paciente es también profesional en
   * alguna clínica (D6, plan `seguridad`): el botón lleva al login.
   */
  accessUrl: string | null,
  nombreFisio: string | null,
  nombreClinica: string | null,
): string {
  const clinica = nombreClinica
    ? `<strong>${nombreClinica}</strong>`
    : "una nueva clínica";
  const remitente = nombreFisio
    ? `<strong>${nombreFisio}</strong> te ha añadido como paciente de ${clinica}`
    : `Te han añadido como paciente de ${clinica}`;

  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  ¡Hola ${nombre}!
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  ${remitente} en <strong style="color: ${BRAND_COLOR};">Kengo</strong>.
</p>
<p style="margin: 0 0 24px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  No necesitas registrarte de nuevo: entra con tu cuenta de siempre y elige la clínica desde el selector de clínicas.${accessUrl ? " También puedes pulsar el botón para entrar directamente:" : ""}
</p>
${
  accessUrl
    ? `${ctaButton(accessUrl, "Acceder a mis ejercicios")}
<p style="margin: 0 0 12px 0; color: ${BRAND_COLOR}; font-size: 14px; font-weight: 500; line-height: 1.6; text-align: center;">
  El enlace expira en 30 días o tras 10 usos.
</p>`
    : ctaButton(
        `${process.env["APP_URL"] || "https://kengoapp.com"}/login`,
        "Entrar en Kengo",
      )
}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Cada clínica solo ve los planes y el seguimiento que gestiona ella. Si no esperabas este mensaje, puedes ignorarlo.
</p>`;

  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Si no esperabas este mensaje, puedes ignorarlo.",
  );
}

function fechaLarga(ms: number | undefined): string {
  if (!ms) return "la próxima renovación";
  return new Date(ms).toLocaleDateString("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Madrid",
  });
}

function etiquetaTarjeta(t: { marca?: string; ultimos4?: string }): string {
  const marca = t.marca
    ? t.marca.charAt(0).toUpperCase() + t.marca.slice(1)
    : "Tarjeta";
  return t.ultimos4 ? `${marca} terminada en ${t.ultimos4}` : marca;
}

/**
 * Al owner actual: la tarjeta que cobraba la suscripción la ha retirado su
 * titular (un antiguo propietario). Hay que añadir otra antes del próximo
 * cobro para no entrar en impago.
 */
export function paymentMethodRemovedTemplate(args: {
  nombreOwner: string;
  clinicaNombre: string;
  retiradaPorNombre: string;
  tarjeta: { marca?: string; ultimos4?: string };
  proximoCobro?: number;
  portalUrl: string;
}): string {
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Hace falta un método de pago nuevo
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${args.nombreOwner}, ${args.retiradaPorNombre} ha retirado la ${etiquetaTarjeta(args.tarjeta).toLowerCase()} con la que se pagaba la suscripción de <strong style="color: ${BRAND_COLOR};">${args.clinicaNombre}</strong>.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  La clínica sigue funcionando con normalidad, pero el próximo cobro está previsto para el <strong>${fechaLarga(args.proximoCobro)}</strong>. Añade un método de pago antes de esa fecha para evitar la suspensión.
</p>
${ctaButton(args.portalUrl, "Añadir método de pago")}
<p style="margin: 24px 0 0 0; color: #888888; font-size: 13px; line-height: 1.5; text-align: center;">
  Recibes este aviso porque eres el propietario de la clínica en Kengo.
</p>`;
  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Eres propietario de la clínica.",
  );
}

/**
 * Al nuevo owner tras una transferencia: qué implica y qué pasa con el pago.
 */
export function ownershipTransferredNewOwnerTemplate(args: {
  nombreNuevo: string;
  nombreAnterior: string;
  clinicaNombre: string;
  tarjetaRetirada: boolean;
  hayTarjetaActiva: boolean;
  proximoCobro?: number;
  portalUrl: string;
}): string {
  let pago: string;
  if (args.tarjetaRetirada || !args.hayTarjetaActiva) {
    pago = `La suscripción no tiene ahora ningún método de pago. El próximo cobro está previsto para el <strong>${fechaLarga(args.proximoCobro)}</strong>: añade tu tarjeta antes de esa fecha para evitar la suspensión.`;
  } else {
    pago = `La suscripción se sigue cobrando en la tarjeta que aportó ${args.nombreAnterior}. Puede retirarla cuando quiera desde su cuenta; si eso ocurre te avisaremos para que añadas la tuya.`;
  }
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Ahora eres el propietario de ${args.clinicaNombre}
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${args.nombreNuevo}, ${args.nombreAnterior} te ha transferido la propiedad de <strong style="color: ${BRAND_COLOR};">${args.clinicaNombre}</strong>. Desde ahora eres el responsable de la suscripción: recibirás las facturas y los avisos de pago, y solo tú puedes modificarla o cancelarla.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  ${pago}
</p>
${ctaButton(args.portalUrl, "Ver la suscripción")}`;
  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Eres propietario de la clínica.",
  );
}

/**
 * Al owner saliente: confirmación y qué ha pasado con su tarjeta.
 */
export function ownershipTransferredPreviousOwnerTemplate(args: {
  nombreAnterior: string;
  nombreNuevo: string;
  clinicaNombre: string;
  tarjetaRetirada: boolean;
  teniaTarjeta: boolean;
  cuentaUrl: string;
}): string {
  let tarjeta: string;
  if (!args.teniaTarjeta) {
    tarjeta =
      "No tenías ninguna tarjeta asociada a esta clínica, así que no hay nada más que hacer.";
  } else if (args.tarjetaRetirada) {
    tarjeta =
      "Tu tarjeta se ha retirado de la suscripción: no se te cobrará nada más por esta clínica.";
  } else {
    tarjeta =
      "Tu tarjeta sigue siendo el método de pago de la suscripción. Puedes retirarla cuando quieras desde <strong>Mi cuenta → Tarjetas aportadas a clínicas</strong>; avisaremos al nuevo propietario para que añada la suya.";
  }
  const content = `
<h2 style="margin: 0 0 20px 0; color: #1a1a1a; font-size: 24px; font-weight: 600;">
  Has transferido la propiedad de ${args.clinicaNombre}
</h2>
<p style="margin: 0 0 20px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  Hola ${args.nombreAnterior}, ${args.nombreNuevo} es desde ahora el propietario de <strong style="color: ${BRAND_COLOR};">${args.clinicaNombre}</strong> y el responsable de su suscripción. Tú conservas tu puesto de administrador.
</p>
<p style="margin: 0 0 30px 0; color: #4a4a4a; font-size: 16px; line-height: 1.6;">
  ${tarjeta}
</p>
${ctaButton(args.cuentaUrl, "Ir a mi cuenta")}`;
  return baseLayout(
    content,
    "Este email fue enviado por Kengo.<br>Recibes este aviso por seguridad de tu cuenta.",
  );
}
