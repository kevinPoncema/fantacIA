# Modelo de Datos y Entidades

**Proyecto:** Plataforma web de chat y juego de rol con personajes de fantasía (BYOK)  
**Archivo:** `docs/modelo-de-datos.md`  
**Versión:** 1.0  
**Motor objetivo:** PostgreSQL + TypeORM (sin Redis)  
**Relacionado con:** `docs/requerimientos.md`, `docs/arquitectura.md`, `docs/diseño-api.md` *(endpoints HTTP, DTOs de transporte y contratos SSE se documentan en `docs/diseño-api.md`)*

---

## 1. Convenciones de esquema e idioma

| Aspecto | Convención |
| :--- | :--- |
| Entidades y propiedades TypeScript / JSON interno | **Inglés** (`PascalCase` para entidades, `camelCase` para propiedades) |
| Tablas y columnas en PostgreSQL | **Inglés** (`snake_case`, tablas en plural) |
| Valores enumerados y claves de `JSONB` | **Inglés** |
| Etiquetas visibles y textos descriptivos en UI | **Español** |
| Claves primarias | `uuid` nativo de PostgreSQL (salvo PK compuesta en `character_tags` y PK compartida `chat_id` en `game_states`) |
| Fechas y horas | `timestamptz` (UTC en almacenamiento) |
| Precisión monetaria | `numeric(12, 8)` — tener en cuenta que `node-postgres` (`pg`) devuelve columnas `numeric` como `string` en TypeScript para evitar pérdida de precisión |
| Caché y extensiones | Sin Redis. No se requieren extensiones externas en v1 (solo `pgcrypto` si la versión de Postgres o la migración lo necesitara para `gen_random_uuid()`, o generación desde TypeORM/Node) |

### Propiedad modular de las entidades

| Módulo | Entidades que posee |
| :--- | :--- |
| `Shared` | `User`, `Session`, `AiCredential`, `Persona`, `Character`, `Tag`, `CharacterTag`, `LorebookEntry`, `Chat`, `ChatCharacter`, `Message`, `MemorySummary` |
| `RoleplayModule` | `GameState` |
| `AiModule` | Ninguna (**stateless**; los diccionarios de proveedores y modelos viven en código, no en BD) |

---

## 2. Diagrama Entidad-Relación

