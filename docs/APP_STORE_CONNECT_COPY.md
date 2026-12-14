# Copy para App Store Connect — Kengo iOS

Copy listo para pegar en cada campo de App Store Connect. Idioma primario: **Español (España)**. Todos los textos respetan el límite de caracteres de Apple y la persona de marca (cálido, profesional, motivador) descrita en `docs/LANDING_PAGE_CONTENT.md`.

> Convención: en cada bloque indico **(N/MAX)** con el cómputo de caracteres. Apple cuenta espacios y emojis. Las opciones marcadas como **(recomendada)** son las que enviaría yo si no quieres pensarlo más.

---

## 1. Información de la app (App Information)

Estos campos se rellenan una sola vez por idioma y no requieren nuevo build para cambiarlos (salvo el nombre).

### 1.1 Name — el nombre público (max 30)

> Aparece bajo el icono en la home, en resultados de búsqueda y en la ficha de App Store.

- **(recomendada)** `Kengo: Fisio en casa` — **(20/30)**
- Alternativa más corta: `Kengo` — **(5/30)**
- Alternativa más descriptiva: `Kengo - Tu fisio contigo` — **(24/30)**

> Apple permite usar el subtitle (siguiente campo) para añadir descriptor. Mantener el `Name` corto y memorable funciona mejor para retención. Si optas por solo "Kengo", asegúrate de un subtitle potente.

### 1.2 Subtitle — descriptor bajo el nombre (max 30)

> Aparece bajo el nombre en la ficha de App Store. Indexable por búsqueda (igual que el nombre y los keywords). Apple lo recomienda para clarificar de qué va la app.

- **(recomendada)** `Fisioterapia personalizada` — **(26/30)**
- Alternativa orientada a pacientes: `Tu fisio, siempre contigo` — **(25/30)**
- Alternativa orientada a profesionales: `Planes de ejercicios y fisio` — **(28/30)**

### 1.3 Bundle ID

Ya configurado: `com.kengoapp.app`. No tocar.

### 1.4 Primary Language

`Spanish (Spain)`. Si en el futuro publicáis en LATAM podéis añadir locales adicionales sin necesidad de nuevo binario.

### 1.5 Category

- **Primary**: `Health & Fitness` (Salud y forma física). Encaja con el público (pacientes haciendo ejercicio guiado) y evita la fricción de la categoría Medical (review más estricta, requiere declaración HIPAA-like).
- **Secondary**: `Medical` (Medicina) — opcional. Aumenta visibilidad para búsquedas profesionales (fisios buscando software) a coste de una revisión algo más exigente. Si quieres minimizar fricción en la primera revisión, déjalo en blanco y lo añades después.

### 1.6 Content Rights

- Does your app contain, show, or access third-party content? → **No** (los vídeos de ejercicios son producción propia / con licencia de Kengo, no third-party stream).

### 1.7 Age Rating

Rellenar el cuestionario. Para Kengo lo razonable es:

| Categoría | Respuesta |
|---|---|
| Cartoon or Fantasy Violence | None |
| Realistic Violence | None |
| Sexual Content or Nudity | None |
| Profanity or Crude Humor | None |
| Alcohol, Tobacco, or Drug Use | None |
| Mature/Suggestive Themes | None |
| Horror/Fear Themes | None |
| Medical/Treatment Information | **Infrequent/Mild** (la app guía ejercicios de rehabilitación supervisados por un fisioterapeuta; no diagnostica). |
| Gambling | No |
| Unrestricted Web Access | **No** (el WebView solo carga el bundle de la app + APIs propias). |
| User-Generated Content shared with all users | **No** (la comunicación es 1:1 fisio↔paciente, no público). |

→ Rating resultante: **4+**.

---

## 2. App Privacy

App Store Connect → **App Privacy → Get Started**. Apple obliga a declarar datos antes del primer envío externo.

### 2.1 Data Types collected by Kengo

Marca **Yes, we collect data**. Luego marca:

