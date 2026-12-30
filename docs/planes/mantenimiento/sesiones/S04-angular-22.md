# S04 · Angular 22, TypeScript 6 y Nx 24

**Depende de:** S03

**Decisiones que aplica:** D1, D6, D7.

**Leer:** la [guía de actualización de Angular](https://angular.dev/update-guide) de 20 a 21 y de 21 a 22, y la [matriz de Nx](https://nx.dev/docs/kb/angular-nx-version-matrix).

## Objetivo

La app y la landing pasan a una versión con soporte hasta junio de 2028. Queda en `chore/angular-22`, lista para que el
usuario la pruebe y la fusione.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `package.json` · commit 1 | Angular, CDK, `@angular/build`, SSR y CLI 21.2.x; TypeScript 5.9; `angular-eslint` 21; `nx`, `@nx/angular` y `@nx/eslint` 22.7 (primera con Angular 21: 22.3). Migraciones con `ng update` o `nx migrate`; si no funcionan con `project.json`, a mano con la guía. |
| `package.json` · commit 2 | Angular 22.3.x (CDK 22, `angular-eslint` 22, `typescript-eslint` 8.79), TypeScript 6.0.x (Angular exige `>=6.0 <6.1`), `nx`, `@nx/angular` y `@nx/eslint` 24.2 (la 23 solo si la 24 falla) y `zone.js` 0.16. |
| `tsconfig.json` y los de `apps/`, `libs/` y `convex/` | `baseUrl` está obsoleto en TypeScript 6: quitarlo y dejar `paths` con rutas relativas. Revisar `moduleResolution: node10` y `types`. `convex/` comparte la versión de TypeScript: sus dos tsconfig también en verde. |
| `apps/app/src/app/app.config.ts` · `provideRouter` | `paramsInheritanceStrategy` pasa por defecto a `always`: revisar las 8 rutas con `:param` y `CustomRouteReuseStrategy`. |
| `apps/app/src/app/app.config.ts` · `provideZoneChangeDetection` | Se mantiene explícito: desde la 21 lo normal es zoneless y ese cambio es de S06. |
| `apps/app/.browserslistrc` | Sigue en Chrome ≥ 99. Actualizar su comentario con la política de Angular 22. |
| `pnpm-workspace.yaml` · `overrides`, `allowBuilds` | Quitar el override de `@swc-node/core` (era por el `@swc/core` de Nx 21) y revisar los paquetes con script de instalación. |
| `nx.json` | Aplicar las migraciones de Nx 22 a 24; `build`, `test`, `lint` y `serve` funcionan en los cuatro proyectos. |
| `apps/landingpage` | SSG sin cambios de salida: comparar las rutas prerenderizadas, incluidas las de `/legal/*`. |
| `CLAUDE.md` raíz y `apps/app/CLAUDE.md` | Versión de Angular, y la nota de pnpm 12: comprobar si Nx 24 ya lee su lockfile y actualizarla, sin cambiar pnpm. |

## Reglas de esta sesión

- **Gate de Huawei**: si el build avisa de sintaxis o APIs sin alternativa en Chrome 99, parar y preguntar. Una WebView vieja sin soporte es una app en blanco.
- Un commit por major, cada uno en verde. El 21 no se despliega.
- Presupuestos sin subir: 950 KB de aviso y 1 MB de error.
- No se adoptan APIs nuevas (signal forms, `httpResource`…).
- Push solo de la rama. En `master`, únicamente los commits de docs que actualizan el INDEX (estado y pendientes); en la rama el INDEX no se toca, para que el merge no choque.
- El Archive de 1.2.3 (10) no puede salir de esta rama: recordárselo al usuario si sigue pendiente.

## Fuera de alcance

- Vitest en la app (S05), zoneless y animaciones (S06), ESLint 10.
- Publicar un build nativo con Angular 22: irá en la siguiente versión.

## Verificación

- `pnpm run check` en los dos commits, `pnpm run build:native` y `pnpm run build:landingpage`.
- Tamaño del bundle inicial antes y después, en Notas del INDEX.
- Capturas de `e2e/screenshots/all-routes.spec.ts` en móvil y escritorio desde `master` y desde la rama: sin diferencias y sin errores en consola.
- Bundle de producción en un Chromium 99-107 si se consigue uno; si no, revisar la sintaxis y las APIs emitidas y dejar la prueba como `QA:`.
- CI en verde en el PR de la rama.

## Hecho cuando

- [ ] La rama está en verde con Angular 22, TypeScript 6 y Nx 24, y tiene su PR abierto.
- [ ] En el INDEX de `master`: `QA de la rama chore/angular-22 y merge a master → S05`, con la lista de qué probar.
- [ ] `QA:` añadido al INDEX: arranque en una WebView antigua (Huawei) con el siguiente build nativo.
