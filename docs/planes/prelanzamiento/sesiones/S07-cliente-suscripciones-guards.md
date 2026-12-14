# S07 · Cliente: suscripciones, guards y modo

**Depende de:** —

**Decisiones que aplica:** D2.

## Objetivo

Se corrigen tres fallos del ciclo de vida que la auditoría dedujo leyendo el código: suscripciones de Convex que no
se cierran al destruir el componente, guards que deciden antes de tener usuario, y un fisio que puede arrancar en
modo paciente. Ninguno de estos archivos tiene spec hoy: cada punto se confirma primero con un test que lo reproduce.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `apps/app/src/app/core/convex/convex.service.ts` · `watchQuery` | La baja de `onUpdate` se registra en el `DestroyRef` del propio servicio (raíz) y nunca se ejecuta. Registrarla con `onCleanup` del `effect` y con el `DestroyRef` del contexto de quien llama (`inject(DestroyRef)` en contexto de inyección, o `options.injector`). Cancelar todas al cerrar sesión. `watchQuery` se usa en unos 15 archivos: el arreglo va en el servicio; revisar con `grep` las llamadas hechas fuera de contexto de inyección (p. ej. `perfil.component.ts`, `pacientes-list.component.ts`, `inicio-paciente.component.ts`). |
| `convex.service.spec.ts` (nuevo) | Con un cliente de Convex falso: `watchQuery` se da de baja al destruir el contexto que la creó y al cerrar sesión. |
| `apps/app/src/app/core/guards/onboarding.guard.ts`, `clinica-activa.guard.ts` | Angular lanza en paralelo los `canActivate` de una ruta: estos dos guards síncronos leen el estado de sesión (`sessionService.sinClinica()`, las clínicas del usuario) antes de que `AuthGuard` termine. Ambos esperan `await auth.iniciarApp()` (deduplicado) antes de decidir. Corregir el comentario que asume ejecución en serie. |
| specs de ambos guards (nuevos) | Con el usuario aún sin cargar: el usuario sin clínica acaba en `/onboarding` y el de varias clínicas sin activa en `/seleccionar-clinica`. |
| `apps/app/src/app/core/auth/services/session.service.ts` · effect `sincronizadorModo` | No actuar mientras `_usuario()` sea null: hoy fuerza `'paciente'` y borra `kengo:modo` en el primer ciclo. |
| `session.service.spec.ts` (nuevo, mínimo) | El modo guardado `fisio` sobrevive al arranque con usuario null y se mantiene al cargarse un usuario que puede alternar. |

## Reglas de esta sesión

- Si un punto no se reproduce en su test, no se «arregla»: se anota como descartado en Notas del INDEX.
- No reintroducir navegación a `/login` en servicios de datos: la deciden los guards.

## Fuera de alcance

- Splash, timeout de `cargarMiUsuario`, sesión nativa y sonda de assets (S08).

## Verificación

- `npx tsc --noEmit -p apps/app/tsconfig.app.json`, tests de Karma, `npm run check:perf`, `npx eslint` de lo tocado.
- `/verify` + Playwright (lectura): login, recarga en `/inicio` y en una ruta profunda, y perfil → inicio → perfil
  sin errores en consola.

## Hecho cuando

- [ ] Los tres puntos tienen test y están corregidos o descartados con evidencia.
- [ ] `QA:` añadido al INDEX: fisio con varias clínicas tras borrar los datos de la app (debe pedir clínica y entrar en modo fisio).
- [ ] Repo en verde, commit y push.