| Categoría | Tipo | Linked to user? | Used for tracking? | Purpose |
|---|---|---|---|---|
| Contact Info | Email Address | Sí | No | App Functionality, Account Management |
| Contact Info | Name | Sí | No | App Functionality |
| Contact Info | Phone Number | Sí | No | App Functionality (`users.telefono`, opcional) |
| Contact Info | Physical Address | Sí | No | App Functionality (`users.direccion`, opcional) |
| Health & Fitness | Health (datos de ejercicio, dolor reportado, adherencia) | Sí | No | App Functionality, Product Personalization |
| Health & Fitness | Fitness | Sí | No | App Functionality |
| Financial Info | Purchase History | Sí | No | App Functionality (suscripción de clínica vía Stripe) |
| User Content | Photos or Videos | Sí | No | App Functionality (avatar del usuario) |
| User Content | Other User Content | Sí | No | App Functionality (mensajes fisio↔paciente) |
| Identifiers | User ID | Sí | No | App Functionality |
| Identifiers | Device ID | Sí | No | App Functionality (token de push, `pushTokens.deviceId`) |
| Diagnostics | Crash Data | No | No | App Functionality (Sentry) |
| Diagnostics | Other Diagnostic Data | No | No | App Functionality (Sentry: breadcrumbs y contexto del error) |

> Esta tabla y `NSPrivacyCollectedDataTypes` de
> `apps/app/ios/App/App/PrivacyInfo.xcprivacy` deben coincidir: si cambia una,
> cambia la otra. No declarar `Usage Data → Product Interaction` ni
> `Diagnostics → Performance Data`: `IS_ANALYTICS_ENABLED` está en `false` y
> Sentry no tiene tracing activado. Los diagnósticos (Sentry) se declaran **no**
> vinculados al usuario: `sendDefaultPii: false` y `beforeSend` borra
> `event.user` (`apps/app/src/app/core/telemetry/sentry.ts`).

### 2.2 Tracking

**Does your app collect data used to track the user?** → **No**.

> Kengo no usa Firebase Analytics ni ads; FCM se usa solo para push, no para tracking. `IS_ADS_ENABLED` y `IS_ANALYTICS_ENABLED` están en `false` en `GoogleService-Info.plist`.

### 2.3 Privacy Policy URL

**Required**. Necesitas tener publicada una política de privacidad accesible públicamente en HTTPS.

- **URL a declarar**: `https://www.kengoapp.com/legal/privacidad` — publicada y prerenderizada (SSG) desde `apps/landingpage`.

> Ojo con el dominio: `kengoapp.com` (apex) sirve **la app**, y `www.kengoapp.com` **la landing**. La versión canónica e indexable es la de `www`. El apex responde igualmente en `https://kengoapp.com/legal/privacidad` (ruta pública sin `AuthGuard`), pero declara `noindex` + `canonical` hacia `www`, así que la URL que hay que dar a Apple es la de `www`.

---

## 3. Promotional Text — actualizable sin nuevo build (max 170)

> Aparece en la parte superior de la descripción en la ficha de App Store. Se puede editar en cualquier momento sin necesidad de nuevo binario, ideal para anuncios temporales (campañas, novedades estacionales, descuentos).

**(recomendada)** **(154/170)**

```
Kengo conecta a fisioterapeutas y pacientes para hacer del tratamiento algo medible: planes guiados con vídeo, seguimiento del dolor y de la adherencia real.
```

Alternativa más orientada a captación (paciente final) **(168/170)**:

```
Recupérate con tu fisio guiándote desde la app: vídeos de cada ejercicio, recordatorios diarios y un canal directo con tu fisioterapeuta entre consultas.
```

Alternativa modo lanzamiento **(146/170)**:

```
Ya disponible: crea planes de rehabilitación en minutos, monitoriza la adherencia de tus pacientes y comunica progresos sin perder visitas presenciales.
```

---

## 4. Description — copy principal de la ficha (max 4000)

> Apple permite hasta 4000 caracteres. Lo óptimo está en ~1500-2500: las primeras 3-4 líneas se ven sin expandir, así que el gancho debe estar arriba.

**(recomendada)** **(2434/4000)**

