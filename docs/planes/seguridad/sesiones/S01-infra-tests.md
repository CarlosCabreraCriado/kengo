# S01 · Infraestructura de tests de backend

**Depende de:** —

**Decisiones que aplica:** D3, D10.

## Objetivo

Existe una forma de probar funciones públicas de Convex en memoria, con sus componentes registrados, y se ejecuta en
CI. Sin esto, los arreglos de las sesiones siguientes no tienen red. No cambia ningún comportamiento de producción.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `package.json` raíz · devDependencies y scripts | Añadir `convex-test`, `vitest` y `@edge-runtime/vm` en la raíz (el deploy y los scripts corren desde ahí; `convex/package.json` no se toca salvo que la resolución de módulos lo exija). Script `"test:convex": "vitest run --config vitest.convex.config.ts"`. Regenerar el lockfile con el npm de Node 24.16.0: Railway falla con lockfile desincronizado. Comprobar que la versión de `convex-test` admite el `convex` instalado. |
| `vitest.convex.config.ts` (nuevo, en la raíz) | Entorno `edge-runtime`, `include: ["convex/**/*.vitest.ts"]`. El sufijo `.vitest.ts` evita chocar con los `*.test.ts` existentes (`npx tsx`). |
| `convex/tsconfig.json` · `exclude` | Añadir `./**/*.vitest.ts` y `./test.setup.ts`; crear `convex/tsconfig.vitest.json` que sí los incluya, con los tipos de `vite/client` para `import.meta.glob`, y añadir su `tsc --noEmit` al script o a la verificación. |
| `convex/test.setup.ts` (nuevo) | Nombre con varios puntos para que Convex no lo trate como módulo desplegable; **comprobarlo** en la documentación de Convex o con `npx convex deploy --dry-run` si existe en la versión instalada; si no hay forma segura de comprobarlo, ubicar el archivo fuera de `convex/` (p. ej. `tools/convex-testing/setup.ts`). Exporta: (1) `crearT()` que construye `convexTest(schema, modules)` y registra los componentes de `convex/convex.config.ts`: las diez instancias de `aggregate` con sus nombres exactos, `stripe`, `migrations` (los tres paquetes exponen `./test`) y el `betterAuth` local con `t.registerComponent("betterAuth", …)`; (2) fábricas: clínica, usuario, membresía con puesto, paciente pendiente; (3) `comoUsuario(t, user)` que devuelve `t.withIdentity(...)` con la identidad que espera `getAuthenticatedUser` (`convex/_helpers/permissions.ts`; leerlo primero). |
| `convex/_helpers/authorization.vitest.ts` (nuevo) | Tests de humo: (a) una query pública con `assertCanAccessPaciente` acepta al fisio de la clínica y rechaza a uno ajeno; (b) una mutación envuelta en `convex/_helpers/mutationWithTriggers.ts` (crear una sesión o un plan) funciona, lo que prueba que los agregados están bien registrados; (c) una ruta de `convex/http.ts` responde vía `t.fetch` (si cargar `better-auth` en edge-runtime falla, documentar el límite y la alternativa para S02). |
| `.github/workflows/tests.yml` (nuevo) | En cada push y PR a `master`: Node 24.16.0, `npm ci`, `npm run test:convex`. No toca `redeploy-convex.yml`. |

## Reglas de esta sesión

- Ningún archivo de test puede acabar en el bundle que se despliega. Verificarlo antes de desplegar nada en S02.
- No modificar código de producción de `convex/` salvo `tsconfig.json`.
- Sin deploy en esta sesión.

## Fuera de alcance

- Tests de los agujeros concretos (S02–S05).
- Migrar los 24 `*.test.ts` existentes a vitest.

## Verificación

- `npm run test:convex` en verde en local.
- `npx tsc -p convex/tsconfig.json --noEmit` sigue pasando sin incluir los tests.
- El workflow pasa en GitHub tras el push (`gh run watch`).

## Hecho cuando

- [ ] `npm run test:convex` existe, pasa y cubre los tres tests de humo.
- [ ] Los componentes de Convex están registrados en el arnés y documentado cualquier límite encontrado.
- [ ] CI en verde.
- [ ] Repo en verde, commit y push.
