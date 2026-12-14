# S12 · Cierre del plan

**Depende de:** S01–S11

**Decisiones que aplica:** D2.

## Objetivo

Se recoge la QA manual acumulada (la mayor parte, en dispositivo), se documenta cómo quedan el borrado de cuenta, los
crons, la cola de la sesión y el proceso de release, y el plan se marca cerrado. `rendimiento` pasa a activo.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| «⏳ Pendiente del usuario» del INDEX | Presentar al usuario todos los `QA:` sin marcar, ordenados por dispositivo (iOS, Android, web), y registrar el resultado. Lo que falle se arregla aquí si es pequeño o pasa a seguimiento con fecha. |
| `docs/planes/prelanzamiento/arquitectura.md` (nuevo) | Desde la plantilla de arquitectura de `/planes:multiplan`, con símbolos comprobados contra el HEAD de cierre: máquina de fases del borrado (`accountDeletions`, `purgeClinicStep`, reanudación por cron, bloqueo de acceso), qué se conserva al borrar (planes reasignados, `consents`), cierre nocturno paginado y orquestador con reintentos, guarda de la sincronización de Directus, `realizadoEn` y su ventana de 48 h, cola persistente de la sesión, baja de `watchQuery`, guards asíncronos, topes del arranque, y el orden AASA → team del proceso de release. Incluye la QA realizada, los riesgos aceptados (D3, D5) y los seguimientos. |
| `CLAUDE.md` raíz | Párrafo de 3-5 líneas «Borrado de cuenta y release nativa»: el borrado es por lotes y reanudable; todo borrado de datos clínicos pasa por el wrapper con triggers; la AASA se despliega y verifica antes de firmar un build de iOS; las versiones viven en cuatro sitios. Termina en `Reference: docs/planes/prelanzamiento/arquitectura.md`. |
| Variables de entorno y docs vecinos | El proyecto no tiene `.env.example`: comprobar que el DSN y cualquier variable nueva están documentados en `docs/`, y que `docs/SETUP_*.md` no contradicen lo hecho. |
| `docs/planes/README.md` | Fila `prelanzamiento` a `✅ Cerrado`, fecha y enlace a `arquitectura.md`. Fila `rendimiento` a `🟢 Activo`. |
| `docs/planes/rendimiento/INDEX.md` · «Estado de partida» | Actualizar el HEAD y lo que este plan cambió de sus supuestos; marcar su pendiente «Cerrar el plan `prelanzamiento`». |
| Memoria del proyecto (`project_planes_prelanzamiento_rendimiento.md` y `MEMORY.md`) | Marcar `prelanzamiento` como «CERRADO <fecha>». |

## Reglas de esta sesión

- No se abre trabajo nuevo: lo que no quepa pasa a seguimientos.
- La lista «⏳ Pendiente del usuario» queda vacía o solo con seguimientos fechados.

## Fuera de alcance

- Cualquier hallazgo del plan `rendimiento`.

## Verificación

- `npm run test:convex`, tests de Karma, `npm run check:perf`.
- `mcp__planes__estado` muestra `prelanzamiento` cerrado y `rendimiento` activo, sin diagnósticos de error.

## Hecho cuando

- [ ] Toda la QA manual tiene resultado anotado.
- [ ] `arquitectura.md` y el párrafo de `CLAUDE.md` existen y sus símbolos están comprobados.
- [ ] Registro y memoria actualizados.
- [ ] Repo en verde, commit y push.
