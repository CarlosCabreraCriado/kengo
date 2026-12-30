# Correcciones del snapshot base · 2026-12-30

Resultado de corregir los hallazgos de [`2026-12-30-base.md`](2026-12-30-base.md) en la rama `fix/hallazgos-snapshot`. La web todavía no está publicada: todo se ha medido con el build local. La consulta nueva del catálogo sí está desplegada en Convex.

- **Antes y después enfrentados**: `screenshots/2026-12-30-correcciones/comparacion-con-2026-12-30-base.html`. Git la ignora: solo existe en este equipo.
- **Métricas**: las tablas del final y, en bruto, `2026-12-30-correcciones.json`.

## Objetivos

| Móvil con 4G floja, build local | Base | Ahora | Objetivo |
|---|---:|---:|---:|
| Catálogo de ejercicios: listo | 6,0 s | **3,9 s** | ≤ 4,5 s |
| Saltos (CLS): ficha de paciente | 0,469 | **0,000** | < 0,1 |
| Saltos (CLS): inicio del paciente | 0,443 | **0,003** | < 0,1 |
| Saltos (CLS): inicio del fisio | 0,403 | **0,000** | < 0,1 |
| Consultas repetidas al volver, fisio / paciente | 5 / 2 | **0 / 0** | 0 |
| `main.js` transferido | 236 KB | **198 KB** | ≤ 200 KB |
| Menú del fisio antes del login | unos 0,6 s | **nunca** | nunca |

El catálogo recibe 55 KB de datos en vez de 408. Llegar a él desde «Pacientes» baja de 2,8 a 0,9 s.

## Estado de los hallazgos

| | Hallazgo | Estado |
|---:|---|---|
| 1 | Catálogo lento | Corregido: el servidor filtra, ordena y pagina (D9 del plan `rendimiento`) |
| 2 | Tres pantallas que saltan | Corregido |
| 3 | Menú del fisio antes del login | Corregido |
| 4 | Compresión corta | Corregido: brotli al máximo en el build |
| 5 | Consultas repetidas | Corregido |
| 6 | Zona horaria en cada carga | Corregido: solo se envía si cambia |
| 7 | Logo roto en «¿Dónde trabajas hoy?» | Corregido |
| 8 | Mensaje al buscar un paciente que no existe | Corregido: «Sin coincidencias» |
| 9 | Menú en `/invitacion` | Corregido |
| 10 | «1 ejercicio seleccionados» | Corregido |
| 11 | `robots.txt` de la app | Corregido |
| 12 | `health.txt` da 404 | **Pendiente**: hay que subir el archivo a R2 (`docs/INFRAESTRUCTURA_RED.md`) |
| 13 | Accesibilidad de la portada | Corregidos los títulos y los textos. Queda el blanco sobre coral de los botones, y el zoom de la app no se cambia: las dos cosas, por decisión de producto |

## Datos que parecen peores y no lo son

- **El login baja de 89 a 68 en Lighthouse (móvil)** y su primer pintado pasa de 2,1 a 2,8 s. Antes, lo primero que se pintaba era el menú equivocado, y contaba. Ahora es el formulario, que además entra con un fundido, y Chrome no lo cuenta hasta que llega el logo. Grabando los fotogramas, el formulario **se ve antes**: en 2,75 s frente a 3,12, y con la red de Lighthouse en 4,79 frente a 5,06. A «Sesión» del paciente le pasa lo mismo (2,6 → 3,6 s): está lista 0,3 s antes.
- **El bloqueo sale al doble en todas las pantallas**, también en la web pública, que apenas cambia. Era la carga del equipo. Midiendo las dos versiones alternadas en el inicio del fisio: 98 ms la base y 101 ahora.
- **La segunda visita parecía más lenta.** Con la misma medida alternada: 1,10 s la base y 1,05 ahora.

En escritorio hay diferencias de hasta 0,2 s en los dos sentidos. No se han medido alternadas.

## Hallazgos nuevos, sin corregir

1. **En la web publicada, el fondo de los diálogos no se desenfoca en Chrome.** Al optimizar el CSS, Tailwind deja solo `-webkit-backdrop-filter`, que Chrome ignora. Afecta a `.cdk-overlay-backdrop` y a las clases `backdrop-blur-*`; los estilos propios de cada componente no lo sufren. `apps/app/src/styles.css:932`
2. **La portada se pasa del presupuesto de JavaScript**: 370 KB frente a 350. Es un aviso, no rompe el build.
3. `/planes/:id` da un error al consultar la adherencia si el paciente ya no está en la clínica.
4. El título de `/mi-plan` queda pegado al borde superior en móvil.