```
Kengo es la plataforma de fisioterapia que mantiene a fisioterapeutas y pacientes conectados entre consultas. Crea planes de ejercicios personalizados, guía cada sesión con vídeo profesional y mide el progreso real con datos objetivos de adherencia y dolor.

Diseñada en colaboración con fisioterapeutas en activo, Kengo une lo que antes vivía en papel, WhatsApp y memoria: un plan claro para el paciente y métricas accionables para el profesional.

— PARA PACIENTES —

• Tu actividad diaria a un toque: qué ejercicios tocan hoy, cuántas series y cuánto descanso.
• Vídeo profesional de cada ejercicio para no quedarte con dudas sobre la técnica.
• Sesiones guiadas paso a paso, con contador de series y temporizador de descanso integrado.
• Registra cómo te sientes después de cada sesión: nivel de dolor, dificultad y notas para tu fisio.
• Visualiza tu progreso con rachas, sesiones completadas y evolución del dolor en el tiempo.
• Recordatorios push para no perder tu rutina sin convertirla en una obligación.

— PARA FISIOTERAPEUTAS —

• Catálogo amplio de ejercicios con vídeo, organizados por zona corporal y patología.
• Constructor visual de planes: arrastra ejercicios, asigna días de la semana, define series y repeticiones.
• Plantillas reutilizables: convierte tus planes más efectivos en rutinas listas para futuros pacientes.
• Gestión de pacientes con historial completo, código QR de invitación y modo paciente para vivir la app desde su perspectiva.
• Métricas de adherencia y evolución del dolor que sustituyen a la pregunta "¿has hecho los ejercicios?".
• Comunicación 1:1 con cada paciente desde la app — sin WhatsApp y sin perder contexto.

— PARA CLÍNICAS —

• Soporte multi-clínica: un mismo profesional puede pertenecer a varias clínicas y cambiar de contexto al instante.
• Gestión del equipo: añade fisioterapeutas y administradores con códigos de acceso seguros.
• Personalización con el logo y los colores corporativos de tu clínica.
• Suscripción por clínica, alineada con cómo factura un centro real.

— DISEÑO MOBILE-FIRST —

Kengo está diseñada para usarse desde el móvil, donde el paciente realmente hace los ejercicios. Interfaz cálida, animaciones suaves, sin jerga clínica innecesaria. Cuidamos también el modo descanso porque la recuperación lo necesita.

— PRIVACIDAD Y SEGURIDAD —

Tus datos viven cifrados en tránsito y en reposo. Cada acceso a información clínica se valida contra la membresía del usuario en la clínica activa. Nunca compartimos tus datos con terceros para publicidad ni tracking.

¿Eres fisioterapeuta y quieres probar Kengo? Regístrate y crea tu primera clínica en menos de un minuto.
¿Eres paciente? Pide a tu fisio un código de invitación para empezar.

Soporte: info@kengoapp.com
Web: https://kengoapp.com
```

> Si quieres una versión más corta (~1200 chars) para la primera build, dímelo y la recorto.

---

## 5. Keywords — palabras clave de búsqueda (max 100)

> **Reglas críticas de Apple**:
> 1. Separadas por coma **sin espacios** (`fisio,fisioterapia`, no `fisio, fisioterapia`).
> 2. **No repetir** palabras que ya aparezcan en `Name` o `Subtitle` — Apple ya las indexa, perderías slots.
> 3. **No incluir** marcas competidoras, "free", "best", "app", o términos genéricos.
> 4. Singular vs plural: Apple hace stemming parcial — incluir solo singular cuando sea ambiguo.
> 5. Acentos: Apple normaliza acentos en español, **omítelos** para ahorrar caracteres.
> 6. Usa los 100 chars completos — son slots gratis.

**(recomendada)** asumiendo `Name = "Kengo: Fisio en casa"` y `Subtitle = "Fisioterapia personalizada"` (palabras "fisio", "fisioterapia", "casa", "personalizada" ya están indexadas y no se repiten aquí) **(99/100)**:

```
rehabilitacion,ejercicios,lesion,dolor,recuperacion,rutinas,clinica,pacientes,terapia,kinesiologia
```

Variantes según subtitle elegido:

Si el subtitle es `Tu fisio, siempre contigo` (no incluye "fisioterapia") **(98/100)**:

