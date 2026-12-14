# S10 · Cierre del plan

**Depende de:** S01–S09

**Decisiones que aplica:** D3.

## Objetivo

Se recoge la QA manual acumulada, se documentan los patrones de rendimiento que deja el plan para que el código nuevo
los siga, y el plan se marca cerrado.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| «⏳ Pendiente del usuario» del INDEX | Presentar al usuario todos los `QA:` sin marcar y registrar el resultado. Lo que falle se arregla aquí si es pequeño o pasa a seguimiento con fecha. |
| `docs/planes/rendimiento/arquitectura.md` (nuevo) | Desde la plantilla de arquitectura de `/planes:multiplan`, con símbolos comprobados contra el HEAD de cierre: query paginada del chat y convivencia con la antigua, accesos por índice del catálogo, recálculo diferido de la clínica, índices añadidos, validaciones de entrada, presupuesto del bundle con las cifras antes/después, `SwUpdate`, y qué quedó en `convex/migrations/`. Incluye la QA realizada y los seguimientos (p. ej. retirar `listMessages` antigua cuando la versión publicada deje de usarla). |
| `CLAUDE.md` raíz | Párrafo de 3-5 líneas «Rendimiento de Convex»: nada de `.collect()` sobre tablas que crecen, listados del cliente siempre paginados o con tope, índices antes que `.filter`, los cambios de forma de una query se hacen con nombre nuevo. Termina en `Reference: docs/planes/rendimiento/arquitectura.md`. |
| Variables de entorno y docs vecinos | El proyecto no tiene `.env.example`. Revisar `docs/CONVEX_RAILWAY_MEMORIA.md` en el punto mínimo si las medidas de memoria cambian las recomendaciones. |
| `docs/planes/README.md` | Fila `rendimiento` a `✅ Cerrado`, fecha y enlace a `arquitectura.md`. |
| Memoria del proyecto (`project_planes_prelanzamiento_rendimiento.md` y `MEMORY.md`) | Marcar «CERRADO <fecha>». |

## Reglas de esta sesión

- No se abre trabajo nuevo: lo que no quepa pasa a seguimientos.
- La lista «⏳ Pendiente del usuario» queda vacía o solo con seguimientos fechados.

## Fuera de alcance

- Nuevas optimizaciones no listadas en la auditoría.

## Verificación

- `npm run test:convex`, tests de Karma, `npm run check:perf`.
- `mcp__planes__estado` muestra `rendimiento` cerrado, sin diagnósticos de error.

## Hecho cuando

- [ ] Toda la QA manual tiene resultado anotado.
- [ ] `arquitectura.md` y el párrafo de `CLAUDE.md` existen y sus símbolos están comprobados.
- [ ] Registro y memoria actualizados.
- [ ] Repo en verde, commit y push.
