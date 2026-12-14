# S09 · Limpieza de migraciones y esquema

**Depende de:** S01–S07

**Decisiones que aplica:** D3.

## Objetivo

El despliegue de Convex deja de cargar código de un solo uso ya aplicado, y los campos que quedaron opcionales
«durante la migración» pasan a obligatorios allí donde los datos lo permiten. Menos código en el ejecutor (memoria) y
un esquema que dice la verdad.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/migrations/*` (48 archivos) | Clasificar cada uno: (a) infraestructura viva que usa el producto (`deleteUserByEmailMutation.ts`, `deleteClinicCascade.ts`, las consultas de inspección que dejaron `seguridad` y `prelanzamiento`, y lo que importen crons o funciones públicas) → se queda, y se propone moverlo fuera de `migrations/` solo si no rompe referencias `internal.migrations.*` programadas; (b) migración de un solo uso ya aplicada → se elimina; (c) dudosa → se queda y se anota. Usar `grep` de `internal.migrations.` y de `convex/crons.ts` para decidir. |
| `convex/migrations/inspectPendientes.ts` (nuevo, `internalQuery`) | Cuenta documentos con `routines.clinicId` ausente, documentos con `tipo` ausente en cada una de las tres tablas que lo declaran `v.optional(tipoEjercicio)`, y documentos con `conversations.archivedAt` **presente** (campo deprecado que el código ya no lee ni escribe). La lanza el usuario. |
| `convex/schema.ts` · `routines.clinicId`, los tres `tipo` opcionales, `conversations.archivedAt` | Promover a obligatorio únicamente los que el usuario confirme con 0 pendientes; `conversations.archivedAt` no se promueve: se **elimina** del esquema si hay 0 documentos que lo tengan. `plans.clinicId` ya es obligatorio: corregir la frase de `CLAUDE.md` que aún lo describe como opcional. |
| `convex/exercises/inspeccion.ts` · `medirCatalogo` (S02) | Eliminar: medida de un solo uso para D5, ya anotada en el INDEX. |
| `convex/alerts/internal.ts` · `purgeStaleInactividadAlerts` | Eliminar si ya se aplicó (escaneo completo sin uso). |

## Reglas de esta sesión

- **Gate**: no se borra ninguna migración ni se promueve ningún campo sin la confirmación del usuario con el
  resultado de `inspectPendientes`. Promover un campo con documentos pendientes hace fallar el deploy.
- Una función programada en el scheduler que deja de existir falla al ejecutarse: comprobar que no hay jobs
  pendientes que apunten a lo que se borra.
- Sin backfills en esta sesión: si quedan pendientes, se escribe la migración y la lanza el usuario.

## Fuera de alcance

- Reorganizar carpetas de `convex/` más allá de lo indicado.

## Verificación

- `npx tsc -p convex/tsconfig.json --noEmit`, `npm run test:convex`.
- El deploy de Convex acepta el esquema nuevo (si lo rechaza, se revierte la promoción de ese campo).

## Hecho cuando

- [ ] Cada archivo de `convex/migrations/` está clasificado y los de tipo (b) eliminados.
- [ ] Los campos promovidos tienen confirmación del usuario anotada en «⏳ Pendiente del usuario» como resuelta.
- [ ] Desplegado en Convex; repo en verde, commit y push.
