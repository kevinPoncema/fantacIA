# Documento Formal de Requerimientos

**Proyecto:** Plataforma web de chat y juego de rol con personajes de fantasía (BYOK)  
**Archivo:** `docs/requerimientos.md`  
**Versión:** 1.0  
**Estado:** Aprobado para diseño técnico e implementación  

---

## 1. Propósito, alcance y convenciones

### 1.1 Propósito
Definir los requerimientos funcionales y no funcionales de una aplicación web de chat y juego de rol con personajes de fantasía (inspirada conceptualmente en Emochi y Character.AI). La aplicación inicia orientada a uso local/personal mediante Docker Compose, pero debe quedar diseñada para poder desplegarse en línea como plataforma comunitaria bajo el modelo **BYOK (*Bring Your Own Key*)**, donde cada usuario aporta y costea su propia clave de API. El modelo de entidades, los contratos JSON y demás especificaciones complementarias se documentan por separado.

### 1.2 Convención obligatoria de idiomas

| Capa | Idioma obligatorio | Ejemplo |
| :--- | :--- | :--- |
| Entidades, tablas, columnas, clases, métodos y variables | **Inglés** (`camelCase` en código, `snake_case` sugerido en BD) | `Character`, `welcomeMessage`, `previousTurnSnapshot` |
| Valores enumerados internos y claves de contrato JSON | **Inglés** | `"mode": "roleplay_game"`, `"status": "invalidated"` |
| Respuestas JSON de la API y archivos de respaldo JSON | **Inglés** | `{ "hasApiKey": true, "keyMask": "sk-or-...1234" }` |
| Interfaz de usuario (etiquetas, placeholders, botones, popups, estados SSE, errores mostrados) | **Español** | *"Mensaje de bienvenida"*, *"Compactando mensajes anteriores..."* |

### 1.3 Restricciones de arquitectura y entorno
- **Backend:** NestJS + TypeORM + PostgreSQL (sin Redis).
- **Frontend:** Vue 3 + Vite + Pinia + TypeScript.
- **Despliegue:** Docker Compose (PostgreSQL, API, frontend servido con Nginx y MinIO opcional en local).
- **Almacenamiento de objetos:** compatible con la API de S3 (MinIO, R2, B2, S3, etc.), controlado por un interruptor binario (`S3_ENABLED`).
- **Proveedores IA iniciales:** `openrouter` (remoto, BYOK) y `ollama` (local, sin clave obligatoria), desacoplados mediante patrón *Adapter* y diccionarios de modelos por proveedor.
- **Módulos de dominio:** `AiModule` (stateless), `CharacterChatModule` (modo diálogo), `RoleplayModule` (modo GM/RPG) y base transversal `Shared`.

---

## 2. Modos de operación

| Aspecto | `standard_chat` (UI: *Chat convencional*) | `roleplay_game` (UI: *Rol Game / GM*) |
| :--- | :--- | :--- |
| Rol de la IA | Encarna al personaje (o personajes activos) | Actúa como Maestro de Juego (GM), narra el mundo y controla NPCs secundarios |
| Ficha de estado | No aplica | `GameState` 1:1 con `Chat` (atributos, inventario, ubicación, objetivo, NPCs ligeros) |
| Tiradas de dado | No aplica | Resueltas en servidor con azar real y modo de suerte configurable |
| Reversión de último turno | Invalida los mensajes desplazados | Invalida los mensajes y restaura `GameState` desde `previousTurnSnapshot` |

*Nota:* el modo se define como sugerencia en el personaje (`Character.suggestedMode`) y se congela en la conversación (`Chat.mode`) al crear el chat.

---

## 3. Requerimientos funcionales