```text
+-------------------+    1:N    +--------------------+
|       users       |---------->|      sessions      |
+-------------------+           +--------------------+
| id (PK)           |           | id (PK)            |
| username (UQ)     |           | user_id (FK)       |
| email (UQ)        |    1:N    | token_hash (UQ)    |
| password_hash     |---------->+--------------------+
| avatar_url        |           |   ai_credentials   |
+-------------------+           +--------------------+
  |       |       |             | id (PK)            |
  |       |       | 1:N         | user_id (FK)       |
  |       |       +------------>| provider           |
  |       |                     | encrypted_api_key  |
  |       | 1:N                 | key_mask           |
  |       v                     | preferred_model_key|
  |  +---------------+          | is_active          |
  |  |   personas    |          +--------------------+
  |  +---------------+
  |  | id (PK)       |          +--------------------+     +---------------+
  |  | user_id (FK)  |          |   character_tags   |---->|     tags      |
  |  | name (80)     |          |    (pivot N:M)     | N:1 +---------------+
  |  | pronouns      |          +--------------------+     | id (PK)       |
  |  | description   |          | character_id (PFK) |     | name          |
  |  +---------------+          | tag_id (PFK)       |     | slug (UQ)     |
  |          :                  +--------------------+     +---------------+
  | 1:N      : (snapshot                    ^ N:1
  | creator  :  textual)                    |
  v          v                              |
+--------------------------+   1:N   +----------------------+
|        characters        |-------->|   lorebook_entries   |
+--------------------------+         +----------------------+
| id (PK)                  |         | id (PK)              |
| creator_id (FK users)    |         | character_id (FK)*   |
| name (80)                |         | title                |
| introduction             |         | content              |
| personality              |         | keywords (text[])    |
| welcome_message          |         | priority             |
| suggested_mode           |         | is_enabled           |
| visibility               |         +----------------------+
| allow_derivatives        |
| status                   |
| avatar_source            |
| avatar_reference         |
| image_generation_meta    |
+--------------------------+
             |
             | 1:N
             v
+--------------------------+    N:1    +---------------------------+
|     chat_characters      |<----------|           chats           |
|       (pivot N:M)        |           +---------------------------+
+--------------------------+           | id (PK)                   |
| id (PK)                  |           | user_id (FK users)        |<-- 1:N desde users
| chat_id (FK)             |           | persona_id (FK personas)* |
| character_id (FK)        |           | persona_snapshot          |
| role_in_chat             |           | title                     |
| is_active_in_scene       |           | mode                      |
| local_notes              |           | active_provider           |
+--------------------------+           | active_model_key          |
             ^                         | max_output_tokens         |
             | opcional                | dice_bias_mode            |
             | (hablante)              | last_activity_at          |
             |                         +---------------------------+
             |                           |            |            |
             |                     1:N   |      1:1   |      1:N   |
             |                           v    (solo   v            v
+--------------------------+   +------------------+ RPG)  +-------------------+
|         messages         |   |   game_states    |       | memory_summaries  |
+--------------------------+   +------------------+       +-------------------+
| id (PK)                  |   | chat_id (PK/FK)  |       | id (PK)           |
| chat_id (FK)             |   | location         |       | chat_id (FK)      |
| chat_character_id (FK)*  |   | current_objective|       | summary_text      |
| sequence                 |   | attributes (JSON)|       | start_sequence    |
| sender_role              |   | inventory (JSON) |       | end_sequence      |
| content                  |   | npc_notes (JSON) |       | token_count       |
| status                   |   | active_statuses  |       | created_at        |
| provider_model_id        |   | previous_turn_   |       +-------------------+
| prompt_tokens            |   |   snapshot (JSON)|
| completion_tokens        |   | updated_at       |
| estimated_cost_usd       |   +------------------+
| rpg_event (JSON)         |
| is_summarized            |
| created_at               |
+--------------------------+
```

*(`*` indica clave foránea anulable.)*

---

## 3. Enumeraciones de dominio en base de datos

Se recomienda implementarlas como `enum` nativos de PostgreSQL o `varchar` con restricción `CHECK` (el uso de `varchar` + `CHECK` facilita añadir nuevos valores sin migraciones complejas de tipo `ENUM`).

| Enum / dominio | Valores permitidos | Traducción / etiqueta UI (es) |
| :--- | :--- | :--- |
| `AiProvider` | `openrouter`, `ollama` | *OpenRouter*, *Ollama* |
| `ChatMode` | `standard_chat`, `roleplay_game` | *Chat convencional*, *Rol Game (GM)* |
| `CharacterVisibility` | `public`, `private` | *Público*, *Privado* |
| `CharacterStatus` | `active`, `archived` | *Activo*, *Archivado* |
| `AvatarSource` | `external_url`, `s3_storage`, `ai_generated` | *URL externa*, *Subir imagen*, *Generar con IA* |
| `SubjectPresentation` *(JSONB)* | `male`, `female`, `non_binary` | *Hombre*, *Mujer*, *No binario* |
| `ChatCharacterRole` | `game_master`, `primary`, `companion` | *Maestro de Juego*, *Principal*, *Acompañante* |
| `MessageSenderRole` | `user`, `assistant`, `system` | *Usuario*, *Personaje / GM*, *Sistema* |
| `MessageStatus` | `valid`, `invalidated`, `failed`, `incomplete` | *Válido*, *Invalidado*, *Fallido*, *Incompleto* |
| `DiceBiasMode` | `fair`, `favorable`, `epic` | *Justo*, *Favorable*, *Épico* |
| `DiceOutcome` *(JSONB)* | `success`, `partial_success`, `failure` | *Éxito*, *Éxito parcial*, *Fallo* |