```
fisioterapia,rehabilitacion,ejercicios,lesion,dolor,recuperacion,rutinas,clinica,pacientes,terapia
```

Si el subtitle es `Planes de ejercicios y fisio` (no incluye "rehabilitacion") **(98/100)**:

```
rehabilitacion,fisioterapia,lesion,dolor,recuperacion,rutinas,clinica,pacientes,terapia,salud
```

> Después del primer build podrás ver en App Store Connect qué keywords están convirtiendo (impresiones → descargas) e iterar sin nuevo binario.

---

## 6. URLs de contacto

| Campo | Valor sugerido | Obligatorio |
|---|---|---|
| **Support URL** | `https://www.kengoapp.com/soporte` | Sí |
| **Marketing URL** | `https://www.kengoapp.com` | No (recomendado) |
| **Privacy Policy URL** | `https://www.kengoapp.com/legal/privacidad` | Sí |

> **No usar `https://kengoapp.com/soporte`**: en el apex esa ruta existe pero es la pantalla **interna de impersonación** protegida por `SoporteGuard`, y un revisor solo vería el login. La página pública de soporte vive en la landing.

> Estas rutas ya existen y se prerenderizan a HTML estático (`apps/landingpage`, `outputMode: "static"`). Verificar tras cada deploy que devuelven el contenido correcto y no la portada — Apple rechaza tanto un 404 como una redirección a la landing genérica:
>
> ```bash
> curl -s https://www.kengoapp.com/legal/privacidad | grep -o '<title>[^<]*</title>'
> # Debe imprimir: <title>Política de privacidad · Kengo</title>
> ```

---

## 7. Copyright

Aparece en la ficha. Formato Apple-friendly:

- **(recomendada)** `© 2026 KENGO SC`
> Debe coincidir con el responsable del tratamiento que declara la política de privacidad (**KENGO SC**) y con el titular de la cuenta de desarrollador. Si no coinciden, Apple lo marca.

---

## 8. "What's New in This Version" — release notes (max 4000, por versión)

> Aparece en la pestaña "Novedades" de la ficha y en la pantalla de actualización dentro de la app. Aplica a cada versión `MARKETING_VERSION`, no a cada build TestFlight.
>
> **La salida prevista es la 1.2.3 (10)** (decisión D9 del plan `prelanzamiento`, se fija en su S11): si se confirma, cambiar el número en el texto de la 1.2.2 y reutilizarlo.

**Versión 1.2.2 — la que se envía a App Store (primera publicación desde la cuenta de KENGO S.C.) y a Play** **(1004/4000)**:

> En Play sustituye a la 1.2.1 en producción. En App Store es la primera versión que se publica (app nueva, bundle `com.kengoapp.ios`), pero el texto vale igual: el usuario de iOS solo ve "Novedades" a partir de la siguiente actualización.

```
Kengo 1.2.2 trae mejoras en las sesiones y en la creación de planes.

Novedades:
• Avisos sonoros en la cuenta atrás de cada ejercicio, al empezar y al
  terminar. No interrumpen la música que estés escuchando.
• Al ampliar el vídeo, el temporizador sigue en marcha y ves en todo
  momento cuánto queda.
• Fisioterapeutas: añade ejercicios al plan directamente desde la lista
  del catálogo.

Mejoras:
• El descanso por defecto entre series pasa a 20 segundos en todos los
  planes y rutinas.
• Al cambiar de clínica, los ejercicios que estabas preparando se quedan
  en la clínica en la que los añadiste.

Correcciones:
• Arreglado el desplazamiento y los cierres inesperados en algunos móviles
  Android.
• Los planes terminados o eliminados ya no cuentan como ejercicios
  pendientes.
• Cambiar las fechas o los ejercicios de un plan en curso conserva el
  historial de días anteriores.
• Algunos iconos se mostraban como texto.

Gracias por usar Kengo. Cuéntanos qué mejorarías en info@kengoapp.com.
```

**Versión 1.2.2 — corta para Play** (Play Console admite **máx. 500 caracteres** en "Novedades"; pegar entre las etiquetas `<es-ES>`) **(436/500)**:

```
• Avisos sonoros en la cuenta atrás y al terminar cada ejercicio, sin cortar tu música.
• El temporizador sigue en marcha con el vídeo ampliado.
• Fisios: añade ejercicios al plan desde la lista del catálogo.
• Descanso por defecto de 20 s.
• Arreglados el desplazamiento y cierres inesperados en algunos Android.
• Los planes terminados o eliminados ya no cuentan como pendientes.
• Correcciones en iconos y al editar planes en curso.
```

**Versión 1.2.1 — hotfix, publicada en Play (en iOS no salió de TestFlight)** **(629/4000)**:

> En App Store Connect la 1.2.0 nunca pasó de TestFlight: se renombra la versión a 1.2.1 y se usa este texto. En Play sí se publicó la 1.2.0, así que este texto va en "Novedades" de la nueva versión de producción.

```
Kengo 1.2.1 corrige errores y mejora la experiencia.

Novedades:
• Fisioterapeutas: copia un plan existente para crear uno nuevo, para el
  mismo paciente o para otro, sin volver a buscar los ejercicios.

Correcciones:
• El vídeo del ejercicio se abre a pantalla completa con el reproductor del
  sistema y se cierra sin problemas.
• Si te tratas en varias clínicas, tu progreso y tus sesiones se muestran en
  la clínica correcta.
• Eliminar una versión de un plan ya no oculta la versión anterior.
• Mejoras en la gestión de la suscripción de la clínica.

Gracias por usar Kengo. Cuéntanos qué mejorarías en info@kengoapp.com.
```

**Versión 1.2.0 — enviada solo a TestFlight (iOS) y publicada en Play** **(602/4000)**:

```
Kengo llega a la App Store.

• Actividad diaria: los ejercicios que te tocan hoy, de un vistazo.
• Sesiones guiadas con vídeo, contador de series y temporizador de descanso.
• Registro de dolor y notas al terminar cada sesión.
• Progreso con rachas, historial y evolución del dolor.
• Chat directo con tu fisioterapeuta.
• Para fisioterapeutas: catálogo de ejercicios, constructor de planes, rutinas
  reutilizables y seguimiento de la adherencia de cada paciente.
• Ahora puedes eliminar tu cuenta y todos tus datos desde Perfil.

Gracias por usar Kengo. Cuéntanos qué mejorarías en info@kengoapp.com.
```

**Versión 1.0.0 (primer lanzamiento)** **(326/4000)**:

```
Kengo llega a iOS.

• Vista de actividad diaria con tus ejercicios del día.
• Sesiones guiadas con vídeo, contador de series y temporizador de descanso.
• Registro de dolor y notas tras cada sesión.
• Para fisioterapeutas: catálogo de ejercicios, constructor de planes y gestión de pacientes.
• Notificaciones para no perder tu rutina.

Gracias por probar Kengo.
```

Plantilla reutilizable para futuras versiones:

```
Versión X.Y.Z

Novedades:
• [nueva funcionalidad 1]
• [nueva funcionalidad 2]

Mejoras:
• [mejora UX o rendimiento]

Correcciones:
• [bug corregido]

Gracias por usar Kengo. Tu feedback en info@kengoapp.com nos hace mejorar.
```

---

## 9. Campos específicos de TestFlight

Estos campos viven en la pestaña **TestFlight** dentro de la app, no en la ficha pública.

### 9.1 Test Information → Beta App Description (max 4000)

> Visible para testers cuando aceptan la invitación. Distinto de la `Description` pública.

**(recomendada)** **(618/4000)**:

```
Kengo es una plataforma de fisioterapia que conecta fisioterapeutas y pacientes entre consultas: planes de ejercicios personalizados con vídeo guiado, seguimiento de adherencia y registro del dolor.

Esta beta está dirigida a fisioterapeutas y pacientes que quieran probar la app antes del lanzamiento público. Tu feedback nos ayuda a pulir la experiencia antes de App Store.

Para empezar:
• Si eres fisioterapeuta: regístrate y crea tu clínica.
• Si eres paciente: usa el código de invitación que te dará tu fisio.

Cualquier problema o sugerencia: info@kengoapp.com.
```

