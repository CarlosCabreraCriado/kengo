# S07 · Cierre del plan

**Depende de:** S01–S06

**Decisiones que aplica:** D4.

## Objetivo

Se recoge la QA manual acumulada, se documentan las reglas de autorización que deja el plan para que el código nuevo
las siga, y el plan se marca cerrado. `prelanzamiento` pasa a activo.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| «⏳ Pendiente del usuario» del INDEX | Presentar al usuario todos los `QA:` sin marcar y registrar el resultado. Lo que falle se arregla aquí si es pequeño o pasa a seguimiento con fecha. |
| `docs/planes/seguridad/arquitectura.md` (nuevo) | Desde la plantilla de arquitectura de `/planes:multiplan`, con símbolos comprobados contra el HEAD de cierre: cómo se autentica `convex-set-password`; `esPacientePuro` y vigencia de enlaces (30 días / 10 usos); permisos de revinculación (`relinkGrants`); qué puede y qué no puede hacer `updatePatient`; política de email; `clinicIdsPermitidas` y proyecciones por puesto; cómo escribir un test con el arnés (`crearT`, `comoUsuario`) y registrar un componente nuevo. Incluye la QA realizada, los riesgos aceptados (D8, D11) y los seguimientos. |
| `CLAUDE.md` raíz | Párrafo de 3-5 líneas «Seguridad y tests de backend»: toda función pública que reciba un id valida acceso con los `assertCanAccess*`; cada regla de autorización tiene test en `npm run test:convex`; los enlaces mágicos son solo para pacientes puros; `convex-set-password` exige sesión. Termina en `Reference: docs/planes/seguridad/arquitectura.md`. Añadir `npm run test:convex` a «Code Quality Verification». |
| Variables de entorno y docs vecinos | El proyecto no tiene `.env.example`: revisar que ninguna sesión haya introducido una variable nueva sin documentar en `docs/`. |
| `docs/planes/README.md` | Fila `seguridad` a `✅ Cerrado`, fecha y enlace a `arquitectura.md`. Fila `prelanzamiento` a `🟢 Activo`. |
| `docs/planes/prelanzamiento/INDEX.md` · «Estado de partida» | Actualizar el HEAD y lo que este plan cambió de sus supuestos; marcar su pendiente «Cerrar el plan `seguridad`». |
| Memoria del proyecto (`project_planes_prelanzamiento_rendimiento.md` y `MEMORY.md`) | Marcar `seguridad` como «CERRADO <fecha>». |

## Reglas de esta sesión

- No se abre trabajo nuevo: lo que no quepa pasa a seguimientos.
- La lista «⏳ Pendiente del usuario» queda vacía o solo con seguimientos fechados.

## Fuera de alcance

- Cualquier hallazgo de `prelanzamiento` o `rendimiento`.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`.
- `mcp__planes__estado` muestra `seguridad` cerrado y `prelanzamiento` activo, sin diagnósticos de error.

## Hecho cuando

- [ ] Toda la QA manual tiene resultado anotado.
- [ ] `arquitectura.md` y el párrafo de `CLAUDE.md` existen y sus símbolos están comprobados.
- [ ] Registro y memoria actualizados.
- [ ] Repo en verde, commit y push.