---

## 4. Diccionario detallado de entidades y tablas

### 4.1 Identidad, sesiones y credenciales BYOK

#### `User` → tabla `users`
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `username` | `username` | `varchar(50)` | No | — | UNIQUE | Nombre de usuario |
| `email` | `email` | `varchar(254)` | No | — | UNIQUE (guardar normalizado en minúsculas) | Correo electrónico |
| `passwordHash` | `password_hash` | `text` | No | — | Hash unidireccional (ej. Argon2id o bcrypt); nunca se exporta | — |
| `avatarUrl` | `avatar_url` | `text` | Sí | `null` | URL opcional de perfil | Foto de perfil |
| `createdAt` | `created_at` | `timestamptz` | No | `now()` | Auditoría | Fecha de registro |
| `updatedAt` | `updated_at` | `timestamptz` | No | `now()` | Auditoría | Última actualización |

#### `Session` → tabla `sessions`
Respalda la autenticación con **Access JWT** (`Authorization: Bearer <accessToken>`) + **Refresh Token** en cookie `HttpOnly` (`rp_refresh_token`), permitiendo rotación y revocación inmediata sin Redis.

| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK (referenciado como `sid` en el Access JWT) | — |
| `userId` | `user_id` | `uuid` | No | — | FK → `users.id` (`ON DELETE CASCADE`) | — |
| `tokenHash` | `token_hash` | `text` | No | — | UNIQUE; hash del *refresh token* entregado en cookie `HttpOnly` (`rp_refresh_token`) y rotado al refrescar | — |
| `deviceLabel` | `device_label` | `varchar(120)` | Sí | `null` | Etiqueta legible del navegador/SO derivada del `User-Agent` (sin guardar el header completo) | Dispositivo |
| `expiresAt` | `expires_at` | `timestamptz` | No | — | Fecha de caducidad de sesión | Expira el |
| `revokedAt` | `revoked_at` | `timestamptz` | Sí | `null` | Se establece al cerrar sesión (invalidación inmediata) | — |
| `createdAt` | `created_at` | `timestamptz` | No | `now()` | Auditoría | Inicio de sesión |

#### `AiCredential` → tabla `ai_credentials`
Separada de `users` para reducir el riesgo de exponer secretos en consultas públicas o serializaciones de perfil.

| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `userId` | `user_id` | `uuid` | No | — | FK → `users.id` (`ON DELETE CASCADE`) | — |
| `provider` | `provider` | `varchar(32)` | No | — | `AiProvider`; UNIQUE junto con `user_id` | Proveedor |
| `encryptedApiKey` | `encrypted_api_key` | `text` | Sí | `null` | AES-256-GCM versionado (`v1:k1:<iv>:<tag>:<ciphertext>` en base64); `null` permitido en `ollama` | — |
| `keyMask` | `key_mask` | `varchar(32)` | Sí | `null` | Máscara legible (ej. `sk-or-...9f4a`) | Clave conectada |
| `preferredModelKey` | `preferred_model_key` | `varchar(80)` | Sí | `null` | Clave interna del diccionario de modelos | Modelo predeterminado |
| `isActive` | `is_active` | `boolean` | No | `true` | Permite desactivar temporalmente la credencial | Activa |
| `updatedAt` | `updated_at` | `timestamptz` | No | `now()` | Auditoría | Última actualización |

#### `Persona` → tabla `personas`
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `userId` | `user_id` | `uuid` | No | — | FK → `users.id` (`ON DELETE CASCADE`) | — |
| `name` | `name` | `varchar(80)` | No | — | Nombre ficticio del jugador | Nombre en la historia |
| `pronouns` | `pronouns` | `varchar(40)` | Sí | `null` | Opcional | Pronombres |
| `description` | `description` | `text` | Sí | `null` | Apariencia, trasfondo o rol dentro de la ficción | Descripción del jugador |
| `createdAt` | `created_at` | `timestamptz` | No | `now()` | Auditoría | — |
| `updatedAt` | `updated_at` | `timestamptz` | No | `now()` | Auditoría | — |

