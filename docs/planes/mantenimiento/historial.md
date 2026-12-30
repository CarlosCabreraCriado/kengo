# Mantenimiento · Historial

## Pendientes resueltos

- [x] QA: la app y la landing con las dependencias nuevas (login, página legal, fuentes e iconos, service worker en estado normal) — verificado por Claude (Playwright sobre el build de producción en local) (S01)
- [x] Archive y AAB de 1.2.3 (10): descartados por el usuario el 2026-12-30; la release nativa sale con versión nueva (D12). No se crea la etiqueta `nativo-1.2.3-10` (S01)
- [x] QA: los elementos corregidos por accesibilidad (línea de tiempo, tirador del panel, aviso de salida, subida de imagen, email del PDF) se alcanzan y se activan con el teclado, y recorrido de lectura del panel del fisio — verificado por Claude (Playwright en local; los de la sesión del paciente, montados sueltos para no escribir en producción) (S02)
- [x] Exportación de Convex hecha por el usuario el 2026-12-30: `backups/kengo-prod-pre-better-auth-1.6.zip`; ZIP íntegro, con las cuentas, contraseñas y sesiones de better-auth. Si S03 se retrasa, repetirla (S02)
- [x] `RAILWAY_TOKEN` renovado por el usuario el 2026-12-30 y probado a mano: el workflow «Redeploy semanal Convex Backend» termina en verde (run 52753199527) y el backend responde (S02)
- [x] Convex desplegado por el usuario el 2026-12-30, sin borrar índices; después, login, panel del fisio, pacientes y ejercicios cargan sin errores — verificado por Claude (Playwright en local, solo lectura) (S02)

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
