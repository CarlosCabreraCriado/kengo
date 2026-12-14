/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as _helpers_accessTokenVigencia from "../_helpers/accessTokenVigencia.js";
import type * as _helpers_authorization from "../_helpers/authorization.js";
import type * as _helpers_batchGet from "../_helpers/batchGet.js";
import type * as _helpers_capacity from "../_helpers/capacity.js";
import type * as _helpers_datetime from "../_helpers/datetime.js";
import type * as _helpers_exercises from "../_helpers/exercises.js";
import type * as _helpers_expectedExercises from "../_helpers/expectedExercises.js";
import type * as _helpers_fisioScope from "../_helpers/fisioScope.js";
import type * as _helpers_inactividad from "../_helpers/inactividad.js";
import type * as _helpers_mutationWithTriggers from "../_helpers/mutationWithTriggers.js";
import type * as _helpers_patientAccess from "../_helpers/patientAccess.js";
import type * as _helpers_patientCascade from "../_helpers/patientCascade.js";
import type * as _helpers_patientTz from "../_helpers/patientTz.js";
import type * as _helpers_pdfLayout from "../_helpers/pdfLayout.js";
import type * as _helpers_permissions from "../_helpers/permissions.js";
import type * as _helpers_planChainRepair from "../_helpers/planChainRepair.js";
import type * as _helpers_planClosureRepair from "../_helpers/planClosureRepair.js";
import type * as _helpers_planEdicion from "../_helpers/planEdicion.js";
import type * as _helpers_planLifecycle from "../_helpers/planLifecycle.js";
import type * as _helpers_planStatus from "../_helpers/planStatus.js";
import type * as _helpers_planVersioning from "../_helpers/planVersioning.js";
import type * as _helpers_randomCode from "../_helpers/randomCode.js";
import type * as _helpers_resend from "../_helpers/resend.js";
import type * as _helpers_rollupComputation from "../_helpers/rollupComputation.js";
import type * as _helpers_sessionCounting from "../_helpers/sessionCounting.js";
import type * as _helpers_sessionCountingDb from "../_helpers/sessionCountingDb.js";
import type * as _helpers_support from "../_helpers/support.js";
import type * as _helpers_syncPatientAggregateValue from "../_helpers/syncPatientAggregateValue.js";
import type * as _helpers_validators from "../_helpers/validators.js";
import type * as _helpers_virtualDaily from "../_helpers/virtualDaily.js";
import type * as accessCodes_actions from "../accessCodes/actions.js";
import type * as accessCodes_mutations from "../accessCodes/mutations.js";
import type * as accessCodes_queries from "../accessCodes/queries.js";
import type * as accessTokens_actions from "../accessTokens/actions.js";
import type * as accessTokens_mutations from "../accessTokens/mutations.js";
import type * as accessTokens_queries from "../accessTokens/queries.js";
import type * as aggregates_executionsByClinic from "../aggregates/executionsByClinic.js";
import type * as aggregates_executionsByExercise from "../aggregates/executionsByExercise.js";
import type * as aggregates_executionsByPaciente from "../aggregates/executionsByPaciente.js";
import type * as aggregates_executionsByPacienteDolor from "../aggregates/executionsByPacienteDolor.js";
import type * as aggregates_patientsByClinicAdherencia from "../aggregates/patientsByClinicAdherencia.js";
import type * as aggregates_patientsByClinicDolor from "../aggregates/patientsByClinicDolor.js";
import type * as aggregates_patientsByClinicRiskScore from "../aggregates/patientsByClinicRiskScore.js";
import type * as aggregates_patientsWithActivePlanByClinic from "../aggregates/patientsWithActivePlanByClinic.js";
import type * as aggregates_plansByClinicActive from "../aggregates/plansByClinicActive.js";
import type * as aggregates_sessionsByClinic from "../aggregates/sessionsByClinic.js";
import type * as aggregates_triggers from "../aggregates/triggers.js";
import type * as alerts_internal from "../alerts/internal.js";
import type * as alerts_mutations from "../alerts/mutations.js";
import type * as alerts_queries from "../alerts/queries.js";
import type * as assignments__helpers from "../assignments/_helpers.js";
import type * as assignments_mutations from "../assignments/mutations.js";
import type * as assignments_queries from "../assignments/queries.js";
import type * as auth from "../auth.js";
import type * as auth_actions from "../auth/actions.js";
import type * as auth_mutations from "../auth/mutations.js";
import type * as auth_queries from "../auth/queries.js";
import type * as billing__helpers from "../billing/_helpers.js";
import type * as billing__taxHelpers from "../billing/_taxHelpers.js";
import type * as billing__webhookHelpers from "../billing/_webhookHelpers.js";
import type * as billing_actions from "../billing/actions.js";
import type * as billing_internal from "../billing/internal.js";
import type * as billing_migrations from "../billing/migrations.js";
import type * as billing_paymentMethods from "../billing/paymentMethods.js";
import type * as billing_queries from "../billing/queries.js";
import type * as clinicMemberships_mutations from "../clinicMemberships/mutations.js";
import type * as clinicMemberships_queries from "../clinicMemberships/queries.js";
import type * as clinics_internal from "../clinics/internal.js";
import type * as clinics_mutations from "../clinics/mutations.js";
import type * as clinics_queries from "../clinics/queries.js";
import type * as compliance_internal from "../compliance/internal.js";
import type * as contact__leadHelpers from "../contact/_leadHelpers.js";
import type * as contact_internal from "../contact/internal.js";
import type * as conversations_helpers from "../conversations/helpers.js";
import type * as conversations_mutations from "../conversations/mutations.js";
import type * as conversations_queries from "../conversations/queries.js";
import type * as crons from "../crons.js";
import type * as dashboard_queries from "../dashboard/queries.js";
import type * as email_actions from "../email/actions.js";
import type * as email_templates from "../email/templates.js";
import type * as executions_mutations from "../executions/mutations.js";
import type * as executions_queries from "../executions/queries.js";
import type * as exercises_categorias from "../exercises/categorias.js";
import type * as exercises_inspeccion from "../exercises/inspeccion.js";
import type * as exercises_mutations from "../exercises/mutations.js";
import type * as exercises_queries from "../exercises/queries.js";
import type * as http from "../http.js";
import type * as impersonation_mutations from "../impersonation/mutations.js";
import type * as impersonation_queries from "../impersonation/queries.js";
import type * as me_queries from "../me/queries.js";
import type * as migrations_auditAssignmentConversations from "../migrations/auditAssignmentConversations.js";
import type * as migrations_backfillClinicOwner from "../migrations/backfillClinicOwner.js";
import type * as migrations_backfillDailyByClinic from "../migrations/backfillDailyByClinic.js";
import type * as migrations_backfillExecutionsByPaciente from "../migrations/backfillExecutionsByPaciente.js";
import type * as migrations_backfillMissingDailyRollups from "../migrations/backfillMissingDailyRollups.js";
import type * as migrations_backfillMonthlyByClinic from "../migrations/backfillMonthlyByClinic.js";
import type * as migrations_backfillPatientDirectAggregates from "../migrations/backfillPatientDirectAggregates.js";
import type * as migrations_backfillPatientsByClinicAdherencia from "../migrations/backfillPatientsByClinicAdherencia.js";
import type * as migrations_backfillPatientsByClinicDolor from "../migrations/backfillPatientsByClinicDolor.js";
import type * as migrations_backfillPatientsByClinicRiskScore from "../migrations/backfillPatientsByClinicRiskScore.js";
import type * as migrations_backfillPatientsWithActivePlanByClinic from "../migrations/backfillPatientsWithActivePlanByClinic.js";
import type * as migrations_backfillPlanClinicId from "../migrations/backfillPlanClinicId.js";
import type * as migrations_backfillPlanClinicIdFallback from "../migrations/backfillPlanClinicIdFallback.js";
import type * as migrations_backfillPlanClinicIdFromFisio from "../migrations/backfillPlanClinicIdFromFisio.js";
import type * as migrations_backfillPlanClinicIdFromPatient from "../migrations/backfillPlanClinicIdFromPatient.js";
import type * as migrations_backfillPlansByClinicActive from "../migrations/backfillPlansByClinicActive.js";
import type * as migrations_backfillRollupsByClinic from "../migrations/backfillRollupsByClinic.js";
import type * as migrations_backfillRoutineClinicId from "../migrations/backfillRoutineClinicId.js";
import type * as migrations_backfillSessionsByClinic from "../migrations/backfillSessionsByClinic.js";
import type * as migrations_backfillTipoEjercicio from "../migrations/backfillTipoEjercicio.js";
import type * as migrations_backfillWeeklyByClinic from "../migrations/backfillWeeklyByClinic.js";
import type * as migrations_clearExecutionAggregates from "../migrations/clearExecutionAggregates.js";
import type * as migrations_clearPatientsByClinicAdherencia from "../migrations/clearPatientsByClinicAdherencia.js";
import type * as migrations_clearPatientsByClinicDolor from "../migrations/clearPatientsByClinicDolor.js";
import type * as migrations_clearPatientsByClinicRiskScore from "../migrations/clearPatientsByClinicRiskScore.js";
import type * as migrations_clearPatientsWithActivePlanByClinic from "../migrations/clearPatientsWithActivePlanByClinic.js";
import type * as migrations_dedupeUsersFromPendingMerge from "../migrations/dedupeUsersFromPendingMerge.js";
import type * as migrations_deleteAdherenciaTendenciaAlerts from "../migrations/deleteAdherenciaTendenciaAlerts.js";
import type * as migrations_deleteClinicCascade from "../migrations/deleteClinicCascade.js";
import type * as migrations_deleteUserByEmail from "../migrations/deleteUserByEmail.js";
import type * as migrations_disablePatientCodesWithoutEmail from "../migrations/disablePatientCodesWithoutEmail.js";
import type * as migrations_dropStaleClinicBilling from "../migrations/dropStaleClinicBilling.js";
import type * as migrations_inspectDeletionOrphans from "../migrations/inspectDeletionOrphans.js";
import type * as migrations_inspectHuerfanosClinica from "../migrations/inspectHuerfanosClinica.js";
import type * as migrations_inspectPendingPlans from "../migrations/inspectPendingPlans.js";
import type * as migrations_legacyUsers from "../migrations/legacyUsers.js";
import type * as migrations_markVersionedAsModificado from "../migrations/markVersionedAsModificado.js";
import type * as migrations_mergeFisioAccounts from "../migrations/mergeFisioAccounts.js";
import type * as migrations_patchPlanClinicId from "../migrations/patchPlanClinicId.js";
import type * as migrations_purgeAggregatesForInactivePatients from "../migrations/purgeAggregatesForInactivePatients.js";
import type * as migrations_purgeOrphanConversations from "../migrations/purgeOrphanConversations.js";
import type * as migrations_recomputeOverlappingPlanVersions from "../migrations/recomputeOverlappingPlanVersions.js";
import type * as migrations_repairAssignmentsFromPlans from "../migrations/repairAssignmentsFromPlans.js";
import type * as migrations_repairExecutionClinicFromPlan from "../migrations/repairExecutionClinicFromPlan.js";
import type * as migrations_repairPlanClosures from "../migrations/repairPlanClosures.js";
import type * as migrations_repairSessionsIntegrity from "../migrations/repairSessionsIntegrity.js";
import type * as migrations_repairTimezoneFechas from "../migrations/repairTimezoneFechas.js";
import type * as migrations_setTambienEsPacienteForFisios from "../migrations/setTambienEsPacienteForFisios.js";
import type * as migrations_validation from "../migrations/validation.js";
import type * as notificationPreferences_mutations from "../notificationPreferences/mutations.js";
import type * as notificationPreferences_queries from "../notificationPreferences/queries.js";
import type * as pdf_actions from "../pdf/actions.js";
import type * as pdf_internal from "../pdf/internal.js";
import type * as pdf_render from "../pdf/render.js";
import type * as plans_internal from "../plans/internal.js";
import type * as plans_mutations from "../plans/mutations.js";
import type * as plans_queries from "../plans/queries.js";
import type * as push_actions from "../push/actions.js";
import type * as push_crons from "../push/crons.js";
import type * as push_fcmErrors from "../push/fcmErrors.js";
import type * as push_mutations from "../push/mutations.js";
import type * as push_queries from "../push/queries.js";
import type * as rollups_internal from "../rollups/internal.js";
import type * as rollups_mutations from "../rollups/mutations.js";
import type * as rollups_queries from "../rollups/queries.js";
import type * as routines_mutations from "../routines/mutations.js";
import type * as routines_queries from "../routines/queries.js";
import type * as sessions_internal from "../sessions/internal.js";
import type * as sessions_mutations from "../sessions/mutations.js";
import type * as sessions_queries from "../sessions/queries.js";
import type * as snapshots_internal from "../snapshots/internal.js";
import type * as snapshots_queries from "../snapshots/queries.js";
import type * as storage_actions from "../storage/actions.js";
import type * as storage_cleanup from "../storage/cleanup.js";
import type * as storage_internal from "../storage/internal.js";
import type * as storage_r2Client from "../storage/r2Client.js";
import type * as sync_actions from "../sync/actions.js";
import type * as sync_directusClient from "../sync/directusClient.js";
import type * as sync_internal from "../sync/internal.js";
import type * as users_actions from "../users/actions.js";
import type * as users_consents from "../users/consents.js";
import type * as users_deletion from "../users/deletion.js";
import type * as users_deletionActions from "../users/deletionActions.js";
import type * as users_deletionInternal from "../users/deletionInternal.js";
import type * as users_deletionPhases from "../users/deletionPhases.js";
import type * as users_internal from "../users/internal.js";
import type * as users_mutations from "../users/mutations.js";
import type * as users_queries from "../users/queries.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "_helpers/accessTokenVigencia": typeof _helpers_accessTokenVigencia;
  "_helpers/authorization": typeof _helpers_authorization;
  "_helpers/batchGet": typeof _helpers_batchGet;
  "_helpers/capacity": typeof _helpers_capacity;
  "_helpers/datetime": typeof _helpers_datetime;
  "_helpers/exercises": typeof _helpers_exercises;
  "_helpers/expectedExercises": typeof _helpers_expectedExercises;
  "_helpers/fisioScope": typeof _helpers_fisioScope;
  "_helpers/inactividad": typeof _helpers_inactividad;
  "_helpers/mutationWithTriggers": typeof _helpers_mutationWithTriggers;
  "_helpers/patientAccess": typeof _helpers_patientAccess;
  "_helpers/patientCascade": typeof _helpers_patientCascade;
  "_helpers/patientTz": typeof _helpers_patientTz;
  "_helpers/pdfLayout": typeof _helpers_pdfLayout;
  "_helpers/permissions": typeof _helpers_permissions;
  "_helpers/planChainRepair": typeof _helpers_planChainRepair;
  "_helpers/planClosureRepair": typeof _helpers_planClosureRepair;
  "_helpers/planEdicion": typeof _helpers_planEdicion;
  "_helpers/planLifecycle": typeof _helpers_planLifecycle;
  "_helpers/planStatus": typeof _helpers_planStatus;
  "_helpers/planVersioning": typeof _helpers_planVersioning;
  "_helpers/randomCode": typeof _helpers_randomCode;
  "_helpers/resend": typeof _helpers_resend;
  "_helpers/rollupComputation": typeof _helpers_rollupComputation;
  "_helpers/sessionCounting": typeof _helpers_sessionCounting;
  "_helpers/sessionCountingDb": typeof _helpers_sessionCountingDb;
  "_helpers/support": typeof _helpers_support;
  "_helpers/syncPatientAggregateValue": typeof _helpers_syncPatientAggregateValue;
  "_helpers/validators": typeof _helpers_validators;
  "_helpers/virtualDaily": typeof _helpers_virtualDaily;
  "accessCodes/actions": typeof accessCodes_actions;
  "accessCodes/mutations": typeof accessCodes_mutations;
  "accessCodes/queries": typeof accessCodes_queries;
  "accessTokens/actions": typeof accessTokens_actions;
  "accessTokens/mutations": typeof accessTokens_mutations;
  "accessTokens/queries": typeof accessTokens_queries;
  "aggregates/executionsByClinic": typeof aggregates_executionsByClinic;
  "aggregates/executionsByExercise": typeof aggregates_executionsByExercise;
  "aggregates/executionsByPaciente": typeof aggregates_executionsByPaciente;
  "aggregates/executionsByPacienteDolor": typeof aggregates_executionsByPacienteDolor;
  "aggregates/patientsByClinicAdherencia": typeof aggregates_patientsByClinicAdherencia;
  "aggregates/patientsByClinicDolor": typeof aggregates_patientsByClinicDolor;
  "aggregates/patientsByClinicRiskScore": typeof aggregates_patientsByClinicRiskScore;
  "aggregates/patientsWithActivePlanByClinic": typeof aggregates_patientsWithActivePlanByClinic;
  "aggregates/plansByClinicActive": typeof aggregates_plansByClinicActive;
  "aggregates/sessionsByClinic": typeof aggregates_sessionsByClinic;
  "aggregates/triggers": typeof aggregates_triggers;
  "alerts/internal": typeof alerts_internal;
  "alerts/mutations": typeof alerts_mutations;
  "alerts/queries": typeof alerts_queries;
  "assignments/_helpers": typeof assignments__helpers;
  "assignments/mutations": typeof assignments_mutations;
  "assignments/queries": typeof assignments_queries;
  auth: typeof auth;
  "auth/actions": typeof auth_actions;
  "auth/mutations": typeof auth_mutations;
  "auth/queries": typeof auth_queries;
  "billing/_helpers": typeof billing__helpers;
  "billing/_taxHelpers": typeof billing__taxHelpers;
  "billing/_webhookHelpers": typeof billing__webhookHelpers;
  "billing/actions": typeof billing_actions;
  "billing/internal": typeof billing_internal;
  "billing/migrations": typeof billing_migrations;
  "billing/paymentMethods": typeof billing_paymentMethods;
  "billing/queries": typeof billing_queries;
  "clinicMemberships/mutations": typeof clinicMemberships_mutations;
  "clinicMemberships/queries": typeof clinicMemberships_queries;
  "clinics/internal": typeof clinics_internal;
  "clinics/mutations": typeof clinics_mutations;
  "clinics/queries": typeof clinics_queries;
  "compliance/internal": typeof compliance_internal;
  "contact/_leadHelpers": typeof contact__leadHelpers;
  "contact/internal": typeof contact_internal;
  "conversations/helpers": typeof conversations_helpers;
  "conversations/mutations": typeof conversations_mutations;
  "conversations/queries": typeof conversations_queries;
  crons: typeof crons;
  "dashboard/queries": typeof dashboard_queries;
  "email/actions": typeof email_actions;
  "email/templates": typeof email_templates;
  "executions/mutations": typeof executions_mutations;
  "executions/queries": typeof executions_queries;
  "exercises/categorias": typeof exercises_categorias;
  "exercises/inspeccion": typeof exercises_inspeccion;
  "exercises/mutations": typeof exercises_mutations;
  "exercises/queries": typeof exercises_queries;
  http: typeof http;
  "impersonation/mutations": typeof impersonation_mutations;
  "impersonation/queries": typeof impersonation_queries;
  "me/queries": typeof me_queries;
  "migrations/auditAssignmentConversations": typeof migrations_auditAssignmentConversations;
  "migrations/backfillClinicOwner": typeof migrations_backfillClinicOwner;
  "migrations/backfillDailyByClinic": typeof migrations_backfillDailyByClinic;
  "migrations/backfillExecutionsByPaciente": typeof migrations_backfillExecutionsByPaciente;
  "migrations/backfillMissingDailyRollups": typeof migrations_backfillMissingDailyRollups;
  "migrations/backfillMonthlyByClinic": typeof migrations_backfillMonthlyByClinic;
  "migrations/backfillPatientDirectAggregates": typeof migrations_backfillPatientDirectAggregates;
  "migrations/backfillPatientsByClinicAdherencia": typeof migrations_backfillPatientsByClinicAdherencia;
  "migrations/backfillPatientsByClinicDolor": typeof migrations_backfillPatientsByClinicDolor;
  "migrations/backfillPatientsByClinicRiskScore": typeof migrations_backfillPatientsByClinicRiskScore;
  "migrations/backfillPatientsWithActivePlanByClinic": typeof migrations_backfillPatientsWithActivePlanByClinic;
  "migrations/backfillPlanClinicId": typeof migrations_backfillPlanClinicId;
  "migrations/backfillPlanClinicIdFallback": typeof migrations_backfillPlanClinicIdFallback;
  "migrations/backfillPlanClinicIdFromFisio": typeof migrations_backfillPlanClinicIdFromFisio;
  "migrations/backfillPlanClinicIdFromPatient": typeof migrations_backfillPlanClinicIdFromPatient;
  "migrations/backfillPlansByClinicActive": typeof migrations_backfillPlansByClinicActive;
  "migrations/backfillRollupsByClinic": typeof migrations_backfillRollupsByClinic;
  "migrations/backfillRoutineClinicId": typeof migrations_backfillRoutineClinicId;
  "migrations/backfillSessionsByClinic": typeof migrations_backfillSessionsByClinic;
  "migrations/backfillTipoEjercicio": typeof migrations_backfillTipoEjercicio;
  "migrations/backfillWeeklyByClinic": typeof migrations_backfillWeeklyByClinic;
  "migrations/clearExecutionAggregates": typeof migrations_clearExecutionAggregates;
  "migrations/clearPatientsByClinicAdherencia": typeof migrations_clearPatientsByClinicAdherencia;
  "migrations/clearPatientsByClinicDolor": typeof migrations_clearPatientsByClinicDolor;
  "migrations/clearPatientsByClinicRiskScore": typeof migrations_clearPatientsByClinicRiskScore;
  "migrations/clearPatientsWithActivePlanByClinic": typeof migrations_clearPatientsWithActivePlanByClinic;
  "migrations/dedupeUsersFromPendingMerge": typeof migrations_dedupeUsersFromPendingMerge;
  "migrations/deleteAdherenciaTendenciaAlerts": typeof migrations_deleteAdherenciaTendenciaAlerts;
  "migrations/deleteClinicCascade": typeof migrations_deleteClinicCascade;
  "migrations/deleteUserByEmail": typeof migrations_deleteUserByEmail;
  "migrations/disablePatientCodesWithoutEmail": typeof migrations_disablePatientCodesWithoutEmail;
  "migrations/dropStaleClinicBilling": typeof migrations_dropStaleClinicBilling;
  "migrations/inspectDeletionOrphans": typeof migrations_inspectDeletionOrphans;
  "migrations/inspectHuerfanosClinica": typeof migrations_inspectHuerfanosClinica;
  "migrations/inspectPendingPlans": typeof migrations_inspectPendingPlans;
  "migrations/legacyUsers": typeof migrations_legacyUsers;
  "migrations/markVersionedAsModificado": typeof migrations_markVersionedAsModificado;
  "migrations/mergeFisioAccounts": typeof migrations_mergeFisioAccounts;
  "migrations/patchPlanClinicId": typeof migrations_patchPlanClinicId;
  "migrations/purgeAggregatesForInactivePatients": typeof migrations_purgeAggregatesForInactivePatients;
  "migrations/purgeOrphanConversations": typeof migrations_purgeOrphanConversations;
  "migrations/recomputeOverlappingPlanVersions": typeof migrations_recomputeOverlappingPlanVersions;
  "migrations/repairAssignmentsFromPlans": typeof migrations_repairAssignmentsFromPlans;
  "migrations/repairExecutionClinicFromPlan": typeof migrations_repairExecutionClinicFromPlan;
  "migrations/repairPlanClosures": typeof migrations_repairPlanClosures;
  "migrations/repairSessionsIntegrity": typeof migrations_repairSessionsIntegrity;
  "migrations/repairTimezoneFechas": typeof migrations_repairTimezoneFechas;
  "migrations/setTambienEsPacienteForFisios": typeof migrations_setTambienEsPacienteForFisios;
  "migrations/validation": typeof migrations_validation;
  "notificationPreferences/mutations": typeof notificationPreferences_mutations;
  "notificationPreferences/queries": typeof notificationPreferences_queries;
  "pdf/actions": typeof pdf_actions;
  "pdf/internal": typeof pdf_internal;
  "pdf/render": typeof pdf_render;
  "plans/internal": typeof plans_internal;
  "plans/mutations": typeof plans_mutations;
  "plans/queries": typeof plans_queries;
  "push/actions": typeof push_actions;
  "push/crons": typeof push_crons;
  "push/fcmErrors": typeof push_fcmErrors;
  "push/mutations": typeof push_mutations;
  "push/queries": typeof push_queries;
  "rollups/internal": typeof rollups_internal;
  "rollups/mutations": typeof rollups_mutations;
  "rollups/queries": typeof rollups_queries;
  "routines/mutations": typeof routines_mutations;
  "routines/queries": typeof routines_queries;
  "sessions/internal": typeof sessions_internal;
  "sessions/mutations": typeof sessions_mutations;
  "sessions/queries": typeof sessions_queries;
  "snapshots/internal": typeof snapshots_internal;
  "snapshots/queries": typeof snapshots_queries;
  "storage/actions": typeof storage_actions;
  "storage/cleanup": typeof storage_cleanup;
  "storage/internal": typeof storage_internal;
  "storage/r2Client": typeof storage_r2Client;
  "sync/actions": typeof sync_actions;
  "sync/directusClient": typeof sync_directusClient;
  "sync/internal": typeof sync_internal;
  "users/actions": typeof users_actions;
  "users/consents": typeof users_consents;
  "users/deletion": typeof users_deletion;
  "users/deletionActions": typeof users_deletionActions;
  "users/deletionInternal": typeof users_deletionInternal;
  "users/deletionPhases": typeof users_deletionPhases;
  "users/internal": typeof users_internal;
  "users/mutations": typeof users_mutations;
  "users/queries": typeof users_queries;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("../betterAuth/_generated/component.js").ComponentApi<"betterAuth">;
  stripe: import("@convex-dev/stripe/_generated/component.js").ComponentApi<"stripe">;
  executionsByPaciente: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"executionsByPaciente">;
  executionsByClinic: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"executionsByClinic">;
  executionsByExercise: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"executionsByExercise">;
  executionsByPacienteDolor: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"executionsByPacienteDolor">;
  sessionsByClinic: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"sessionsByClinic">;
  plansByClinicActive: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"plansByClinicActive">;
  patientsByClinicAdherencia: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"patientsByClinicAdherencia">;
  patientsByClinicRiskScore: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"patientsByClinicRiskScore">;
  patientsByClinicDolor: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"patientsByClinicDolor">;
  patientsWithActivePlanByClinic: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"patientsWithActivePlanByClinic">;
  migrations: import("@convex-dev/migrations/_generated/component.js").ComponentApi<"migrations">;
};