### 9.2 Test Information → Feedback Email

`info@kengoapp.com` (o el alias real que vayáis a monitorizar). Apple muestra este email al tester para mandar feedback.

### 9.3 Test Information → Marketing URL & Privacy Policy URL

Mismas que en §6. Apple las exige también en TestFlight externo.

### 9.4 Test Information → Demo Account (imprescindible para Beta App Review externa)

> Si pides revisión externa de Apple y tu app requiere login, **debes** dar credenciales operativas. Sin esto, rechazo automático.

**Ya están creadas y verificadas en producción (2026-07-30).** Las credenciales, el texto exacto para el campo **Notes** y el inventario de los datos sembrados viven en **`docs/CUENTAS_REVISION_TIENDAS.md`**, que es el documento único para Apple y Google:

```
Modo fisioterapeuta:  review-fisio@kengoapp.com
Modo paciente:        review-paciente@kengoapp.com
```

Las contraseñas están en el gestor de contraseñas, nunca en el repositorio. Rellenar **Sign-in required** = Yes con la cuenta de fisio, que es el caso completo.

> Correcciones respecto a versiones anteriores de este documento: los emails ya no son `apple-review-*` (se unificaron para servir también a Google), y **no existe ningún código de invitación `KENGO-DEMO`** — `accessCodes.mutations.create` genera códigos aleatorios de 8 caracteres, de un solo uso y caducidad de 30 días, así que no se puede fijar uno a mano ni entregárselo a un revisor.

### 9.5 Per-build → "What to Test" (max 4000, por build)

> Cambia cada build. Apunta los flujos a probar en esta build concreta.

**Plantilla primera build**:

```
Primer build de prueba en TestFlight.

Flujos críticos a validar:
1. Registro como fisioterapeuta y creación de clínica.
2. Generación de código de invitación de paciente.
3. Registro como paciente con código.
4. Creación de un plan de ejercicios desde la cuenta fisio.
5. Visualización del plan en la cuenta paciente, modo "Mi día".
6. Realización de una sesión guiada completa (vídeo + series + descanso).
7. Registro de feedback de dolor tras la sesión.
8. Recepción de push notification (asegúrate de aceptar permisos al iniciar).
9. Pantalla de suscripción de la clínica: muestra el estado del plan y la nota
   de gestión desde la versión web (en la app no hay compra — los CTAs de pago
   están ocultos en builds nativos por política de las tiendas).

Si algo no funciona como esperas, mándanos un email a info@kengoapp.com con el flujo que probabas y, si puedes, una captura.
```

### 9.6 App Review Information → Notes (envío a App Store)

> El texto completo, en inglés y listo para pegar, vive **solo** en `docs/CUENTAS_REVISION_TIENDAS.md` §3: no se
> duplica aquí para que no diverjan. Lo que debe cubrir, y por qué:

- **Pagos (3.1.1 / 3.1.3(b))**: nada se vende en la app; la suscripción la contrata la clínica en la web con Stripe.
  La pantalla de suscripción en nativo **sí muestra importes** y el aviso «se gestiona desde la versión web», sin
  enlace (decisión D3 del plan `prelanzamiento`): las notas lo presentan como información de estado de un servicio
  multiplataforma, 3.1.3(b). Argumento completo, por si App Review pregunta: `docs/RESPUESTA_APPLE_2_1B_BUSINESS_MODEL.md` §3.
- **Borrado de cuenta (5.1.1(v))**: pestaña **Perfil → sección «Cuenta» (acordeón colapsado: hay que tocarla) →
  «Eliminar mi cuenta»**; también sin app en `https://www.kengoapp.com/eliminar-cuenta`. Pedir que no borren
  `review-fisio@kengoapp.com` (es propietaria de la clínica demo y el borrado la cierra en cascada).
- **Cuentas de revisión**: §9.4.

---

## 10. Screenshots y App Preview (mediados visuales)

> No es texto, pero es obligatorio adjuntar screenshots para enviar la app. Apple exige al menos un set por dispositivo de los siguientes tamaños:

| Dispositivo | Resolución requerida | Mínimo |
|---|---|---|
| iPhone 6.9" (15/16 Pro Max) | 1320×2868 o 2868×1320 | **1 screenshot** mínimo, hasta 10 |
| iPhone 6.5" (14 Plus, XS Max) | 1284×2778 o 2778×1284 | Opcional si das el 6.9" |
| iPhone 6.7" (sustituido por 6.9" desde 2024) | — | — |
| iPhone 5.5" (8 Plus) | 1242×2208 o 2208×1242 | **Solo si soportas iOS 12 en esos devices** — si bajáis `IPHONEOS_DEPLOYMENT_TARGET` |

Apple acepta presentar **solo** el set 6.9" + escalarlo automáticamente para los demás formatos (desde 2024). Recomendación: 5-7 screenshots del 6.9" mostrando los flujos clave (ver §5 del `LANDING_PAGE_CONTENT.md`):

1. Dashboard del paciente — actividad diaria con progreso.
2. Sesión guiada — vídeo + contador de series.
3. Constructor de planes (vista fisio).
4. Lista de pacientes (vista fisio).
5. Estadísticas y rachas.
6. (Opcional) Switcher de clínicas / multi-rol.
7. (Opcional) Pantalla de bienvenida con propuesta de valor.

> Genera los screenshots desde simulador con `iPhone 16 Pro Max` (es 6.9"). Captura con `Cmd+S` en el Simulator y exporta. Opcional: añadir overlays con copy ("Tu fisio, contigo cada día") usando Sketch/Figma — Apple lo permite mientras no haya contenido falso (mockup-only).

App Preview (vídeos): opcional. Si lo añades, formato 1080×1920 vertical, 15-30 segundos, sin audio externo.

---

## 11. Checklist de envío (resumen)

- [ ] Name + Subtitle elegidos y dentro de límite.
- [ ] Promotional text pegado.
- [ ] Description pegada.
- [ ] Keywords pegadas (sin espacios entre comas, sin acentos).
- [ ] Categoría primary = Health & Fitness.
- [ ] Content Rights = No (no third-party content).
- [ ] Age Rating completado → 4+.
- [ ] App Privacy completado (data types + tracking = No).
- [ ] Support URL, Marketing URL, Privacy Policy URL publicadas, respondiendo 200 y con el `<title>` correcto (no el de la portada).
- [ ] `https://kengoapp.com/.well-known/apple-app-site-association` devuelve `Content-Type: application/json` y **JSON en el body** (no `<!doctype html>`).
- [ ] Copyright = `© 2026 KENGO SC` (igual que §7).
- [ ] Release Notes de la versión que se envía pegadas (§8).
- [ ] Notes de App Review Information pegadas (§9.6, texto en `docs/CUENTAS_REVISION_TIENDAS.md` §3).
- [ ] Beta App Description pegada (TestFlight).
- [ ] Feedback Email = `info@kengoapp.com`.
- [x] Demo accounts creadas en producción (2026-07-30) — ver `docs/CUENTAS_REVISION_TIENDAS.md`.
- [ ] Mínimo 1 screenshot 6.9" subido (recomendado 5-7).
- [ ] Build subida y procesada (ver `docs/SETUP_TESTFLIGHT.md`).

---

## 12. Notas operativas

- **Cambiar el `Name` requiere nuevo build** (no es editable sin envío). Subtitle y Keywords sí son editables sin build, pero solo cuando hay una versión "Prepare for Submission" abierta.
- **Promotional Text es editable en cualquier momento** sin envío — úsalo para campañas.
- **No cambies el bundle ID nunca** una vez publicado: te obligará a registrar una app nueva en Apple, perderás la URL de App Store y el ranking.
- **Localizaciones futuras** (`es-MX`, `en-US`, `pt-BR`...): se añaden en App Store Connect → Localizations sin necesidad de nuevo build. Los keywords y el copy se pueden adaptar a cada locale.
- **Iconos**: Apple requiere icono 1024×1024 sin transparencias ni bordes redondeados ya aplicados. El asset actual `apps/app/assets/icon-1024x1024.png` debe ser opaco. Verifica antes de Archive.
