# Planes multisesión

Registro de los planes de este proyecto. Los crea `/planes:multiplan`, los avanza `/planes:sesion <slug>` y `/planes:multiplan estado`
resume su situación. Cada plan vive en `docs/planes/<slug>/` (`INDEX.md` + `sesiones/`) y su INDEX es la única
memoria entre sesiones; aquí solo hay una fila por plan.

| Slug           | Plan                                                             | Estado                                                        | Abierto    | Cerrado | Referencia final |
| -------------- | ---------------------------------------------------------------- | ------------------------------------------------------------- | ---------- | ------- | ---------------- |
| seguridad      | [Seguridad del backend](seguridad/INDEX.md)                      | ✅ Cerrado                                                    | 2026-12-14 | 2026-12-14 | [arquitectura.md](seguridad/arquitectura.md) |
| prelanzamiento | [Prelanzamiento: robustez y release](prelanzamiento/INDEX.md)    | ✅ Cerrado                                                    | 2026-12-14 | 2026-12-14 | [arquitectura.md](prelanzamiento/arquitectura.md) |
| rendimiento    | [Rendimiento y endurecimiento](rendimiento/INDEX.md)             | 🟢 Activo                                                     | 2026-12-14 |         |                  |
| mantenimiento  | [Dependencias, entorno, calidad y entrega](mantenimiento/INDEX.md) | ✅ Cerrado                                                  | 2026-12-30 | 2026-12-30 | [arquitectura.md](mantenimiento/arquitectura.md) |

Estados: `🟢 Activo` (lo continúa `/planes:sesion` sin argumento) · `⏸ Aparcado · YYYY-MM-DD <motivo>` · `✅ Cerrado`
(la columna «Referencia final» enlaza su `arquitectura.md`).

Reglas: una fila por plan; solo cambian Estado, Cerrado y Referencia final. Nada de resúmenes de progreso: eso está
en cada INDEX.