### 3.1 Autenticación, sesiones y seguridad BYOK
- **RF-01 — Gestión de cuentas:** El sistema debe permitir registrar, iniciar y cerrar sesión de un `User` (`username`, `email`, contraseña almacenada con hash unidireccional seguro como Argon2id o bcrypt).
- **RF-02 — Autenticación JWT y sesiones revocables:** Al iniciar sesión se crea un registro `Session` en PostgreSQL que almacena únicamente el hash de un *refresh token* de larga duración y su fecha de expiración. La API emite un *access token* JWT de vida corta (enviado en la cabecera `Authorization: Bearer <accessToken>`) y entrega el *refresh token* en una cookie `HttpOnly` (`rp_refresh_token`, `SameSite=Lax`, `Path=/api/auth`, `Secure` en producción) con rotación al refrescar. Ni el JWT ni las cookies transportan nunca la API key de IA (ni `passwordHash` ni `email`). Cerrar sesión revoca la sesión en `sessions` de inmediato (`revokedAt`) sin requerir Redis.
- **RF-03 — Almacenamiento cifrado de API keys:** Las claves de proveedores remotos se almacenan en `AiCredential` (separadas de `User`) cifradas con **AES-256-GCM** mediante `node:crypto` (IV aleatorio de 12 bytes por cifrado, `authTagLength: 16`, formato versionado con identificador de clave, por ejemplo `v1:k1:<iv>:<tag>:<ciphertext>` en base64). La clave maestra (`APP_MASTER_KEY`, 32 bytes) proviene del entorno.
- **RF-04 — Privacidad y descifrado en memoria:** La API key se descifra únicamente en memoria del servidor al ejecutar una petición al proveedor remoto y no se almacena en caché externa, en el JWT ni en cookies. Los endpoints de configuración solo exponen `hasApiKey` y `keyMask`. Nunca debe aparecer la clave completa en respuestas JSON, logs, errores ni exportaciones.

### 3.2 Proveedores IA y catálogo de modelos
- **RF-05 — Proveedores soportados:** `AiModule` debe operar inicialmente con `openrouter` y `ollama` mediante adaptadores que implementen un contrato común de streaming y completado de texto.
- **RF-06 — Diccionarios tipados de modelos:** Los modelos permitidos se definen en diccionarios por proveedor (sin enums rígidos). Cada entrada incluye clave interna estable (`modelKey`), nombre simplificado para la UI (`displayName`), identificador exacto del proveedor (`providerModelId`), requisitos (`requiresApiKey`, `supportsStructuredJson`), ventana de contexto orientativa (`contextWindowTokens`) y estado (`isActive`).
- **RF-07 — Validación y cambio en caliente:** Un chat guarda `activeProvider` y `activeModelKey` y permite cambiarlos en cualquier momento. La API debe rechazar cualquier pareja `(provider, modelKey)` inválida o inactiva para el proveedor indicado. Cada mensaje persistido registra el `providerModelId` exacto utilizado en ese turno para trazabilidad de costos. El catálogo (`GET /api/ai/catalog`) incluye modelos de DeepSeek en OpenRouter y descubre dinámicamente los modelos instalados en **Ollama**, mostrando `ollama` únicamente cuando el servidor local está activo y tiene al menos un modelo instalado.

