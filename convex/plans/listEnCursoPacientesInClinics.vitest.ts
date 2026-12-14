/**
 * Regresión S02 (plan `seguridad`): `plans.queries.listEnCursoPacientesInClinics`
 * listaba los pacientes de cualquier clínica que se le pidiera.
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
} from "../test.setup";
import { getDateOffsetInTz } from "../_helpers/datetime";
import { isPlanEnCurso } from "../_helpers/planStatus";
import { tzOf } from "../_helpers/patientTz";

async function escenario() {
  const t = crearT();
  const clinica = await crearClinica(t);
  const otra = await crearClinica(t);
  const fisio = await crearUsuario(t);
  const paciente = await crearUsuario(t);
  const ajeno = await crearUsuario(t);
  await crearMembresia(t, fisio, clinica, "fisio");
  await crearMembresia(t, paciente, clinica, "paciente");
  await crearMembresia(t, ajeno, otra, "fisio");
  return { t, clinica, otra, fisio, paciente, ajeno };
}

describe("plans.queries.listEnCursoPacientesInClinics", () => {
  it("sin sesión → error", async () => {
    const { t, clinica } = await escenario();
    await expect(
      t.query(api.plans.queries.listEnCursoPacientesInClinics, {
        clinicIds: [clinica._id],
      }),
    ).rejects.toThrow("No autenticado");
  });

  it("fisio de otra clínica, paciente, o lista que mezcla una ajena → error", async () => {
    const { t, clinica, otra, fisio, paciente, ajeno } = await escenario();
    const casos = [
      { quien: ajeno, clinicIds: [clinica._id] },
      { quien: paciente, clinicIds: [clinica._id] },
      { quien: fisio, clinicIds: [clinica._id, otra._id] },
    ];
    for (const { quien, clinicIds } of casos) {
      await expect(
        comoUsuario(t, quien).query(
          api.plans.queries.listEnCursoPacientesInClinics,
          { clinicIds },
        ),
      ).rejects.toThrow("No tienes permisos");
    }
  });

  it("fisio de la clínica → ok", async () => {
    const { t, clinica, fisio } = await escenario();
    const ids = await comoUsuario(t, fisio).query(
      api.plans.queries.listEnCursoPacientesInClinics,
      { clinicIds: [clinica._id] },
    );
    expect(ids).toEqual([]);
  });
});

/**
 * S04 (plan `rendimiento`): la query deja de leer la TZ de cada paciente
 * cuando el veredicto no depende de ella. El resultado debe ser idéntico al
 * de la evaluación directa en el «hoy» de cada paciente.
 */
describe("listEnCursoPacientesInClinics conserva el resultado", () => {
  it("coincide con la evaluación por TZ, incluidos pacientes en zonas extremas", async () => {
    const t = crearT();
    const clinica = await crearClinica(t);
    const otra = await crearClinica(t);
    const fisio = await crearUsuario(t);
    await crearMembresia(t, fisio, clinica, "fisio");

    const now = new Date();
    const hoyMin = getDateOffsetInTz("Etc/GMT+12", 0, now);
    const hoyMax = getDateOffsetInTz("Pacific/Kiritimati", 0, now);
    const hoyMadrid = getDateOffsetInTz("Europe/Madrid", 0, now);
    const mas = (ymd: string, d: number) =>
      getDateOffsetInTz("UTC", d, new Date(`${ymd}T12:00:00Z`));

    type Caso = {
      tz: string;
      planes: Array<{
        estado?: "activo" | "borrador";
        fechaInicio?: string;
        fechaFin?: string;
        enOtra?: boolean;
      }>;
    };
    const casos: Caso[] = [
      { tz: "Europe/Madrid", planes: [{}] },
      { tz: "Europe/Madrid", planes: [{ fechaInicio: mas(hoyMax, 1) }] },
      { tz: "Europe/Madrid", planes: [{ fechaFin: mas(hoyMin, -1) }] },
      { tz: "Europe/Madrid", planes: [{ estado: "borrador" }] },
      { tz: "Europe/Madrid", planes: [] },
      { tz: "Pacific/Kiritimati", planes: [{ fechaInicio: hoyMax }] },
      { tz: "Europe/Madrid", planes: [{ fechaInicio: hoyMax }] },
      { tz: "Pacific/Pago_Pago", planes: [{ fechaFin: hoyMin }] },
      { tz: "Europe/Madrid", planes: [{ fechaFin: hoyMin }] },
      {
        tz: "Atlantic/Canary",
        planes: [{ fechaInicio: hoyMadrid, fechaFin: hoyMadrid }],
      },
      { tz: "Europe/Madrid", planes: [{ enOtra: true }] },
    ];

    const pacientes: Doc<"users">[] = [];
    for (const caso of casos) {
      const p = await crearUsuario(t, { timezone: caso.tz });
      await crearMembresia(t, p, clinica, "paciente");
      for (const plan of caso.planes) {
        await t.run(async (ctx) =>
          ctx.db.insert("plans", {
            titulo: "Plan",
            estado: plan.estado ?? "activo",
            fechaInicio: plan.fechaInicio,
            fechaFin: plan.fechaFin,
            pacienteId: p._id,
            fisioId: fisio._id,
            clinicId: plan.enOtra ? otra._id : clinica._id,
            version: 1,
          }),
        );
      }
      pacientes.push(p);
    }

    // Referencia: la evaluación anterior a S04, paciente a paciente.
    const esperado = await t.run(async (ctx) => {
      const ids: Id<"users">[] = [];
      for (const p of pacientes) {
        const hoy = getDateOffsetInTz(tzOf(await ctx.db.get(p._id)), 0, now);
        const planes = await ctx.db
          .query("plans")
          .withIndex("by_pacienteId_estado", (q) =>
            q.eq("pacienteId", p._id).eq("estado", "activo"),
          )
          .collect();
        if (planes.some((pl) => isPlanEnCurso(pl, hoy))) ids.push(p._id);
      }
      return ids;
    });

    const ids = await comoUsuario(t, fisio).query(
      api.plans.queries.listEnCursoPacientesInClinics,
      { clinicIds: [clinica._id] },
    );
    expect([...ids].sort()).toEqual([...esperado].sort());
    // Casos fijos: sin fechas, Kiritimati que empieza hoy, multiclínica.
    expect(ids).toContain(pacientes[0]._id);
    expect(ids).toContain(pacientes[5]._id);
    expect(ids).toContain(pacientes[7]._id);
    expect(ids).toContain(pacientes[10]._id);
    expect(ids).not.toContain(pacientes[1]._id);
    expect(ids).not.toContain(pacientes[2]._id);
    expect(ids).not.toContain(pacientes[3]._id);
    expect(ids).not.toContain(pacientes[4]._id);
  });
});
