# S07 · Cierre del plan

**Depende de:** S01–S06

**Decisiones que aplica:** todas.

## Objetivo

Se recoge la QA manual, se documenta cómo se mantienen al día las dependencias para no repetir esta auditoría y el plan
se marca cerrado.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| «⏳ Pendiente del usuario» del INDEX | Presentar los `QA:` sin marcar y registrar el resultado. Lo que falle se arregla aquí si es pequeño o pasa a seguimiento con fecha. |
| `docs/planes/mantenimiento/arquitectura.md` (nuevo) | Desde la plantilla de `/planes:multiplan`, con símbolos comprobados contra el HEAD de cierre: caché y compresión de `apps/app/server.js`, reparto de Nx, `pnpm run check` y los trabajos del CI, avisos ignorados y por qué, compatibilidad del cliente de better-auth y cifras antes/después (avisos, bundle, lint, tests). |
| Política de actualizaciones (en `arquitectura.md`) | Parches cada mes con `pnpm audit --prod`; un major de Angular antes de que acabe el LTS (la 22, junio de 2028); Convex: imagen y paquete a la par. Seguimientos con fecha: better-auth 1.7, Capacitor 9, ESLint 10, `convex` si quedó pendiente en S03, y los tres fallos previos de `historial.md` (S04 y S06): clics perdidos en el registro, scroll al volver a `/ejercicios` y botón atrás de Android en el inicio. |
| `CLAUDE.md` raíz | Párrafo de 2-3 líneas terminado en `Reference: docs/planes/mantenimiento/arquitectura.md`. |
| `docs/CONVEX_RAILWAY_MEMORIA.md` | Punto mínimo: caída del redeploy semanal entre el 2026-10-25 y su arreglo, y la imagen en uso. |
| `docs/planes/README.md` | Fila a `✅ Cerrado`, fecha y enlace a `arquitectura.md`. |
| Memoria (`project_mantenimiento.md`, `project_pnpm_migracion.md` y `MEMORY.md`) | «CERRADO <fecha>» y las notas de pnpm, Nx y Karma que hayan caducado. |

## Reglas de esta sesión

- No se abre trabajo nuevo: lo que no quepa pasa a seguimientos.
- La lista «⏳ Pendiente del usuario» queda vacía o solo con seguimientos fechados.

## Fuera de alcance

- Actualizaciones no previstas en el plan.

## Verificación

- `pnpm run check`, CI en verde y el último «Redeploy semanal Convex Backend» en verde.
- `mcp__planes__estado` muestra `mantenimiento` cerrado, sin diagnósticos de error.

## Hecho cuando

- [ ] Toda la QA manual tiene resultado anotado.
- [ ] `arquitectura.md` y el párrafo de `CLAUDE.md` existen y sus símbolos están comprobados.
- [ ] Registro y memoria actualizados.
- [ ] Repo en verde, commit y push.