### 3.3 Personajes, etiquetas, lorebooks e imágenes
- **RF-08 — Creación y edición de personajes (`Character`):** Debe incluir los campos equivalentes al flujo de creación tomado como referencia (`name`, `introduction`, `personality`, `welcomeMessage`, `suggestedMode`, `visibility`, `allowDerivatives`, avatar y metadatos opcionales de generación). `introduction` solo se muestra en tarjetas y búsqueda y **no** se inyecta en el prompt de la IA.
- **RF-09 — Visibilidad todo-o-nada:** Un personaje puede ser `public` (UI: *Público*, todos sus campos son visibles y reutilizables, incluida `personality`) o `private` (UI: *Privado*, visible y utilizable solo por su creador).
- **RF-10 — Borrado lógico:** Los personajes no se eliminan físicamente cuando se retiran; su estado cambia entre `active` (UI: *Activo*) y `archived` (UI: *Archivado*). Los archivados dejan de mostrarse en el catálogo para nuevos chats, pero permanecen intactos en conversaciones existentes.
- **RF-11 — Etiquetas (`Tag`):** Los personajes pueden asociarse N:M con etiquetas (`CharacterTag`) para filtrar por género, ambientación o temática.
- **RF-12 — Reglas de mundo / Lorebooks (`LorebookEntry`):** Cada personaje puede tener entradas de contexto condicional (`title`, `content`, `keywords`, `priority`, `isEnabled`) que solo se inyectan en el prompt cuando aplican al contexto reciente, para reducir consumo de tokens.
- **RF-13 — Gestión de avatares e interruptor `S3_ENABLED`:**
  - `external_url` (UI: *URL externa*): siempre disponible.
  - `s3_storage` (UI: *Subir imagen*): disponible únicamente si `S3_ENABLED=true`. Guarda la ruta relativa del objeto (no URL absoluta fija) para poder migrar entre MinIO local y S3 en la nube sin romper registros.
  - `ai_generated` (UI: *Generar con IA*): disponible únicamente si `S3_ENABLED=true` (para persistir el resultado en almacenamiento propio). Antes de ejecutar la generación, la UI **debe** mostrar una ventana emergente de advertencia explicando que el costo se descontará de la API key del usuario y suele ser superior al de mensajes de texto, exigiendo confirmación explícita.
  - Si `S3_ENABLED=false`, la UI oculta y deshabilita tanto la subida de archivos como la generación de imágenes con IA, y el backend rechaza ambos flujos.

### 3.4 Identidad del usuario en la ficción (`Persona`)
- **RF-14 — Perfiles `Persona`:** Un usuario puede crear y editar múltiples perfiles ficticios (`name`, `pronouns` opcional, `description`).
- **RF-15 — Inyección textual mediante snapshot:** Al crear un `Chat`, el usuario puede vincular una `Persona` opcional. El chat guarda una copia textual (`personaSnapshot`) que se inyecta en el contexto del sistema. **No** se utiliza *tool calling* para definir la identidad del jugador. Editar la `Persona` global no altera chats existentes.

### 3.5 Chats y vinculación puente (`ChatCharacter`)
- **RF-16 — Creación de chats:** Un `Chat` pertenece a un `User`, define `mode`, `title`, `activeProvider`, `activeModelKey`, `maxOutputTokens` y (en `roleplay_game`) `diceBiasMode`.
- **RF-17 — Patrón puente N:M (`ChatCharacter`):** Un chat se vincula con uno o más `Character` mediante `ChatCharacter`, indicando `roleInChat` (`game_master`, `primary`, `companion`), `isActiveInScene` (permite pausar personajes ausentes para no gastar tokens) y `localNotes`. Un mismo personaje puede reutilizarse en múltiples chats sin duplicarse. **Invariantes vigentes:**
  - Siempre debe haber **al menos un personaje activo en escena** (`isActiveInScene = true`); el backend rechaza pausar o desvincular el último activo con `409 last_active_character_in_scene`.
  - El personaje principal con el que se inició la conversación (`primary` o `game_master`) **no puede desvincularse** (`409 primary_character_cannot_be_removed`).
  - Desde la escena se puede editar el rol/notas locales y abrir la ficha completa del personaje.
  - En `roleplay_game` se solicita un **escenario inicial** al crear la partida, junto con la `Persona` del jugador y hasta **5 personajes principales** con rol narrativo (*Aliado*, *Antagonista* o *Villano*), elegidos mediante un **modal de búsqueda dinámica**.
  - Al arrancar la API (salvo `NODE_ENV=test`), un seeder idempotente (`SystemSeederService`) asegura el usuario `system1`, 21 etiquetas y 25 personajes públicos (actualizando `avatarReference` si cambia).
