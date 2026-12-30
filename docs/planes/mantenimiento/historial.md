# Mantenimiento · Historial

## Pendientes resueltos

- [x] QA: la app y la landing con las dependencias nuevas (login, página legal, fuentes e iconos, service worker en estado normal) — verificado por Claude (Playwright sobre el build de producción en local) (S01)
- [x] Archive y AAB de 1.2.3 (10): descartados por el usuario el 2026-12-30; la release nativa sale con versión nueva (D12). No se crea la etiqueta `nativo-1.2.3-10` (S01)
- [x] QA: los elementos corregidos por accesibilidad (línea de tiempo, tirador del panel, aviso de salida, subida de imagen, email del PDF) se alcanzan y se activan con el teclado, y recorrido de lectura del panel del fisio — verificado por Claude (Playwright en local; los de la sesión del paciente, montados sueltos para no escribir en producción) (S02)
- [x] Exportación de Convex hecha por el usuario el 2026-12-30: `backups/kengo-prod-pre-better-auth-1.6.zip`; ZIP íntegro, con las cuentas, contraseñas y sesiones de better-auth. Si S03 se retrasa, repetirla (S02)
- [x] `RAILWAY_TOKEN` renovado por el usuario el 2026-12-30 y probado a mano: el workflow «Redeploy semanal Convex Backend» termina en verde (run 52753199527) y el backend responde (S02)
- [x] Convex desplegado por el usuario el 2026-12-30, sin borrar índices; después, login, panel del fisio, pacientes y ejercicios cargan sin errores — verificado por Claude (Playwright en local, solo lectura) (S02)
- [x] Fase 1 de S03 desplegada y migración `marcarEmailsVerificados` aplicada por el usuario el 2026-12-30: 482 revisados, 20 marcados y simulación final a 0 (S03)
- [x] Fase 2 de S03 (better-auth 1.6.35) desplegada por el usuario el 2026-12-30 (S03)
- [x] QA: en producción, con la web anterior y con la nueva, login del fisio, sesión abierta antes de los dos despliegues que sigue viva al recargar y URL de subida a R2 firmada — verificado por Claude (Playwright, solo lectura) (S03)
- [x] QA: `master` y la rama con Angular 22 se ven iguales, píxel a píxel, en 42 capturas de la app y 16 de la landing, sin errores nuevos de consola; un toast sigue por encima de un diálogo abierto — verificado por Claude (Playwright sobre los builds de producción en local, solo lectura) (S04)
- [x] QA: en un Chromium 99 real, la rama arranca, inicia sesión, recorre nueve pantallas, abre un diálogo y carga todos sus chunks igual que `master` — verificado por Claude (Playwright) (S04)
- [x] QA de la rama `chore/angular-22` con dos cuentas y dos clínicas de prueba en producción: registro, crear clínica con logo recortado, alta de paciente, enlace mágico y primera contraseña, crear y editar un plan arrastrando (ratón y dedo), detalle y PDF, sesión guiada completa con reanudación, temporizador y feedback, foto de perfil, chat en vivo, cambio de clínica y borrado de cuenta — verificado por Claude (Playwright; fisio en Chromium, paciente en WebKit móvil) (S04)
- [x] QA: el aviso «Hay una versión nueva» sale al pasar de `master` a la rama y «Actualizar» carga Angular 22 sin perder la sesión — verificado por Claude (Playwright con el service worker real y un despliegue simulado en local) (S04)
- [x] PR #3 fusionado en `master` por Claude, a petición del usuario, el 2026-12-30 (`38e58362`). App, landing y media desplegadas y CI en verde; en producción, Angular 22.3.4, con login, seis pantallas del fisio y la landing sin errores — verificado por Claude (Playwright, solo lectura). Para volver atrás: revertir ese merge (S04)
- [x] Builder del servicio `kengo` en Railway, de Nixpacks a Railpack: cambiado por Claude con la CLI, a petición del usuario, el 2026-12-30. El panel ya enseñaba Railpack porque pinta el valor de `railway.toml`; el guardado se ve con `railway environment config --json`. Los tres servicios lo tienen ya guardado y el fichero no impone nada más, así que no hace falta después del 2027-01-01 (S02)
- [x] QA: sin `zone.js`, once pantallas del fisio en móvil (inicio, pacientes, ficha, ejercicios, detalle, rutinas, mensajes, hilo, clínica, perfil y diálogo legal), aviso de sin conexión y datos de Convex que se pintan solos, con Angular buscando cada segundo enlaces desfasados; también en Chromium 99 — verificado por Claude (Playwright, solo lectura, con toda escritura a Convex bloqueada) (S06)
- [x] QA: con el puente de Android simulado, teclado, enlace profundo, botón atrás (volver, cerrar diálogo y minimizar), pérdida de red, notificación con la app abierta y vuelta de segundo plano, en Chromium actual y en el 99 — verificado por Claude (Playwright; falta el dispositivo) (S06)
- [x] QA: las animaciones de la sesión son las de antes (mismos elementos, duraciones, curvas y sentido) y no hay ninguna con `prefers-reduced-motion`; recorte de imagen y giro; asistente de registro — verificado por Claude (Playwright con la sesión montada suelta y un Convex falso, para no escribir en producción) (S06)
- [x] QA: con la app publicada en las tiendas (cliente 1.5.3), sin actualizarla: login, sesión que ya estaba abierta y paciente con contraseña y email verificado que entra por su QR y la conserva — probado por el usuario, comunicado el 2026-12-30 (S03)
- [x] QA: caché de los 137 archivos web del build de la app: 122 con hash, un año e `immutable`; HTML, manifest, `ngsw.json` y workers, siempre revalidados — verificado por Claude (`server.js` en local, petición a cada archivo) (S07)

