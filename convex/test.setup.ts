/// <reference types="vite/client" />
/**
 * Arnés de tests de backend con `convex-test` (plan `seguridad`, S01).
 *
 * El nombre lleva dos puntos a propósito: el bundler de Convex omite los
 * archivos con más de un punto (`Skipping … that contains multiple dots`), así
 * que ni este archivo ni los `*.vitest.ts` llegan nunca al deploy.
 *
 * Uso:
 *   const t = crearT();
 *   const clinica = await crearClinica(t);
 *   const fisio = await crearUsuario(t, { email: "fisio@x.es" });
 *   await crearMembresia(t, fisio, clinica, "fisio");
 *   await comoUsuario(t, fisio).query(api.users.queries.getById, { userId });
 *
 * Límites conocidos:
 *   - `convex-test` está clavado a 0.0.54: las versiones posteriores exigen
 *     `convex >= 1.43` y el proyecto usa 1.40.
 *   - Las rutas HTTP se prueban con `t.fetch`; las que dependen de servicios
 *     externos (Resend, Stripe, R2) no tienen sus claves en el entorno de test.
 */
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import migrationsTest from "@convex-dev/migrations/test";
import type { GenericSchema, SchemaDefinition } from "convex/server";
import type { TestConvex } from "convex-test";
import schema from "./schema";
import betterAuthSchema from "./betterAuth/schema";
import stripeSchema from "../node_modules/@convex-dev/stripe/src/component/schema";
import type { Doc, Id } from "./_generated/dataModel";

/** Módulos de la app: todo `convex/` salvo tests, componentes locales y dependencias. */
// Patrón recomendado por convex-test: `.ts`/`.js` con un solo punto (incluye
// `_generated/*.js`, deja fuera `*.d.ts`, tests y este archivo).
export const modules = import.meta.glob([
  "./**/!(*.*.*)*.*s",
  "!./betterAuth/**",
  "!./node_modules/**",
]);

const betterAuthModules = import.meta.glob("./betterAuth/**/!(*.*.*)*.*s");

const stripeModules = import.meta.glob(
  "../node_modules/@convex-dev/stripe/src/component/**/!(*.*.*)*.*s",
);

/** Nombres exactos de `convex/convex.config.ts`. */
export const AGREGADOS = [
  "executionsByPaciente",
  "executionsByClinic",
  "executionsByExercise",
  "executionsByPacienteDolor",
  "sessionsByClinic",
  "plansByClinicActive",
  "patientsByClinicAdherencia",
  "patientsByClinicRiskScore",
  "patientsByClinicDolor",
  "patientsWithActivePlanByClinic",
] as const;

export type T = TestConvex<typeof schema>;

/** Instancia de Convex en memoria con todos los componentes de `convex.config.ts`. */
export function crearT(): T {
  const t = convexTest(schema, modules);
  const anyT = t as unknown as TestConvex<
    SchemaDefinition<GenericSchema, boolean>
  >;
  for (const nombre of AGREGADOS) aggregateTest.register(anyT, nombre);
  migrationsTest.register(anyT, "migrations");
  t.registerComponent("stripe", stripeSchema, stripeModules);
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  return t;
}

// ─── Fábricas ────────────────────────────────────────────────────────────────

let secuencia = 0;
const siguiente = () => ++secuencia;

export async function crearUsuario(
  t: T,
  datos: Partial<Omit<Doc<"users">, "_id" | "_creationTime">> = {},
): Promise<Doc<"users">> {
  const n = siguiente();
  return await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", {
      externalId: `ba-user-${n}`,
      email: `usuario${n}@test.kengo`,
      emailVerified: true,
      firstName: "Usuario",
      lastName: `${n}`,
      timezone: "Europe/Madrid",
      ...datos,
    });
    return (await ctx.db.get(id))!;
  });
}

/** Paciente dado de alta por un fisio que todavía no ha activado su cuenta. */
export async function crearPacientePendiente(
  t: T,
  email = `pendiente${siguiente()}@test.kengo`,
): Promise<Doc<"users">> {
  return await crearUsuario(t, {
    email,
    externalId: `pending-${email}`,
    emailVerified: false,
  });
}

export async function crearClinica(
  t: T,
  owner?: Doc<"users">,
): Promise<Doc<"clinics">> {
  const propietario = owner ?? (await crearUsuario(t));
  const id = await t.run(async (ctx) =>
    ctx.db.insert("clinics", {
      nombre: `Clínica ${siguiente()}`,
      createdBy: propietario._id,
      ownerUserId: propietario._id,
    }),
  );
  if (!owner) await crearMembresia(t, propietario, id, "admin");
  return (await t.run(async (ctx) => ctx.db.get(id)))!;
}

export async function crearMembresia(
  t: T,
  user: Doc<"users"> | Id<"users">,
  clinic: Doc<"clinics"> | Id<"clinics">,
  puesto: Doc<"clinicMemberships">["puesto"],
  extra: { tambienEsPaciente?: boolean } = {},
): Promise<Id<"clinicMemberships">> {
  const userId = typeof user === "string" ? user : user._id;
  const clinicId = typeof clinic === "string" ? clinic : clinic._id;
  return await t.run(async (ctx) =>
    ctx.db.insert("clinicMemberships", { userId, clinicId, puesto, ...extra }),
  );
}

/**
 * Cliente autenticado como `user`. `getAuthenticatedUser`
 * (`convex/_helpers/permissions.ts`) resuelve por `identity.subject` contra
 * `users.by_externalId`.
 */
export function comoUsuario(t: T, user: Doc<"users">) {
  return t.withIdentity({
    subject: user.externalId,
    email: user.email,
    name: `${user.firstName} ${user.lastName}`,
  });
}
