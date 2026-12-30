# Mantenimiento · Historial

## Pendientes resueltos

- [x] QA: la app y la landing con las dependencias nuevas (login, página legal, fuentes e iconos, service worker en estado normal) — verificado por Claude (Playwright sobre el build de producción en local) (S01)
- [x] Archive y AAB de 1.2.3 (10): descartados por el usuario el 2026-12-30; la release nativa sale con versión nueva (D12). No se crea la etiqueta `nativo-1.2.3-10` (S01)

## S01

- **Producción**: desplegado en dos pasos (`4056e805` y `bd4a4d4d`), con los tres servicios de Railway y el CI en verde. En `/login`, el JS y CSS iniciales pasan de 177 a 52 KB transferidos.
- **`ws`**: `convex@1.40.0` y `@module-federation/dts-plugin` la fijan en una 8.x exacta con avisos abiertos, así que va por `overrides`. `parse5`, `source-map-js` y `proxy-addr` se subieron solo en el lockfile.
- **Edad mínima de pnpm**: al pedir una versión publicada hace menos de un día, `pnpm install` añade por su cuenta `minimumReleaseAgeExclude` a `pnpm-workspace.yaml`. Se descartó y se bajó `@aws-sdk/client-s3` a 3.1198.0. Revisar ese archivo tras cada subida.
- **`swc`**: ya no se declara, pero sigue instalado como peer automático de Nx; su `override` y su `allowBuilds` se conservan.
- **Privacidad en iOS**: sin `@capacitor/filesystem` ningún plugin lee fechas de ficheros, y `FileTimestamp` sale de `PrivacyInfo.xcprivacy`.
- **Cámara en iOS**: el parche del plugin sube su librería nativa de la 1.0.4 a la 2.0.2; es lo primero que conviene probar en dispositivo.
- **Bundles**: la app pasa de 898,71 a 902,96 KB y la landing de 348,75 a 353,01 KB, ambas por el framework.