- **RF-18 — NPCs secundarios sin entidad propia:** Los personajes secundarios (ej. aldeanos o mercaderes ocasionales) **no** se crean como registros en `Character`; permanecen en el historial narrativo y, si son recurrentes, como notas breves dentro de `GameState.npcNotes`.

### 3.6 Mensajería, streaming, invalidación y errores
- **RF-19 — Streaming en tiempo real con cancelación:** El envío de mensajes debe ejecutarse vía `POST` con respuesta SSE (*Server-Sent Events*) y soportar cancelación explícita desde el cliente para detener la generación y evitar gasto innecesario de tokens.
- **RF-20 — Estados de procesamiento visibles en UI:** Durante el procesamiento del turno, el stream debe emitir eventos de fase (`status`) cuando exista trabajo real perceptible (sin parpadeos ni pasos falsos).
- **RF-21 — Contabilidad de consumo por turno:** Cada `Message` generado por IA registra, cuando el proveedor lo devuelve, `providerModelId`, `promptTokens`, `completionTokens` y `estimatedCostUsd`. El tope monetario real se gestiona en OpenRouter; la app ofrece `maxOutputTokens` opcional por chat y muestra el consumo acumulado de forma informativa.
- **RF-22 — Edición y regeneración limitadas al último turno:**
  - Solo se permite editar el último mensaje del usuario o regenerar la última respuesta de la IA.
  - Los mensajes reemplazados cambian a `status = "invalidated"`: dejan de aparecer en la UI y de enviarse al contexto del modelo, pero se conservan en BD.
  - Los mensajes nuevos se guardan con `status = "valid"`.
- **RF-23 — Errores del proveedor y falta de saldo:** Si falla la autenticación de la API key, se agota el saldo o se pierde conexión antes de recibir respuesta, el mensaje del usuario **se conserva intacto**, el intento fallido queda registrado como `failed` (o no se muestra como respuesta válida) y la UI muestra una alerta en español con la acción **Reintentar**, reutilizando el último mensaje del usuario sin duplicarlo.
- **RF-24 — Respuestas truncadas:** Si el proveedor corta la respuesta al alcanzar `maxOutputTokens`, el texto generado se conserva con `status = "incomplete"` y la UI ofrece **Continuar** o **Regenerar**.

### 3.7 Memoria eficiente por capas
- **RF-25 — Contexto esencial (v1):** El ensamblador de contexto envía únicamente: identidad de los personajes con `isActiveInScene = true`, `personaSnapshot` (si existe), `GameState` compacto (en `roleplay_game`), entradas de `LorebookEntry` que apliquen y los últimos `N` mensajes válidos dentro del presupuesto de tokens.
- **RF-26 — Compactación progresiva (v2 compatible):** El esquema contempla `MemorySummary` y `Message.isSummarized` para compactar periódicamente bloques de mensajes antiguos fuera de la ventana reciente y habilitar selección dinámica de contexto en iteraciones posteriores sin cambiar la estructura base.

### 3.8 Mecánicas de Rol Game (`roleplay_game`)
- **RF-27 — Ficha híbrida `GameState`:** Cada chat en modo `roleplay_game` posee un `GameState` con `location`, `currentObjective`, `activeStatuses`, `npcNotes`, `attributes` (lista JSON híbrida con nombre, descripción y valor numérico actual/máximo opcional) e `inventory` (lista JSON híbrida con nombre, cantidad, descripción y propiedades numéricas opcionales). En turnos rutinarios se envía la representación compacta (`nombre: valor` / `cantidad`) para ahorrar tokens.
- **RF-28 — Tiradas de dado en servidor:** Las tiradas se generan con azar real en el backend (no por el modelo de IA) aplicando el modificador correspondiente si aplica y devolviendo el resultado al frontend para que reproduzca la animación de dado hasta aterrizar en el valor exacto.
- **RF-29 — Sesgo configurable de dado (`diceBiasMode`):** Cada partida permite elegir `fair` (UI: *Justo*), `favorable` (UI: *Favorable*, p. ej. ventaja de dos dados tomando el mayor) o `epic` (UI: *Épico*, ventaja o alivio tras fallos consecutivos).
- **RF-30 — Resultado interpretado para la IA:** Además del valor numérico de la tirada, el sistema envía al modelo la interpretación ya resuelta (`success`, `partial_success`, `failure`) para mejorar la consistencia narrativa en modelos económicos.
- **RF-31 — Respaldo y reversión de 1 turno:** Antes de aplicar cambios de un turno sobre `GameState`, el sistema guarda el estado previo en `previousTurnSnapshot`. Si el usuario edita su último mensaje o regenera la última respuesta del GM, `GameState` se restaura desde `previousTurnSnapshot` y la UI advierte previamente si se revertirán cambios manuales hechos durante ese turno.

