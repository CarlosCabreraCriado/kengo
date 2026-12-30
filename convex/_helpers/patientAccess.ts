import { QueryCtx, MutationCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";
import { tieneGestion } from "./permissions";
import {
  assertCanAccessClinic,
  assertCanAccessPaciente,
} from "./authorization";

type AnyCtx = QueryCtx | MutationCtx;

/**
 * `true` si la membresía indica que el usuario actúa como paciente en la
 * clínica: o bien su puesto principal es `paciente`, o bien tiene
 * `tambienEsPaciente` activado (típicamente fisios/admins que pueden ser
 * sus propios pacientes en la clínica donde trabajan).
 */
export function membershipEsPaciente(
  m: Doc<"clinicMemberships"> | null,
): boolean {
  return !!m && (m.puesto === "paciente" || m.tambienEsPaciente === true);
}

/**
 * Resuelve el `pacienteId` a operar (el del argumento si llega, o el del
 * usuario autenticado como fallback) **y valida el acceso**: solo se devuelve
 * el id si el `userId` puede acceder a los datos clínicos de ese paciente
 * según `assertCanAccessPaciente`.
 *
 * Esto sustituye al patrón anterior `resolvePacienteId(...) as Id<"users">`
 * que permitía a cualquier autenticado consultar datos ajenos por IDOR.
 */
export async function resolveAndAssertPacienteId(
  ctx: AnyCtx,
  pacienteId: string | undefined,
  userId: Id<"users">,
): Promise<Id<"users">> {
  const target = (pacienteId ?? userId) as Id<"users">;
  await assertCanAccessPaciente(ctx, userId, target);
  return target;
}

/**
 * `true` si un documento con `clinicId` puede devolverse a quien llama según
 * `clinicIdsPermitidas` (ver `resolveAndAssertPacienteAndClinic`). `null`
 * significa sin filtro. Los documentos sin `clinicId` (legado) no entran
 * cuando hay filtro; quien los quiera admitir lo decide en su query.
 */
export function clinicaPermitida(
  clinicId: Id<"clinics"> | undefined,
  permitidas: Id<"clinics">[] | null,
): boolean {
  if (permitidas === null) return true;
  return clinicId !== undefined && permitidas.includes(clinicId);
}

/**
 * Planes del paciente que puede ver quien llama, para pasarlos como
 * `planesPaciente` a los helpers de esperados. `undefined` si no hay filtro
 * (el helper los carga). Los planes legados sin `clinicId` entran, como en
 * `seleccionarPlanesQueCuentan`.
 */
export async function loadPlanesPermitidos(
  ctx: AnyCtx,
  pacienteId: Id<"users">,
  permitidas: Id<"clinics">[] | null,
): Promise<Doc<"plans">[] | undefined> {
  if (permitidas === null) return undefined;
  const planes = await ctx.db
    .query("plans")
    .withIndex("by_pacienteId", (q) => q.eq("pacienteId", pacienteId))
    .collect();
  return planes.filter(
    (p) => p.clinicId === undefined || permitidas.includes(p.clinicId),
  );
}

/**
 * Resuelve `pacienteId` y `clinicId`, validando ambos accesos, y devuelve las
 * clínicas cuyos datos puede ver quien llama (`clinicIdsPermitidas`):
 *   - Con `clinicId`: exige que el caller pueda acceder a la clínica y que el
 *     paciente sea paciente en ella → `[clinicId]`.
 *   - Sin `clinicId`, el propio paciente → `null` (ve todo lo suyo).
 *   - Sin `clinicId`, un fisio → las clínicas que comparte con el paciente
 *     (`getSharedClinicIdsForPaciente`). Si es una sola, se devuelve también
 *     como `clinicId` para que la query use su camino indexado (S06, plan
 *     `seguridad`: aislamiento estricto aunque el cliente omita la clínica).
 */
export async function resolveAndAssertPacienteAndClinic(
  ctx: AnyCtx,
  pacienteId: string | undefined,
  clinicId: string | undefined,
  userId: Id<"users">,
): Promise<{
  pacienteId: Id<"users">;
  clinicId: Id<"clinics"> | undefined;
  clinicIdsPermitidas: Id<"clinics">[] | null;
}> {
  const targetPaciente = await resolveAndAssertPacienteId(
    ctx,
    pacienteId,
    userId,
  );
  if (!clinicId) {
    if (targetPaciente === userId) {
      return {
        pacienteId: targetPaciente,
        clinicId: undefined,
        clinicIdsPermitidas: null,
      };
    }
    const compartidas = await getSharedClinicIdsForPaciente(
      ctx,
      userId,
      targetPaciente,
    );
    return {
      pacienteId: targetPaciente,
      clinicId: compartidas.length === 1 ? compartidas[0] : undefined,
      clinicIdsPermitidas: compartidas,
    };
  }
  const targetClinic = clinicId as Id<"clinics">;
  await assertCanAccessClinic(ctx, userId, targetClinic);
  const pacienteEnClinica = await ctx.db
    .query("clinicMemberships")
    .withIndex("by_userId_clinicId", (q) =>
      q.eq("userId", targetPaciente).eq("clinicId", targetClinic),
    )
    .unique();
  if (!membershipEsPaciente(pacienteEnClinica)) {
    throw new Error("El paciente no pertenece a esta clínica");
  }
  return {
    pacienteId: targetPaciente,
    clinicId: targetClinic,
    clinicIdsPermitidas: [targetClinic],
  };
}

/**
 * Verifica que el usuario es fisio o admin en la clínica indicada. Lanza
 * error si no tiene acceso. Patrón usado por las queries del dashboard /
 * tabla pacientes / bandeja de alertas.
 */
export async function assertFisioInClinic(
  ctx: AnyCtx,
  userId: Id<"users">,
  clinicId: Id<"clinics">,
): Promise<void> {
  const membership = await ctx.db
    .query("clinicMemberships")
    .withIndex("by_userId_clinicId", (q) =>
      q.eq("userId", userId).eq("clinicId", clinicId),
    )
    .unique();
  if (!membership || !tieneGestion(membership.puesto)) {
    throw new Error("No tienes acceso a esta clínica");
  }
}

/**
 * Devuelve las clínicas en las que el usuario tiene rol de gestión (fisio o
 * admin). Útil para listar alertas/datos del fisio actual.
 */
export async function getManagedClinicIds(
  ctx: AnyCtx,
  userId: Id<"users">,
): Promise<Id<"clinics">[]> {
  const memberships = await ctx.db
    .query("clinicMemberships")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .collect();
  return memberships
    .filter((m) => tieneGestion(m.puesto))
    .map((m) => m.clinicId);
}

/**
 * Clínicas desde las que el fisio `userId` puede ver los datos clínicos de
 * `pacienteId`: las que gestiona (fisio/admin) y en las que el paciente actúa
 * como tal. Un paciente multiclínica solo expone a cada fisio los datos de
 * las clínicas que comparten.
 *
 * - Con `clinicId`: exige gestión en esa clínica y que el paciente sea
 *   paciente allí; devuelve solo esa clínica.
 * - Sin `clinicId` (clientes antiguos): devuelve la intersección completa.
 *
 * Lanza si no comparten ninguna clínica.
 */
export async function getSharedClinicIdsForPaciente(
  ctx: AnyCtx,
  userId: Id<"users">,
  pacienteId: Id<"users">,
  clinicId?: Id<"clinics">,
): Promise<Id<"clinics">[]> {
  const candidatas = clinicId
    ? [clinicId]
    : await getManagedClinicIds(ctx, userId);
  if (clinicId) await assertFisioInClinic(ctx, userId, clinicId);

  const compartidas: Id<"clinics">[] = [];
  for (const c of candidatas) {
    const pacienteEnClinica = await ctx.db
      .query("clinicMemberships")
      .withIndex("by_userId_clinicId", (q) =>
        q.eq("userId", pacienteId).eq("clinicId", c),
      )
      .unique();
    if (membershipEsPaciente(pacienteEnClinica)) compartidas.push(c);
  }
  if (compartidas.length === 0) {
    throw new Error("No tienes acceso a este recurso");
  }
  return compartidas;
}
