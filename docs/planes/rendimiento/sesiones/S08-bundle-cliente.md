# S08 · Bundle y render del cliente

**Depende de:** —

**Decisiones que aplica:** D3.

**Decisiones a confirmar:** D6 (⬜ Por defecto) — se confirma con AskUserQuestion con la medida real.

## Objetivo

El JavaScript que se analiza al arrancar baja de forma medible en móviles de gama baja, y se cierran los detalles de
render y de actualización de la web que encontró la auditoría.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `apps/app/src/app/app.component.ts` · imports desde `./shared/ui-v2` | Medir primero (`npm run build` y tamaños de los chunks iniciales). Importar por ruta directa solo los componentes que usa el shell, para que el resto de `ui2-*` y `@angular/forms` salgan del chunk inicial. Repetir en cualquier otro archivo eager que importe del barrel (`app.config.ts`, layout raíz). |
| `apps/app/project.json` · `budgets` | D6: ajustar aviso y error del bundle inicial a la medida obtenida. |
| `apps/app/src/index.html` | `preconnect` a `convex.kengoapp.com` y `backend.kengoapp.com`. |
| `apps/app/src/app/app.config.ts` | `provideZoneChangeDetection({ eventCoalescing: true })`. |
| `app.component.ts`, `sesion-completada`, `feedback-ejercicio`, `image-upload`, `selector-paciente`, `video-ejercicio` | Pasar a `ChangeDetectionStrategy.OnPush`, convirtiendo a signals el estado que lo necesite. Uno a uno, comprobando cada pantalla. |
| `features/clinica/components/crear-clinica-dialog` y `editar-clinica-dialog` · `getNewImagePreviewUrl` | La plantilla crea un `URL.createObjectURL` en cada ciclo: sustituir por un `computed` que asocie cada `File` a su URL y la revoque al cambiar o al destruir. |
| `apps/app/ngsw-config.json` y un servicio de actualización (nuevo) | Usar `SwUpdate` (`VERSION_READY`) para avisar con un toast «Hay una versión nueva» y recargar; pasar los chunks lazy de `prefetch` a `lazy`. Solo web: en nativo el service worker está desactivado. |
| `e2e/auth.setup.ts` | Los selectores `input[formcontrolname=…]` ya no existen (el control está en `<ui2-input>`): usar `getByLabel` o `data-testid`, y `waitForURL(/\/inicio/)`. |

## Reglas de esta sesión

- Medir antes y después y anotar las dos cifras en Notas del INDEX (una línea).
- No eliminar la dependencia `firebase` de la raíz: es un peer dep necesario para el bundle de mensajería web.
- OnPush: si una pantalla deja de refrescarse, se arregla el estado, no se revierte la estrategia.
- Si no cabe todo, se entrega primero el bundle con su presupuesto y el e2e; los componentes a OnPush que falten se anotan en Notas del INDEX para terminarlos antes de S10.

## Fuera de alcance

- Virtual scroll y rediseños.
- Hoja de estilos global.

## Verificación

- `npm run build` y `npm run build:native` sin superar los presupuestos nuevos.
- `npx tsc --noEmit -p apps/app/tsconfig.app.json`, tests de Karma, `npm run check:perf`, `npm run e2e:setup` (el login de e2e vuelve a funcionar; solo inicia sesión, no escribe datos).
- Playwright (lectura): recorrido por las pantallas pasadas a OnPush que no requieran escribir.

## Hecho cuando

- [ ] El chunk inicial baja respecto a la medida de partida y el presupuesto lo protege.
- [ ] D6 confirmada o superada en el INDEX.
- [ ] `QA:` añadido al INDEX: sesión de ejercicios completa (vídeo, feedback, pantalla final) y subida de imagen en un dispositivo.
- [ ] Repo en verde, commit y push.