### 3.9 Exportación e importación JSON
- **RF-32 — Alcances de exportación:** Debe permitirse exportar en JSON:
  1. `character`: datos del personaje, `LorebookEntry` y `Tag`.
  2. `chat`: partida autocontenida (`Chat`, `personaSnapshot`, copia de personajes vinculados y sus roles en `ChatCharacter`, `GameState`, `MemorySummary` y mensajes válidos; opción de incluir invalidados).
  3. `full_backup`: todos los `Persona`, `Tag`, `Character`, `LorebookEntry` y `Chat` del usuario.
- **RF-33 — Exclusión de secretos:** Ninguna exportación JSON debe incluir `AiCredential`, `Session` ni `passwordHash`.
- **RF-34 — Versionado e importación idempotente:** Todo archivo exportado incluye `schemaVersion` y `exportedAt`. Al importar, el sistema regenera los IDs mediante un mapa interno `oldId -> newId` para evitar colisiones y permitir importar en volúmenes de Docker recién creados o repetir una importación sin errores.

---

## 4. Requerimientos no funcionales

- **RNF-01 — Seguridad criptográfica:** Cifrado AES-256-GCM con IV único de 12 bytes por operación y verificación de `authTag` (16 bytes); contraseñas con hash unidireccional robusto; sin mezcla entre clave maestra de cifrado y secretos de sesión.
- **RNF-02 — Sanitización de datos sensibles:** API keys, encabezados `Authorization`, tokens de sesión y contraseñas no deben quedar expuestos en logs de aplicación, mensajes de error HTTP ni respuestas al cliente.
- **RNF-03 — Simplicidad operativa (sin Redis):** La arquitectura debe operar únicamente con PostgreSQL para persistencia y sesiones, manteniendo bajo consumo de recursos en entorno local. El descifrado de API keys en memoria (~microsegundos) no justifica introducir caché externa.
- **RNF-04 — Portabilidad de almacenamiento:** Referencias relativas para objetos en S3/MinIO y desactivación limpia mediante `S3_ENABLED`.
- **RNF-05 — Latencia percibida en UI:** La interfaz debe mostrar streaming progresivo de tokens y fases de estado reales para reducir la sensación de espera frente a la latencia de red/inferencia del proveedor.
- **RNF-06 — Mantenibilidad modular:** Separación estricta entre `AiModule`, `CharacterChatModule`, `RoleplayModule` y `Shared`, respetando el flujo `Controller -> Service -> Repository` (donde aplique) y patrón orquestador con métodos auxiliares privados.
- **RNF-07 — Respaldo y recuperación:** Los datos lógicos deben ser completamente recuperables tras eliminar el volumen de PostgreSQL mediante importación JSON. *(Los archivos binarios almacenados en MinIO/S3 requieren respaldo independiente del volumen de objetos.)*
- **RNF-08 — Localización de UI:** Todos los textos visibles al usuario final en la interfaz web y mensajes de validación/error amigables deben mostrarse en español.

## Mejoras de resiliencia, lectura en voz y experiencia móvil