## S01

- **Producción**: desplegado en dos pasos (`4056e805` y `bd4a4d4d`), con los tres servicios de Railway y el CI en verde. En `/login`, el JS y CSS iniciales pasan de 177 a 52 KB transferidos.
- **`ws`**: `convex@1.40.0` y `@module-federation/dts-plugin` la fijan en una 8.x exacta con avisos abiertos, así que va por `overrides`. `parse5`, `source-map-js` y `proxy-addr` se subieron solo en el lockfile.
- **Edad mínima de pnpm**: al pedir una versión publicada hace menos de un día, `pnpm install` añade por su cuenta `minimumReleaseAgeExclude` a `pnpm-workspace.yaml`. Se descartó y se bajó `@aws-sdk/client-s3` a 3.1198.0. Revisar ese archivo tras cada subida.
- **`swc`**: ya no se declara, pero sigue instalado como peer automático de Nx; su `override` y su `allowBuilds` se conservan.
- **Privacidad en iOS**: sin `@capacitor/filesystem` ningún plugin lee fechas de ficheros, y `FileTimestamp` sale de `PrivacyInfo.xcprivacy`.
- **Cámara en iOS**: el parche del plugin sube su librería nativa de la 1.0.4 a la 2.0.2; es lo primero que conviene probar en dispositivo.
- **Bundles**: la app pasa de 898,71 a 902,96 KB y la landing de 348,75 a 353,01 KB, ambas por el framework.

## S02

- **Formato**: Prettier no toca `docs/**` (alinear las tablas las encarece en cada lectura y varias se copian a las tiendas), `diseño/**` ni `.well-known`. Se comparó cada archivo con su versión anterior: el árbol de los 399 TS y JS es idéntico, y en HTML y CSS solo cambian espacios, comillas y ceros finales.
- **Convex**: el tipado deja el JavaScript igual salvo dos expresiones equivalentes, en `pdf/actions.ts` y `plans/queries.ts`.
- **`perfil`**: la vista previa del avatar no liberaba su URL temporal; ahora sí, al cambiarla y al salir.
- **CI**: los comandos del workflow se probaron en un clon limpio con `CI=true`, en verde y con un error de lint a propósito en la app y en Convex. En GitHub, verde en `master` (`f50cc8dd`) y rojo solo en el trabajo de lint en la PR de prueba #2, ya cerrada y sin rama.
- **Prettier no siempre converge a la primera**: tras un `--write` masivo, pasar `format:check` y repetir si queda algún archivo.
- **Primer deploy de Convex con pnpm**: falló al empaquetar, sin llegar al servidor. El CLI recorre también `convex/node_modules` y pnpm había apartado ahí las carpetas de npm (`.ignored_convex`, `esbuild`, `@esbuild`). Los paquetes de pnpm son enlaces y no los sigue. Si vuelve a salir «Could not resolve» con rutas de `convex/node_modules/`, buscar carpetas reales ahí.

## S03

- **Quién sigue sin verificar**: 73 cuentas sin ninguna prueba de su email. La 1.6 solo afecta a quien entra por enlace mágico, y tienen uno activo 16 (15 pacientes y 1 sin clínica); al usarlo pierden la contraseña y crean otra. El personal de clínica no tiene enlaces. Hay 1 paciente con un email en `users` distinto al de su cuenta: no se tocó.
- **`onUpdate` no existía**: la sincronización solo ocurre en `onCreate`, y solo podía degradar el email al revincular una fila `pending-*`.
- **Límite de peticiones**: probado en modo producción con seis usuarios distintos y un `x-forwarded-for` de varias IP: sin `x-real-ip`, los tres últimos reciben 429.
- **Guía de migración**: la página de la 0.12 ya redirige a la de la 0.13 con better-auth 1.7. Los cambios se sacaron comparando el código de los paquetes.
- **Compatibilidad**: `authDatosPrevios.vitest.ts` guarda una sesión, un hash y una clave de firma escritos por la 1.5.3, y `authApps.vitest.ts` una copia del lector de cookies de las apps instaladas. No se regeneran al actualizar.
- **Tamaño**: `http.ts` empaquetado pasa de 1.449 a 1.642 KB; vigilar la memoria del backend si vuelve a crecer.
- **Vuelta atrás**: el último commit con la 1.5.3 es `ffe71e8a` (fase 1).
- **Avisos**: `pnpm audit --prod` pasa de 62 a 8, ninguno alto ni crítico, con 5 ignorados. Activar un login social exige antes la 1.7 (`GHSA-965c-763c-88jm`).

