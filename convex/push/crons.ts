import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { Id } from "../_generated/dataModel";

const REMINDER_TITLE = "Tu plan de hoy te espera";
const REMINDER_BODY =
  "Aún no has hecho tus ejercicios de hoy. Cuando quieras, abrimos sesión.";

/**
 * Recordatorio diario para pacientes con plan activo cuyo rollup del día NO
 * está completado/descanso. Programado por `crons.daily` a las 17:00 UTC.
 *
 * El "hoy" de cada paciente se resuelve en `getReminderCandidates` con SU
 * zona horaria (a las 17:00 UTC la fecha civil coincide en Europa/África/
 * América, pero el criterio es por-paciente igualmente). La HORA de envío
 * sigue siendo fija (18:00 Madrid / 17:00 Canarias); mejora futura: cron
 * horario que seleccione pacientes cuya hora local esté en [18:00, 19:00).
 *
 * Encola un `sendPushToUser` por paciente, escalonado 50 ms entre cada uno
 * para no saturar el scheduler de Convex y respetar el límite de 10 min por
 * action. Cada `sendPushToUser` es responsable de iterar todos los
 * dispositivos del paciente.
 */
export const sendDailyPatientReminders = internalAction({
  args: {
    // Override para tests; por defecto `REMINDER_BATCH` de la query.
    numItems: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<number> => {
    // Los candidatos se piden por páginas de planes activos (cada página es
    // una query acotada). Un paciente con planes en dos páginas sale dos
    // veces: el `Set` garantiza un único push por paciente.
    const enviados = new Set<Id<"users">>();
    let cursor: string | undefined;
    let paginas = 0;
    do {
      const res: { candidatos: Id<"users">[]; cursor?: string } =
        await ctx.runQuery(internal.push.queries.getReminderCandidates, {
          ...(cursor ? { cursor } : {}),
          ...(args.numItems ? { numItems: args.numItems } : {}),
        });
      for (const userId of res.candidatos) {
        if (enviados.has(userId)) continue;
        await ctx.scheduler.runAfter(
          enviados.size * 50,
          internal.push.actions.sendPushToUser,
          {
            userId,
            title: REMINDER_TITLE,
            body: REMINDER_BODY,
            data: { type: "daily_reminder" },
            notificationKey: "dailyReminder",
          },
        );
        enviados.add(userId);
      }
      cursor = res.cursor;
      paginas += 1;
    } while (cursor);

    console.log(
      `[Push] Recordatorios diarios para ${enviados.size} pacientes (${paginas} páginas)`,
    );
    return enviados.size;
  },
});