---

### 4.2 Personajes, etiquetas y reglas del mundo

#### `Character` → tabla `characters`
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `creatorId` | `creator_id` | `uuid` | No | — | FK → `users.id` (`ON DELETE RESTRICT`) | Creador |
| `name` | `name` | `varchar(80)` | No | — | Máx. 80 caracteres | Nombre |
| `introduction` | `introduction` | `text` | No | — | Solo tarjetas y búsqueda; **excluido** del prompt IA | Introducción |
| `personality` | `personality` | `text` | No | — | Instrucciones de comportamiento / dirección de partida | Personalidad |
| `welcomeMessage` | `welcome_message` | `text` | No | — | Primer mensaje del chat y ejemplo de tono/extensión | Mensaje de bienvenida |
| `suggestedMode` | `suggested_mode` | `varchar(32)` | No | `'standard_chat'` | `ChatMode` | Modo sugerido |
| `visibility` | `visibility` | `varchar(16)` | No | `'private'` | `CharacterVisibility` (todo-o-nada) | Visibilidad |
| `allowDerivatives` | `allow_derivatives` | `boolean` | No | `false` | Permite reutilización/remix comunitario | Permitir derivados |
| `status` | `status` | `varchar(16)` | No | `'active'` | `CharacterStatus` (borrado lógico) | Estado |
| `avatarSource` | `avatar_source` | `varchar(24)` | No | `'external_url'` | `AvatarSource`; `s3_storage` y `ai_generated` exigen `S3_ENABLED=true` | Origen del avatar |
| `avatarReference` | `avatar_reference` | `text` | No | — | URL externa o ruta relativa dentro del bucket S3/MinIO | Avatar |
| `imageGenerationMeta` | `image_generation_meta` | `jsonb` | Sí | `null` | Ver esquema en sección 5.1 | Detalles de generación |
| `createdAt` | `created_at` | `timestamptz` | No | `now()` | Auditoría | Creado el |
| `updatedAt` | `updated_at` | `timestamptz` | No | `now()` | Auditoría | Última actualización |

#### `Tag` → tabla `tags`
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `name` | `name` | `varchar(50)` | No | — | Nombre legible (ej. *Fantasía*, *Aventura*) | Etiqueta |
| `slug` | `slug` | `varchar(60)` | No | — | UNIQUE; normalizado (ej. `fantasy`) | — |

#### `CharacterTag` → tabla `character_tags` (puente N:M)
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `characterId` | `character_id` | `uuid` | No | — | PK compuesta; FK → `characters.id` (`ON DELETE CASCADE`) | — |
| `tagId` | `tag_id` | `uuid` | No | — | PK compuesta; FK → `tags.id` (`ON DELETE CASCADE`) | — |

#### `LorebookEntry` → tabla `lorebook_entries`
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `characterId` | `character_id` | `uuid` | Sí | `null` | FK → `characters.id` (`ON DELETE CASCADE`); `null` reservado para reglas globales opcionales | Personaje asociado |
| `title` | `title` | `varchar(120)` | No | — | Título identificador | Título de la regla |
| `content` | `content` | `text` | No | — | Texto inyectado cuando coincide con el contexto reciente | Contenido |
| `keywords` | `keywords` | `text[]` | No | `'{}'` | Disparadores de activación | Palabras clave |
| `priority` | `priority` | `integer` | No | `10` | Mayor prioridad entra antes en el presupuesto de tokens | Prioridad |
| `isEnabled` | `is_enabled` | `boolean` | No | `true` | Permite desactivar sin borrar | Activa |
| `createdAt` | `created_at` | `timestamptz` | No | `now()` | Auditoría | — |
| `updatedAt` | `updated_at` | `timestamptz` | No | `now()` | Auditoría | — |

---