## S04

- **Diálogos**: desde la 21, el CDK los pinta en el «top layer» del navegador, por encima de los toasts y de `connection-error`. Se desactiva con `OVERLAY_DEFAULT_CONFIG` (`usePopover: false`) en `app.config.ts`.
- **Tamaño**: con Angular 21, la app pasó a 911 KB y la landing a 359 KB; el resto llega con la 22. La landing sigue en aviso (límite de 350 KB, error en 450).
- **`nx migrate` con un agente**: Nx 24 creó por su cuenta un commit con todo el árbol, incluido un documento sin versionar. No llegó a subirse y se deshizo. Se lanza con `--no-agentic --create-commits=false`.
- **Migraciones descartadas**: ESLint 10, configuración plana y narrowing estricto de `?.` (apagaba diagnósticos). La de `?.` en plantillas no encontró nada que cambiar en 200 plantillas.
- **Tests**: con OnPush por defecto, el anfitrión de `input.component.spec.ts` pasa a signals; las aserciones no cambian.
- **Lockfile**: resuelto partiendo del de `master`. La primera resolución dejaba dos copias de `better-auth`, una con `vitest` como dependencia de producción: 29 avisos, 4 críticos. Con la definitiva, los de `master` (8) y las dependencias de Convex intactas.
- **pnpm 12**: el lector de Nx 24 ya entiende su lockfile (probado en una copia aparte). El salto no se ha hecho.
- **Previo, no es de la rama**: en móvil, volver a `/ejercicios` desde un ejercicio lleva la lista arriba del todo; pasa igual en `master`.
- **Datos de prueba**: las dos cuentas se borraron desde la app, con sus clínicas, y sus dos suscripciones de Stripe quedaron canceladas, sin tarjeta. Quedan los dos clientes de Stripe y las filas de `consents`, que no se borran nunca. Los correos fueron a `delivered+…@resend.dev`, la dirección de pruebas de Resend.
- **Previo, no es de la rama**: en el registro, el primer clic en la casilla de los términos justo después de escribir la contraseña puede perderse: al salir del campo el formulario sube 11 px entre pulsar y soltar. Pasa igual en `master`.

## S06

- **Medida de D10**: con la CPU limitada a la cuarta parte, 40 latidos del WebSocket provocaban 41 repintados en la sesión y 40 en un chat abierto; ahora, 1 y 0. 20 toques sin efecto, 60 pasos de scroll del chat y 8 s de cuenta atrás no cambian. `@angular/animations` eran otros 65,8 KB en un chunk aparte.
- **Salidas animadas**: `animate.leave` retiene al componente padre hasta que terminan las de dentro, al contrario que el motor antiguo. En la sesión solo se anima lo que se cierra por sí mismo.
- **`descanso-proximo`**: pierde su fundido propio; ya quedaba tapado por el deslizamiento de la pantalla.
- **Código sin uso**: `sesion-completada` y `feedback-ejercicio` no los monta ninguna ruta. Se migraron igual y no se han borrado.
- **Errores sueltos**: sin zona, los de temporizadores y promesas no pasan por `SentryErrorHandler`, pero Sentry los recibe por su integración global (comprobado con su SDK). No se añade `provideBrowserGlobalErrorListeners`: solo sumaría avisos inocuos de `ResizeObserver` en WebViews antiguas.
- **Lockfile**: `pnpm remove` dejaba resueltos `zone.js` y `@angular/animations` como peers opcionales; se limpió a mano y se validó con `--frozen-lockfile`.
- **Previo, no es de la sesión**: en el registro, el primer clic en «Siguiente» justo después de escribir el email se pierde, porque el formulario sube 22 px al salir del campo. Mismo origen que el de los términos (S04).
- **Previo, no es de la sesión**: en Android, el botón atrás no minimiza la app desde el inicio: `rutasRaiz` de `back-button.service.ts` tiene `/inicio`, pero la ruta real es `/inicio/fisio` y navega hacia atrás.

## S07

- **Caché de los chunks**: `HASHED_FILE` de `apps/app/server.js` solo aceptaba hashes en mayúsculas, los de Angular 20. Los de la 22 llevan minúsculas, `-` y `_`, y desde S04 118 de 122 archivos salían con un día de caché (recuento sobre el build de S06). Ninguna prueba anterior miraba esas cabeceras.
- **Cifras**: se volvió a medir `18b6897a` en una copia aparte para el antes y después de `arquitectura.md`. Los «177 → 52 KB» de S01 cuentan solo los archivos enlazados en el HTML; con todo lo que descarga el login son 1.316 → 438 KB.
- **`nativo-1.3.0-11`**: ese código compila en iOS y Android y no se ha subido a ninguna tienda.