## Capturas

Son 220. Frente a la base solo cambia lo descrito, más tres detalles sin importancia: algunas miniaturas de ejercicio salen más nítidas, el temporizador se captura en otro instante y hay textos movidos 1 px.

- Nuevas: página 2, filtro por categoría y favoritos del catálogo.
- Desaparece `05-invitacion-no-valida-completa`: sin el menú, la pantalla cabe entera.

Las métricas son del commit `47097a8d`. Después solo cambió el alto de un hueco reservado en la ficha (`bcb216cd`), que es el de las capturas.

## Para el próximo snapshot

- La caché de Nx mezclaba el CSS de desarrollo con el de producción: tras un `pnpm run check`, las capturas salían con el desenfoque que la web publicada no tiene. Está corregido en `nx.json`.
- Antes de dar por mala una diferencia de tiempos, medir las dos versiones alternadas: la carga del equipo cambia más que el código.
- Después de publicar, medir producción: `pnpm run snapshot <nombre> --solo=produccion`.

## Métricas completas

### Build local · carga en frío · móvil

| | FCP (ms) | LCP (ms) | Listo (ms) | CLS (peor) | Bloqueo (ms) | Peticiones | KB | KB de JS | Consultas | Repetidas | KB de Convex | Memoria (MB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| login | 2784 | 2956 | 2467 | 0,000 | 101 | 15 | 308 | 227 | 0 | 0 | 0,0 | 4,7 |
| fisio · inicio | 2472 | 3468 | 3453 | 0,000 | 149 | 23 | 366 | 241 | 12 | 0 | 38,3 | 5,8 |
| fisio · inicio (2.ª visita) | 392 | 1136 | 1181 | 0,000 | 107 | 23 | 3 | 0 | 12 | 0 | 38,3 | 5,7 |
| fisio · pacientes | 2484 | 3592 | 3903 | 0,036 | 98 | 30 | 399 | 275 | 13 | 0 | 56,0 | 6,1 |
| fisio · ficha de paciente | 2472 | 3848 | 4045 | 0,000 | 99 | 32 | 407 | 283 | 17 | 0 | 77,3 | 6,1 |
| fisio · ejercicios | 2484 | 3840 | 3889 | 0,000 | 97 | 32 | 399 | 272 | 11 | 0 | 54,8 | 6,2 |
| fisio · plan | 2464 | 3620 | 3824 | 0,009 | 100 | 34 | 406 | 276 | 10 | 0 | 49,6 | 6,1 |
| fisio · mensajes | 2464 | 3372 | 3249 | 0,000 | 96 | 19 | 361 | 236 | 8 | 0 | 37,0 | 5,3 |
| paciente · inicio | 2460 | 3808 | 3717 | 0,003 | 126 | 26 | 374 | 250 | 15 | 0 | 44,8 | 5,7 |
| paciente · inicio (2.ª visita) | 384 | 1160 | 1325 | 0,002 | 103 | 30 | 3 | 0 | 15 | 0 | 44,8 | 5,7 |
| paciente · hoy | 2476 | 3376 | 3571 | 0,000 | 91 | 32 | 397 | 266 | 8 | 0 | 29,4 | 5,4 |
| paciente · sesión | 3552 | 3556 | 3751 | 0,004 | 94 | 28 | 381 | 253 | 7 | 0 | 37,9 | 5,1 |
| web · portada | 404 | 672 | 1572 | 0,000 | 31 | 14 | 243 | 113 | 0 | 0 | 0,0 | 3,7 |

### Build local · navegación interna · móvil

| | Listo (ms) | Respuesta al clic (ms) | Bloqueo (ms) | Consultas |
|---|---:|---:|---:|---:|
| inicio → pacientes | 1090 | 24 | 0 | 5 |
| pacientes → ejercicios | 864 | 16 | 0 | 3 |
| ejercicios → clínica | 747 | 0 | 0 | 0 |
| clínica → inicio | 332 | 32 | 0 | 0 |
| inicio → pacientes (2.ª vez) | 338 | 32 | 0 | 0 |

### Build local · carga en frío · escritorio

| | FCP (ms) | LCP (ms) | Listo (ms) | CLS (peor) | Bloqueo (ms) | Peticiones | KB | KB de JS | Consultas | Repetidas | KB de Convex | Memoria (MB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| login | 260 | 260 | 377 | 0,000 | 0 | 18 | 371 | 254 | 0 | 0 | 0,0 | 4,7 |
| fisio · inicio | 592 | 840 | 851 | 0,001 | 0 | 26 | 405 | 241 | 12 | 0 | 38,3 | 5,8 |
| fisio · inicio (2.ª visita) | 76 | 576 | 687 | 0,000 | 0 | 24 | 3 | 0 | 12 | 0 | 38,3 | 5,8 |
| fisio · pacientes | 596 | 608 | 991 | 0,024 | 0 | 32 | 423 | 275 | 13 | 0 | 56,0 | 6,2 |
| fisio · ficha de paciente | 580 | 588 | 1026 | 0,000 | 0 | 38 | 441 | 293 | 17 | 0 | 77,3 | 6,6 |
| fisio · ejercicios | 592 | 608 | 929 | 0,000 | 0 | 56 | 461 | 272 | 11 | 0 | 54,8 | 6,4 |
| fisio · plan | 584 | 596 | 932 | 0,003 | 0 | 38 | 432 | 276 | 10 | 0 | 49,6 | 6,2 |
| fisio · mensajes | 600 | 616 | 919 | 0,000 | 0 | 25 | 388 | 240 | 8 | 0 | 37,0 | 5,5 |
| paciente · inicio | 576 | 768 | 932 | 0,000 | 0 | 33 | 430 | 250 | 15 | 0 | 44,8 | 5,8 |
| paciente · inicio (2.ª visita) | 68 | 576 | 794 | 0,000 | 0 | 31 | 4 | 0 | 15 | 0 | 44,8 | 5,7 |
| paciente · hoy | 576 | 588 | 927 | 0,000 | 0 | 34 | 419 | 266 | 8 | 0 | 29,4 | 5,5 |
| paciente · sesión | 600 | 772 | 1013 | 0,012 | 0 | 28 | 377 | 253 | 7 | 0 | 37,9 | 5,0 |
| web · portada | 60 | 60 | 36 | 0,000 | 0 | 17 | 306 | 113 | 0 | 0 | 0,0 | 3,6 |

### Build local · navegación interna · escritorio

| | Listo (ms) | Respuesta al clic (ms) | Bloqueo (ms) | Consultas |
|---|---:|---:|---:|---:|
| inicio → pacientes | 348 | 16 | 0 | 5 |
| pacientes → ejercicios | 380 | 24 | 0 | 3 |
| ejercicios → clínica | 282 | 16 | 0 | 0 |
| clínica → inicio | 309 | 24 | 0 | 0 |
| inicio → pacientes (2.ª vez) | 309 | 24 | 0 | 0 |

### Lighthouse · móvil

| | Rendimiento | Accesibilidad | Buenas prácticas | SEO | FCP (ms) | LCP (ms) | TBT (ms) | CLS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| login | 68 | 94 | 96 | 100 | 5394 | 5595 | 0 | 0,000 |
| portada | 100 | 97 | 100 | 100 | 818 | 1530 | 8 | 0,021 |

### Lighthouse · escritorio

| | Rendimiento | Accesibilidad | Buenas prácticas | SEO | FCP (ms) | LCP (ms) | TBT (ms) | CLS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| login | 100 | 94 | 96 | 100 | 146 | 290 | 0 | 0,000 |
| portada | 100 | 97 | 100 | 100 | 51 | 51 | 0 | 0,000 |

### Tamaño de los builds

| | Archivos | KB | KB gzip | KB brotli |
|---|---:|---:|---:|---:|
| app · JS inicial | 1 | 806,5 | 229,9 | 193,4 |
| app · CSS inicial | 1 | 58,2 | 10,6 | 9,0 |
| app · todo el JS | 125 | 2831,5 | 846,1 | 730,4 |
| landing · JS inicial | 1 | 315,1 | 99,0 | 86,5 |
| landing · CSS inicial | 1 | 45,8 | 8,6 | 7,4 |
| landing · todo el JS | 20 | 543,5 | 172,3 | 149,3 |