### 4.3 Conversaciones, puente con personajes y mensajería

#### `Chat` → tabla `chats`
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `userId` | `user_id` | `uuid` | No | — | FK → `users.id` (`ON DELETE CASCADE`) | — |
| `personaId` | `persona_id` | `uuid` | Sí | `null` | FK → `personas.id` (`ON DELETE SET NULL`) | Persona seleccionada |
| `personaSnapshot` | `persona_snapshot` | `text` | Sí | `null` | Copia textual congelada al iniciar; usada en contexto sin *tool calling* | Identidad en esta historia |
| `title` | `title` | `varchar(160)` | Sí | `null` | Nombre de la conversación o campaña | Título del chat |
| `mode` | `mode` | `varchar(32)` | No | — | `ChatMode`; congelado al crear el chat | Modo |
| `activeProvider` | `active_provider` | `varchar(32)` | No | — | `AiProvider`; cambiable en caliente | Proveedor activo |
| `activeModelKey` | `active_model_key` | `varchar(80)` | No | — | Clave estable del diccionario de modelos (no slug crudo) | Modelo activo |
| `maxOutputTokens` | `max_output_tokens` | `integer` | No | `600` | `CHECK (max_output_tokens > 0)` | Límite de tokens por respuesta |
| `diceBiasMode` | `dice_bias_mode` | `varchar(16)` | No | `'fair'` | `DiceBiasMode`; usado solo en `roleplay_game` | Modo de dado |
| `lastActivityAt` | `last_activity_at` | `timestamptz` | No | `now()` | Ordenamiento de bandeja de chats | Última actividad |
| `createdAt` | `created_at` | `timestamptz` | No | `now()` | Auditoría | Creado el |
| `updatedAt` | `updated_at` | `timestamptz` | No | `now()` | Auditoría | Última actualización |

#### `ChatCharacter` → tabla `chat_characters` (puente N:M)
Permite reutilizar personajes entre chats sin duplicarlos, soportar múltiples personajes principales y evitar crear registros `Character` para NPCs secundarios.

| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `chatId` | `chat_id` | `uuid` | No | — | FK → `chats.id` (`ON DELETE CASCADE`) | — |
| `characterId` | `character_id` | `uuid` | No | — | FK → `characters.id` (`ON DELETE RESTRICT`); UNIQUE junto con `chat_id` | Personaje |
| `roleInChat` | `role_in_chat` | `varchar(24)` | No | `'primary'` | `ChatCharacterRole` | Rol en la escena |
| `isActiveInScene` | `is_active_in_scene` | `boolean` | No | `true` | Si es `false`, no se inyecta en el prompt para ahorrar tokens | Activo en escena |
| `localNotes` | `local_notes` | `text` | Sí | `null` | Adaptaciones propias de esta partida sin alterar el personaje original | Notas locales |

#### `Message` → tabla `messages`
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `chatId` | `chat_id` | `uuid` | No | — | FK → `chats.id` (`ON DELETE CASCADE`) | — |
| `chatCharacterId` | `chat_character_id` | `uuid` | Sí | `null` | FK → `chat_characters.id` (`ON DELETE SET NULL`); atribuye el mensaje a un personaje | Personaje que habla |
| `sequence` | `sequence` | `integer` | No | — | Orden determinista dentro del chat; `UNIQUE (chat_id, sequence)` y `CHECK (sequence > 0)` | — |
| `senderRole` | `sender_role` | `varchar(16)` | No | — | `MessageSenderRole` | Emisor |
| `content` | `content` | `text` | No | — | Texto del turno | Mensaje |
| `status` | `status` | `varchar(16)` | No | `'valid'` | `MessageStatus` | Estado |
| `providerModelId` | `provider_model_id` | `varchar(160)` | Sí | `null` | ID exacto usado en el proveedor (auditoría de costos) | Modelo utilizado |
| `promptTokens` | `prompt_tokens` | `integer` | Sí | `null` | `CHECK (prompt_tokens >= 0)` | Tokens de entrada |
| `completionTokens` | `completion_tokens` | `integer` | Sí | `null` | `CHECK (completion_tokens >= 0)` | Tokens de salida |
| `estimatedCostUsd` | `estimated_cost_usd` | `numeric(12, 8)` | Sí | `null` | Informativo; `CHECK (estimated_cost_usd >= 0)`; retornado como `string` por `pg` | Costo estimado |
| `rpgEvent` | `rpg_event` | `jsonb` | Sí | `null` | Solo en `roleplay_game`; ver sección 5.3 | Evento de rol |
| `isSummarized` | `is_summarized` | `boolean` | No | `false` | Evita volver a compactar un mismo turno | — |
| `createdAt` | `created_at` | `timestamptz` | No | `now()` | Auditoría | Hora de envío |

