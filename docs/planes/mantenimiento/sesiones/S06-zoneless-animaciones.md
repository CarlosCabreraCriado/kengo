# S06 · Zoneless y fin de @angular/animations

**Depende de:** S05

**Decisiones que aplica:** D10, D12, D13.

**Decisiones a confirmar:** D10 (⬜ Por defecto) — se confirma con AskUserQuestion con la medida real. D13 (⬜ Por
defecto) — número de la release nativa.

## Objetivo

La app deja de cargar `zone.js` (34 KB, 12 KB comprimido, en el arranque) y de recalcular la interfaz con cada evento
o temporizador. La landing ya funciona así y los 167 componentes son OnPush. Se retira también `@angular/animations`,
obsoleto desde Angular 20.2.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| Medida previa | Bundle inicial y ciclos de render en la sesión de ejercicios y el chat, con y sin `zone.js`. Con eso se confirma D10. |
| `apps/app/src/app/app.config.ts` | `provideZonelessChangeDetection()` en lugar de `provideZoneChangeDetection`; fuera `provideAnimationsAsync()` (el CDK no lo necesita). |
| `apps/app/project.json` · `polyfills` | Fuera `zone.js` y `zone.js/testing`; quitar el paquete de `package.json` si nadie más lo pide. |
| `NgZone` en `app.component.ts`, `convex.service.ts`, `back-button`, `app-lifecycle`, `keyboard`, `network`, `route-reuse-strategy.ts` y `ui-v2/stepper` | `ngZone.run` y `runOutsideAngular` sobran: retirarlos comprobando que lo que cambian son signals. |
| `setTimeout`/`setInterval` y listeners nativos (63 usos) | Buscar estado de plantilla en propiedades normales, modificado fuera de un evento de la plantilla: pasarlo a signal. |
| `realizar-plan.animations.ts` y los 6 componentes que lo importan | `realizar-plan` (`[@slide]` y `@fade`), `feedback-global-form`, `feedback-detallado-form`, `descanso-proximo` y `feedback-ejercicio` (`@checkmark`), `sesion-completada` (`@celebrate`, `@slideUp`): `animate.enter`/`animate.leave` con CSS, misma duración y curva, respetando `prefers-reduced-motion`. `[@slide]` depende de si se avanza o se retrocede. Borrar `pulseAnimation` y `staggerAnimation`, sin uso. |
| `apps/app/CLAUDE.md` | Regla: el estado que lee una plantilla vive en signals; sin `NgZone` ni `@angular/animations`. |
| Release nativa (D12, D13) | Con lo demás en verde: versión y build nuevos en `package.json`, los tres environments, pbxproj y `build.gradle`; `pnpm run cap:sync` versionado; `docs/CHECKLIST_ENVIO_STORES.md` con esa versión. |

## Reglas de esta sesión

- Tres commits: animaciones, zoneless y versión nativa, para poder revertir uno sin el otro.
- Una pantalla que deja de refrescarse se arregla con signals, no con `detectChanges()`.
- La animación de avance de la sesión se ve igual que antes en móvil.

## Fuera de alcance

- Rediseñar animaciones o pantallas.
- Publicar la versión nativa: el Archive y el AAB los hace el usuario.

## Verificación

- `pnpm run check`, bundle inicial antes y después, y `build:native`.
- Playwright (lectura) en móvil: inicio, pacientes, ficha, ejercicios, mensajes, perfil y diálogos; botón atrás, teclado simulado, aviso sin conexión y datos de Convex que se refrescan solos.
- Chrome 99: `animate.enter` se compila a clases CSS; las `@keyframes` usadas existen en esa versión.

## Hecho cuando

- [ ] D10 confirmada o superada en el INDEX, con las cifras en Notas.
- [ ] Sin `zone.js` ni `@angular/animations` en el bundle y presupuesto ajustado a la baja.
- [ ] `QA:` añadido al INDEX: en un dispositivo, sesión de ejercicios completa (transiciones, temporizador en segundo plano, feedback, pantalla final), push con la app abierta, botón atrás de Android y teclado.
- [ ] Commit de la versión etiquetado `nativo-<versión>-<build>` y subido; compila sin firmar en iOS y Android; pendiente para el usuario: Archive y AAB desde esa etiqueta e instalar el build → S07.
- [ ] Repo en verde, commit y push.
