# S01 · Chat paginado

**Depende de:** —

**Decisiones que aplica:** D3.

**Requiere de otros planes:** arnés de tests de `seguridad` S01.

**Decisiones a confirmar:** D4 (⬜ Por defecto) — se confirma con AskUserQuestion antes de implementar.

## Objetivo

Abrir una conversación deja de descargar y pintar todo su historial, y marcar como leído deja de leer todos los
mensajes. Hoy cada `readAt` reenvía la lista entera a los dos participantes.

## Mapeo a archivos del repo

| Archivo · símbolo | Trabajo |
| --- | --- |
| `convex/conversations/queries.ts` · `listMessages` | Se mantiene para los clientes publicados, pero acotada a los últimos 200 mensajes (`.order("desc").take(200)` y devolver en el orden actual). |
| mismo archivo · `listMessagesPaginated` (nueva) | `paginationOptsValidator`, orden descendente, misma autorización de participante que `listMessages`. |
| `convex/conversations/mutations.ts` · `markAsRead` | Leer solo los no leídos del otro participante mediante un índice nuevo `by_conversationId_readAt` en `convex/schema.ts` (tabla de mensajes), en lugar de todo el hilo. |
| `apps/app/src/app/features/mensajes/components/chat-thread/chat-thread.component.{ts,html}` y su servicio de datos | Consumir la query paginada: cargar la última página, «cargar anteriores» al llegar arriba conservando la posición de scroll, y mensajes nuevos en vivo. |
| `convex/**/*.vitest.ts`, spec del componente | Tests: paginación devuelve páginas consecutivas sin huecos; `markAsRead` solo toca los no leídos; un no participante es rechazado. |

## Reglas de esta sesión

- El badge de no leídos (espejo del chat no leído en Convex) debe seguir cuadrando: no cambiar cómo se calcula.
- `track` por id de mensaje, nunca por índice.

## Fuera de alcance

- Purga o archivado de conversaciones antiguas.
- Adjuntos y búsqueda en el chat.

## Verificación

- `npm run test:convex`, `npx tsc -p convex/tsconfig.json --noEmit`, tests de Karma, `/verify`.
- Playwright (lectura): abrir una conversación existente y desplazarse hacia arriba.

## Hecho cuando

- [ ] El cliente nuevo nunca pide más de una página por carga.
- [ ] `markAsRead` usa índice.
- [ ] D4 confirmada o superada en el INDEX.
- [ ] `QA:` añadido al INDEX: chat entre dos dispositivos, con envío, lectura y badge.
- [ ] Desplegado en Convex; repo en verde, commit y push.