---

### 4.4 Estado de juego de rol y memoria episódica

#### `GameState` → tabla `game_states` (1:1, exclusiva de `RoleplayModule`)
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `chatId` | `chat_id` | `uuid` | No | — | PK y FK → `chats.id` (`ON DELETE CASCADE`) | — |
| `location` | `location` | `varchar(160)` | Sí | `null` | Escena o lugar actual | Ubicación actual |
| `currentObjective` | `current_objective` | `text` | Sí | `null` | Misión o meta activa | Objetivo actual |
| `initialScenario` | `initial_scenario` | `text` | Sí | `null` | Premisa inicial visible de la campaña (independiente de `local_notes`) | Escenario inicial |
| `attributes` | `attributes` | `jsonb` | No | `'[]'` | Lista híbrida; ver sección 5.2 | Atributos |
| `inventory` | `inventory` | `jsonb` | No | `'[]'` | Lista híbrida; ver sección 5.2 | Inventario |
| `npcNotes` | `npc_notes` | `jsonb` | No | `'[]'` | NPCs secundarios recurrentes; ver sección 5.2 | NPCs conocidos |
| `activeStatuses` | `active_statuses` | `jsonb` | No | `'[]'` | Estados temporales (string[]); ver sección 5.2 | Estados activos |
| `previousTurnSnapshot` | `previous_turn_snapshot` | `jsonb` | Sí | `null` | Respaldo previo al último turno (rollback de 1 turno) | — |
| `updatedAt` | `updated_at` | `timestamptz` | No | `now()` | Auditoría | Última actualización |

#### `MemorySummary` → tabla `memory_summaries`
| Propiedad TS | Columna BD | Tipo PostgreSQL | Nulo | Default | Restricciones / Notas | Etiqueta UI (es) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `id` | `uuid` | No | UUID v4 | PK | — |
| `chatId` | `chat_id` | `uuid` | No | — | FK → `chats.id` (`ON DELETE CASCADE`) | — |
| `summaryText` | `summary_text` | `text` | No | — | Condensación de un bloque antiguo de mensajes | Resumen de memoria |
| `startSequence` | `start_sequence` | `integer` | No | — | Primer `sequence` cubierto; `CHECK (start_sequence > 0)` | — |
| `endSequence` | `end_sequence` | `integer` | No | — | Último `sequence` cubierto; `CHECK (end_sequence >= start_sequence)` | — |
| `tokenCount` | `token_count` | `integer` | No | `0` | Estimación de tokens; `CHECK (token_count >= 0)` | — |
| `createdAt` | `created_at` | `timestamptz` | No | `now()` | Auditoría | Creado el |

---

## 5. Estructuras internas `JSONB`

Los valores dentro de `JSONB` mantienen claves en **inglés** y contenido textual editable/visible en **español**.

### 5.1 `characters.image_generation_meta`
Catálogo inicial de estilos alineado con la referencia visual (administrado en código, no en tabla propia):
- `classic_bw_manga` → *Classic Black & White Manga*
- `flat_color_line_art` → *Line Art with Flat Colors*
- `vibrant_cartoon` → *Vibrant Cartoon Illustration*