- **Reintentos automáticos en streaming (`useChatStream`):** ante errores `retryable` sin texto parcial recibido ni cancelación del usuario, el frontend realiza hasta **3 reintentos automáticos** con espera progresiva (`1 s`, `2 s`, `3.5 s`). En turnos nuevos usa `retryStream` para no duplicar el mensaje del usuario.
- **Auto-continuación transparente en backend (`TurnStreamSupportService`):** cuando un modelo corta la respuesta por límite de tokens o fin abrupto (`finishReason = 'length'`) sin cancelación del usuario, el backend continúa automáticamente en el **mismo stream SSE** (hasta 2 pases extra), suma tokens/costo y guarda **un único mensaje completo** (`valid`) en BD sin obligar al usuario a pulsar `Continuar` ni crear mensajes extra. En continuaciones explícitas se usa un cue de rol `user` (no `system` final) para evitar que el modelo repita instrucciones.
- **Cambio automático y rotación configurable de modelos:** interruptor en **Ajustes** (`autoSwitchModelOnFailure`, persistido localmente en el navegador) junto con una lista editable y reordenable (`fallbackModelRotationList`) que permite seleccionar tanto modelos **gratuitos (`:free`)** como **de pago**, más el límite de cambios por turno (`maxAutoModelSwitches`). Si el modelo actual falla tras los 3 reintentos, rota en ese orden sin duplicar el turno.
- **Continuar historia:** además del botón `Continuar` para respuestas truncadas (`incomplete` vía `continue/stream`), el último mensaje completo (`valid`) de la IA / GM incluye el botón `Continuar historia` para pedir la continuación de la narración en un clic.
- **Lectura en voz alta local (sin créditos):** basada en la **Web Speech API** nativa del navegador (`window.speechSynthesis`), completamente local (`$0`). Incluye selector de voces naturales en español separadas en **Voces femeninas** y **Voces masculinas** (mínimo 3 opciones por género, completando con perfiles calibrados de tono/ritmo si el sistema expone menos voces nativas), control de velocidad (`0.75x–1.35x`), botón `Probar voz` en **Ajustes** y botón `Escuchar / Detener` en cada mensaje del asistente/GM.
- **Experiencia móvil y micro-animaciones:** el recuadro de texto en `standard_chat` y `roleplay_game` inicia con 3 líneas y crece automáticamente hasta `40vh` en móvil (`max-h-60` en escritorio). Las micro-animaciones siguen las recetas de **transitions.dev** (botones, modales, toasts, shimmer de estado, paneles y mensajes) respetando `prefers-reduced-motion: reduce`.

## Servidor MCP sobre HTTP (`McpModule`)

- **RF-35 — Exposición MCP *stateless* con HTTP Basic Auth:** El backend expone un servidor MCP oficial (**Streamable HTTP**) en `POST /api/mcp` autenticado mediante **HTTP Basic Auth** con credenciales existentes del usuario (`email` o `username` + contraseña verificada con `bcrypt`, sin crear sesiones en `sessions` ni alterar el flujo JWT del resto de la API). Se controla mediante `MCP_ENABLED` (default `true`).
- **RF-36 — Alcance acotado de herramientas (cero consumo IA, sin borrado de chats):** El servidor MCP se orienta a la gestión de personajes, lorebooks, personas, etiquetas, respaldos JSON, consultas y decisiones de rol (`GameState`, tiradas de dado en servidor, participantes de escena, lectura de catálogo IA/Ollama). Se **excluyen explícitamente**: borrado de chats, chateo/turnos conversacionales, gestión de claves BYOK/MCP, administración/mutación de modelos Ollama (solo lectura: `health` e `installed`) y cualquier utilidad que consuma modelos de IA (`compact_memory`, `generate_memory_digest`, `generate_image`).
- **RF-37 — Permisos por usuario en MCP:** Toda herramienta MCP delega en los servicios existentes usando el `userId` autenticado, heredando íntegramente el aislamiento de personajes privados, propiedad de chats/personas, invariantes de escena y restricciones de `S3_ENABLED`.