```json
{
  "subjectPresentation": "female",
  "description": "Armadura ligera de cuero oscuro, expresión serena, luz de antorcha.",
  "styleKey": "flat_color_line_art",
  "referenceImageReference": "references/user-id/sample-ref.png"
}
```
*(Tanto `referenceImageReference` como `description` son opcionales.)*

### 5.2 Columnas híbridas de `game_states`

**`attributes`** (array de objetos):
```json
[
  {
    "key": "health",
    "name": "Vida",
    "description": "Vitalidad física del jugador.",
    "currentValue": 16,
    "maxValue": 20
  },
  {
    "key": "wits",
    "name": "Ingenio",
    "description": "Capacidad para resolver acertijos o percibir engaños.",
    "currentValue": 3,
    "maxValue": null
  }
]
```

**`inventory`** (array de objetos):
```json
[
  {
    "name": "Daga de hierro",
    "quantity": 1,
    "description": "Hoja ligera para defensa rápida.",
    "numericProps": {
      "damage": 4,
      "weight": 1
    }
  }
]
```
*(Para ahorrar tokens, en turnos rutinarios el ensamblador puede proyectar solo `name: currentValue/maxValue` y `name xQuantity`, reservando `description` y `numericProps` para cuando aporten valor.)*

**`npc_notes`** (array de objetos):
```json
[
  {
    "name": "Borm",
    "note": "Tabernero desconfiado; debe un favor al grupo."
  }
]
```

**`active_statuses`** (array de strings):
```json
["Fatigado", "Bendición menor"]
```

**`previous_turn_snapshot`** (objeto con copia superficial de las columnas mutables de `game_states`, **excluyendo** un `previousTurnSnapshot` anidado para evitar recursión):
```json
{
  "location": "Posada del Roble",
  "currentObjective": "Hablar con el tabernero",
  "attributes": [],
  "inventory": [],
  "npcNotes": [],
  "activeStatuses": [],
  "capturedAt": "2026-12-26T20:30:00.000Z"
}
```

### 5.3 `messages.rpg_event`
Solo presente en turnos de `roleplay_game` cuando hubo tirada de dado y/o cambios sobre `game_states`.

```json
{
  "diceRoll": {
    "sides": 20,
    "rawRolls": [7, 15],
    "chosenRoll": 15,
    "modifier": 2,
    "total": 17,
    "difficulty": 14,
    "biasMode": "favorable",
    "outcome": "success"
  },
  "stateChanges": [
    {
      "target": "attribute",
      "key": "health",
      "delta": -2
    }
  ]
}
```
*(`diceRoll` y `stateChanges` pueden omitirse o ser `null` / `[]` si el turno solo actualizó texto como `location` o `currentObjective`.)*

---

## 6. Índices y políticas de integridad referencial

### 6.1 Índices recomendados

| Tabla | Índice | Tipo | Propósito |
| :--- | :--- | :--- | :--- |
| `sessions` | `(user_id, revoked_at, expires_at)` | B-Tree | Buscar sesiones vigentes y revocar sesiones del usuario |
| `ai_credentials` | `(user_id, provider)` | UNIQUE | Garantizar una credencial por proveedor y usuario |
| `characters` | `(status, visibility, created_at)` | B-Tree | Listar catálogo público activo sin archivados |
| `characters` | `(creator_id, status)` | B-Tree | Bandeja de personajes propios |
| `lorebook_entries` | `(character_id, is_enabled, priority)` | B-Tree | Recuperación rápida de reglas activas ordenadas |
| `chats` | `(user_id, last_activity_at DESC)` | B-Tree | Bandeja principal de chats ordenada |
| `chat_characters` | `(chat_id, character_id)` | UNIQUE | Evitar vincular el mismo personaje dos veces al mismo chat |
| `messages` | `(chat_id, sequence)` | UNIQUE | Garantizar orden determinista y sin colisiones por chat |
| `messages` | `(chat_id, status, sequence)` | B-Tree | Lectura del hilo visible (`valid`/`incomplete`) y ventana de contexto |
| `messages` | `(chat_id, status, is_summarized, sequence)` | B-Tree | Detección eficiente de mensajes pendientes de compactar |
| `memory_summaries` | `(chat_id, end_sequence)` | B-Tree | Obtener los últimos resúmenes en orden |

### 6.2 Resumen de comportamiento ante borrado (`ON DELETE`)

| Relación | Política | Motivo |
| :--- | :--- | :--- |
| `users` → `sessions`, `ai_credentials`, `personas`, `chats` | `CASCADE` | Limpieza completa de datos privados del usuario |
| `users` → `characters.creator_id` | `RESTRICT` | Evitar eliminar en cascada personajes vinculados a chats existentes |
| `characters` → `chat_characters.character_id` | `RESTRICT` | Los personajes se archivan lógicamente (`status = 'archived'`); nunca deben romper partidas abiertas |
| `characters` → `lorebook_entries`, `character_tags` | `CASCADE` | Datos subordinados únicamente a la ficha del personaje |
| `personas` → `chats.persona_id` | `SET NULL` | El chat conserva el texto en `persona_snapshot` aunque se borre la persona original |
| `chats` → `chat_characters`, `messages`, `game_states`, `memory_summaries` | `CASCADE` | Al eliminar un chat se eliminan todos sus registros dependientes |
| `chat_characters` → `messages.chat_character_id` | `SET NULL` | Preserva el mensaje si llegara a desvincularse un personaje del chat |

---

## 7. Invariantes de datos y reglas de persistencia

1. **Secuencia determinista en `messages`:** el cálculo de `sequence` no depende de `created_at` (mensajes rápidos pueden empatar). Al insertar un nuevo mensaje dentro de un chat, debe calcularse de forma transaccional (`MAX(sequence) + 1` bajo bloqueo de la fila de `chats`) para respetar `UNIQUE (chat_id, sequence)`.
2. **Invalidación sin borrado destructivo:** al editar el último mensaje del usuario o regenerar la última respuesta de la IA, los registros desplazados pasan a `status = 'invalidated'` y conservan su `sequence` original; las nuevas versiones se insertan con un `sequence` superior y `status = 'valid'`.
3. **Coherencia `GameState` ↔ `Chat`:** solo debe existir fila en `game_states` cuando `chats.mode = 'roleplay_game'`. Se valida en `RoleplayModule` al crear la partida (transacción única con `chats` + `chat_characters` + `game_states`).
4. **Respaldo de 1 turno:** antes de persistir cambios automáticos de un turno en `game_states`, se guarda el estado anterior en `previous_turn_snapshot` (sin anidamiento recursivo) dentro de la misma transacción.
5. **Aislamiento de secretos:** `ai_credentials.encrypted_api_key`, `sessions.token_hash` y `users.password_hash` no deben formar parte de ningún respaldo/exportación JSON ni de proyecciones generales de lectura.
6. **Portabilidad de archivos:** `characters.avatar_reference` y `image_generation_meta.referenceImageReference` almacenan rutas relativas cuando `avatar_source` es `s3_storage` o `ai_generated`, evitando acoplar los registros al host de MinIO o de un bucket específico.
7. **Reimportación sin colisiones:** un respaldo lógico JSON regenera todos los `uuid` mediante un mapa interno `oldId -> newId`, preservando relaciones entre `personas`, `tags`, `characters`, `lorebook_entries`, `chats`, `chat_characters`, `messages`, `game_states` y `memory_summaries`.
8. **Separación de preferencia vs. auditoría de modelo:** `chats.active_model_key` referencia la clave estable del diccionario en `AiModule`, mientras que `messages.provider_model_id` guarda la cadena literal que atendió ese turno.
9. **Fuera del esquema v1:** no existen tablas para NPCs secundarios, historial multi-turno de `game_states`, moderación/reportes, catálogo dinámico de estilos de imagen ni vectores de embeddings.