# Catálogo de Excepciones de Dominio

**Proyecto:** Plataforma web de chat y juego de rol con personajes de fantasía (BYOK)  
**Archivo:** `docs/excepciones-dominio.md`  
**Versión:** 1.0  
**Relacionado con:** `AGENTS.md`, `docs/arquitectura.md`, `docs/diseño-api.md`

---

## 1. Propósito y reglas obligatorias

Este documento es el **registro vivo** de todas las excepciones de dominio personalizadas del backend. Debe actualizarse cada vez que se agregue, modifique o retire una excepción en `backend/src/common/exceptions/` o en un módulo de dominio.

### Reglas de diseño
1. **Prohibido lanzar `new Error(...)` genérico** o excepciones HTTP de NestJS (`BadRequestException`, `InternalServerErrorException`, etc.) directamente dentro de servicios, helpers o adaptadores.
2. **Herencia obligatoria:** toda excepción de dominio extiende la clase base abstracta `DomainException` (`backend/src/common/exceptions/domain.exception.ts`).
3. **Un archivo por entidad o función lógica:** nunca agrupar todas las excepciones en un solo archivo. Cada archivo vive en `exceptions/` del módulo propietario (o en `common/exceptions/` si es transversal) y se nombra de forma semántica como `<entidad-o-funcion>.exceptions.ts`, **sin** incluir la palabra `domain` en el nombre (ej.: `crypto.exceptions.ts`, `character.exceptions.ts`, `dice-roll.exceptions.ts`).
4. **Contrato mínimo:**
   - `code`: identificador estable en inglés `snake_case`, alineado con `docs/diseño-api.md` cuando sea visible por HTTP/SSE.
   - `httpStatus`: código HTTP asociado para el mapeo automático en `HttpExceptionFilter`.
   - `userMessage`: mensaje amigable en **español**, seguro para mostrarse al usuario final (sin secretos, rutas internas ni detalles criptográficos).
   - `retryable`: booleano que indica si el cliente puede ofrecer reintento.
   - `details` *(opcional)*: lista estructurada de errores por campo (`{ field, reason }`).
5. **Sanitización:** el mensaje interno (`message`) nunca debe incluir API keys, encabezados `Authorization`, tokens opacos, `encryptedApiKey` ni `passwordHash`.
6. **Mapeo en frontera HTTP:** únicamente `HttpExceptionFilter` traduce `DomainException` al formato JSON estándar `{ error: { code, message, details?, retryable, requestId } }`.
7. **Validaciones y mapeos planos:** cuando un método valide varias condiciones, segmente entradas o mapee errores externos (ej. códigos HTTP de proveedores), dividir la lógica en métodos auxiliares `private` con retornos tempranos (*early throws*) y mapas declarativos (`Map`/`Record`) en lugar de cadenas o `if/else` anidados.

---

## 2. Clase base

- **Archivo:** `backend/src/common/exceptions/domain.exception.ts`
- **Clase:** `DomainException` (extiende `Error`, asigna `this.name = new.target.name` y preserva `Object.setPrototypeOf`).

---

## 3. Catálogo activo de excepciones

### 3.1 Criptografía y credenciales BYOK (`common/exceptions/crypto.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `InvalidMasterKeyException` | `invalid_master_key` | `500` | `false` | Error de configuración criptográfica del servidor. | `APP_MASTER_KEY` no decodifica exactamente a 32 bytes (256 bits) en base64. |
| `EmptySecretEncryptionException` | `empty_secret_value` | `400` | `false` | No es posible cifrar un valor secreto vacío. | Se intenta cifrar una API key o secreto vacío o con solo espacios. |
| `EmptyTokenHashException` | `empty_token_value` | `400` | `false` | No es posible procesar un token vacío. | Se intenta calcular el hash de un token vacío. |
| `InvalidEncryptedPayloadFormatException` | `invalid_encrypted_payload_format` | `500` | `false` | No fue posible validar el formato de la credencial almacenada. | El payload cifrado no tiene exactamente los 5 segmentos `v1:k1:<iv>:<tag>:<ciphertext>` o contiene segmentos vacíos. |
| `UnsupportedEncryptedPayloadVersionException` | `unsupported_encrypted_payload_version` | `500` | `false` | La versión o clave de cifrado de la credencial no es compatible. | La versión o el identificador de clave del payload no coinciden con los soportados (`v1`, `k1`). |
| `InvalidEncryptedPayloadDimensionsException` | `invalid_encrypted_payload_dimensions` | `500` | `false` | La credencial almacenada está dañada o incompleta. | El IV decodificado no mide 12 bytes, el `authTag` no mide 16 bytes o el ciphertext está vacío. |
| `EncryptedCredentialIntegrityException` | `encrypted_credential_integrity_failed` | `500` | `false` | No fue posible verificar la integridad de la credencial almacenada. | Falla la verificación `authTag` de AES-256-GCM al descifrar (manipulación o clave maestra distinta). |

### 3.2 Usuarios (`shared/exceptions/user.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `InvalidCredentialsException` | `invalid_credentials` | `401` | `false` | Correo o contraseña incorrectos. | El correo no existe o la contraseña no coincide con `passwordHash`. |
| `EmailAlreadyExistsException` | `email_already_exists` | `409` | `false` | Ya existe una cuenta registrada con ese correo electrónico. | Intento de registro con un correo ya existente (normalizado en minúsculas). |
| `UsernameAlreadyExistsException` | `username_already_exists` | `409` | `false` | Ese nombre de usuario ya está en uso. | Intento de registro o actualización de perfil con un `username` duplicado. |
| `UserNotFoundException` | `user_not_found` | `404` | `false` | No se encontró el usuario solicitado. | No existe el registro de usuario referenciado por el token. |

### 3.3 Sesiones (`shared/exceptions/session.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `InvalidOrExpiredSessionException` | `invalid_or_expired_session` | `401` | `false` | Tu sesión expiró. Vuelve a iniciar sesión. | Access JWT ausente/inválido/expirado, refresh cookie ausente/inválida o sesión revocada/expirada en BD. |
| `SessionNotFoundException` | `session_not_found` | `404` | `false` | No se encontró la sesión solicitada. | Se intenta revocar un `sessionId` inexistente o perteneciente a otro usuario. |

### 3.4 Credenciales BYOK (`shared/exceptions/ai-credential.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `ApiKeyRequiredException` | `api_key_required` | `400` | `false` | Debes proporcionar una API key para este proveedor. | Se intenta configurar o actualizar un proveedor que requiere clave (`openrouter`) sin API key. |
| `MissingApiKeyException` | `missing_api_key` | `400` | `false` | Debes configurar una API key activa para usar este proveedor. | Un flujo de IA requiere una credencial activa y el usuario no la tiene configurada. |

### 3.5 Proveedores IA (`ai/exceptions/ai-provider.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `InvalidProviderException` | `invalid_provider` | `400` | `false` | El proveedor seleccionado no es válido. | El parámetro `provider` no existe en `MODEL_CATALOG_REGISTRY`. |
| `InvalidModelForProviderException` | `invalid_model_for_provider` | `400` | `false` | El modelo elegido no pertenece o no está activo para ese proveedor. | `modelKey` no existe o tiene `isActive: false` para el proveedor indicado. |
| `ProviderApiKeyMissingException` | `missing_api_key` | `400` | `false` | Debes configurar una API key activa para usar este proveedor. | Se invoca `AiService` o `OpenRouterAdapter` para un proveedor que requiere API key sin clave descifrada. |
| `ProviderAuthFailedException` | `provider_auth_failed` | `502` | `false` | El proveedor rechazó tu API key. Revisa tu configuración. | El proveedor remoto responde HTTP `401` o `403`. |
| `InsufficientCreditsException` | `insufficient_credits` | `402` | `true` | Saldo insuficiente en el proveedor de IA. | El proveedor remoto responde HTTP `402`. |
| `RateLimitedException` | `rate_limited` | `429` | `true` | Demasiadas solicitudes al proveedor. Intenta de nuevo en unos segundos. | El proveedor remoto responde HTTP `429`. |
| `ProviderErrorException` | `provider_error` | `502` | `true` | El proveedor de IA devolvió un error inesperado. | Respuesta HTTP no exitosa, cuerpo vacío o fallo de red en OpenRouter/Ollama (sanitizado sin exponer claves ni cabeceras). |
| `OllamaUnreachableException` | `ollama_unreachable` | `503` | `true` | No fue posible conectar con el servidor local de Ollama. | Fallo de red o timeout al intentar invocar inferencia o gestión contra `OLLAMA_BASE_URL`. |
| `InvalidOllamaModelNameException` | `invalid_ollama_model_name` | `400` | `false` | El nombre del modelo de Ollama no es válido. | El identificador del modelo está vacío, supera 120 caracteres o contiene caracteres inválidos. |
| `OllamaModelNotFoundException` | `ollama_model_not_found` | `404` | `false` | No se encontró el modelo solicitado en Ollama. | Ollama responde `404` al descargar, liberar de memoria o eliminar el modelo indicado. |

### 3.6 Personas (`shared/exceptions/persona.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `PersonaNotFoundException` | `persona_not_found` | `404` | `false` | No se encontró el perfil Persona solicitado. | No existe la `Persona` o pertenece a otro usuario. |

### 3.7 Etiquetas (`shared/exceptions/tag.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `TagSlugAlreadyExistsException` | `tag_slug_already_exists` | `409` | `false` | Ya existe una etiqueta con ese identificador. | Se intenta crear una etiqueta cuyo slug normalizado ya existe. |
| `TagNotFoundException` | `tag_not_found` | `404` | `false` | No se encontró la etiqueta solicitada. | Se intenta eliminar un `tagId` inexistente. |
| `InvalidTagIdsException` | `invalid_tag_ids` | `400` | `false` | Una o más etiquetas seleccionadas no existen. | Al crear o editar un personaje se envían `tagIds` inválidos o inexistentes. |
| `InvalidTagSlugException` | `invalid_tag_slug` | `400` | `false` | El nombre o identificador de la etiqueta debe contener al menos un carácter alfanumérico. | El slug normalizado de una etiqueta nueva resulta vacío. |
| `TagInUseException` | `tag_in_use` | `403` | `false` | No puedes eliminar una etiqueta asociada a personajes de otros usuarios. | Se intenta eliminar una etiqueta vinculada a personajes creados por otros usuarios. |

### 3.8 Personajes (`shared/exceptions/character.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `CharacterNotFoundException` | `character_not_found` | `404` | `false` | No se encontró el personaje solicitado. | No existe el `characterId` indicado. |
| `CharacterPrivateException` | `character_private` | `403` | `false` | No tienes permiso para acceder a este personaje privado. | Un usuario distinto al creador intenta leer o vincular un personaje `private`. |
| `CharacterArchivedException` | `character_archived` | `400` | `false` | Este personaje está archivado y no puede usarse en nuevos chats. | Se intenta vincular un personaje `archived` a un chat. |
| `CharacterForbiddenException` | `character_forbidden` | `403` | `false` | Solo el creador puede modificar este personaje. | Un usuario distinto al creador intenta editar, archivar, restaurar o modificar lorebooks del personaje. |

### 3.9 Lorebooks (`shared/exceptions/lorebook-entry.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `LorebookEntryNotFoundException` | `lorebook_entry_not_found` | `404` | `false` | No se encontró la regla de mundo solicitada. | No existe la entrada `entryId` para ese personaje. |

### 3.10 Almacenamiento y media (`shared/exceptions/media.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `S3StorageDisabledException` | `s3_storage_disabled` | `403` | `false` | El almacenamiento de archivos y la generación de imágenes están desactivados. | `S3_ENABLED=false` y se intenta subir, leer, generar imagen o usar `avatarSource` `s3_storage`/`ai_generated`. |
| `CostAcknowledgementRequiredException` | `cost_acknowledgement_required` | `400` | `false` | Debes confirmar el aviso de costos antes de generar una imagen. | `costAcknowledged` no es `true` en `/api/media/generate-image`. |
| `InvalidObjectPathException` | `invalid_object_path` | `403` | `false` | La ruta del archivo solicitado no es válida. | Path traversal (`..`, `\`, ruta absoluta, byte nulo, prefijo no permitido) o intento de lectura/referencia de archivo privado de otro usuario. |
| `MediaNotFoundException` | `media_not_found` | `404` | `false` | No se encontró el archivo solicitado. | El objeto no existe en el bucket S3/MinIO. |
| `FileTooLargeException` | `file_too_large` | `413` | `false` | El archivo supera el tamaño máximo permitido. | El archivo subido supera `MEDIA_MAX_UPLOAD_MB`. |
| `UnsupportedMediaTypeException` | `unsupported_media_type` | `415` | `false` | Formato de imagen no soportado. Usa PNG, JPEG o WEBP. | Falta el archivo, su MIME no está permitido o los *magic bytes* no coinciden con el formato declarado. |
| `MediaStorageUnavailableException` | `media_storage_unavailable` | `503` | `true` | El servicio de almacenamiento de archivos no está disponible en este momento. | Fallo de red, autenticación o disponibilidad del servicio S3/MinIO distinto de `404`/`NoSuchKey`. |

### 3.11 Chats base (`shared/exceptions/chat.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `ChatNotFoundException` | `chat_not_found` | `404` | `false` | No se encontró la conversación solicitada. | No existe el `chatId` o pertenece a otro usuario. |
| `ChatModeMismatchException` | `chat_mode_mismatch` | `400` | `false` | Esta acción no corresponde al modo de la conversación. | Se invoca un endpoint de `standard_chat` sobre un chat `roleplay_game` (o viceversa). |
| `InvalidMaxOutputTokensException` | `invalid_max_output_tokens` | `400` | `false` | El límite de tokens de salida debe ser un entero positivo. | `maxOutputTokens` es menor que `1`. |
| `NotLastUserTurnException` | `not_last_user_turn` | `409` | `false` | Solo es posible editar o regenerar el último turno. | No existe un último turno válido de usuario o respuesta desplazable para editar/regenerar. |
| `GenerationInProgressException` | `generation_in_progress` | `409` | `true` | Ya hay una respuesta generándose para esta conversación. | Se solicita otro turno SSE mientras el mismo `chatId` mantiene bloqueo activo. |
| `NoIncompleteMessageException` | `no_incomplete_message` | `409` | `false` | No hay una respuesta incompleta disponible para continuar. | Se llama a `/continue/stream` sin que el último mensaje sea `assistant` con `status = "incomplete"`. |
| `NoRetryableMessageException` | `no_retryable_message` | `409` | `false` | No hay un último turno del usuario pendiente de respuesta. | Se llama a `/retry/stream` cuando el último mensaje válido no pertenece al usuario. |
| `EmptyMemoryDigestSourceException` | `empty_memory_digest_source` | `409` | `false` | No hay suficientes mensajes ni resúmenes en esta conversación para generar un resumen maestro. | Se llama a `POST /api/chats/:chatId/summaries/digest` en un chat sin resúmenes ni mensajes válidos. |

### 3.12 Personajes en chat (`shared/exceptions/chat-character.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `CharacterAlreadyInChatException` | `character_already_in_chat` | `409` | `false` | Ese personaje ya está vinculado a este chat. | Se intenta vincular dos veces el mismo `characterId` en un chat. |
| `ChatCharacterNotFoundException` | `chat_character_not_found` | `404` | `false` | No se encontró el personaje vinculado en esta conversación. | No existe el `chatCharacterId` en ese chat. |
| `LastActiveCharacterException` | `last_active_character_in_scene` | `409` | `false` | Debe haber al menos un personaje activo en la escena. | Se intenta pausar o desvincular el único personaje activo en escena del chat. |
| `PrimaryCharacterCannotBeRemovedException` | `primary_character_cannot_be_removed` | `409` | `false` | El personaje principal con el que se inició la conversación no se puede desvincular. | Se intenta desvincular el personaje `primary` o `game_master` con el que inició el chat. |

### 3.13 Respaldo JSON (`shared/exceptions/backup.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `UnsupportedSchemaVersionException` | `unsupported_schema_version` | `400` | `false` | La versión del archivo de respaldo no es compatible. | `schemaVersion` distinto de `"1.0"`. |
| `InvalidBackupPayloadException` | `invalid_backup_payload` | `400` | `false` | El archivo de respaldo JSON no tiene un formato válido. | Estructura raíz o sección `data` inválida al importar. |

### 3.13.1 Seeder del sistema (`shared/exceptions/system-seed.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `SystemSeedUserUnavailableException` | `system_seed_user_unavailable` | `500` | `false` | No fue posible preparar el catálogo global de personajes. | El usuario `system1` no existe tras intentar su inserción idempotente durante el arranque. |

### 3.14 Estado de juego de rol (`roleplay/exceptions/game-state.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `GameStateNotFoundException` | `game_state_not_found` | `404` | `false` | No se encontró la ficha de estado de esta partida. | No existe fila `game_states` asociada al chat. |

### 3.15 Tiradas de dado (`roleplay/exceptions/dice-roll.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `InvalidRollTokenException` | `invalid_roll_token` | `400` | `false` | La tirada de dado expiró o no es válida. | Firma HMAC inválida, token expirado, perteneciente a otro chat/usuario o ya consumido (replay). |

### 3.16 Servidor MCP (`mcp/exceptions/mcp.exceptions.ts`)

| Clase | `code` | HTTP | `retryable` | `userMessage` (es) | Cuándo se lanza |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `McpDisabledException` | `mcp_disabled` | `403` | `false` | El servidor MCP está desactivado en este entorno. | `MCP_ENABLED=false` al invocar `/api/mcp`. |
| `McpBasicAuthRequiredException` | `mcp_basic_auth_required` | `401` | `false` | Se requiere autenticación HTTP Basic válida para usar MCP. | Cabecera `Authorization: Basic ...` ausente, no es Basic o formato `identificador:contraseña` inválido en `/api/mcp`. |
| `McpInvalidOriginException` | `mcp_invalid_origin` | `403` | `false` | El origen de la solicitud MCP no está permitido. | La cabecera `Origin` enviada por el cliente no pertenece a `MCP_ALLOWED_ORIGINS`. |

---

## 4. Índice de archivos activos por módulo

### `common/exceptions/` *(transversal)*
- **`crypto.exceptions.ts`** *(activo — ver sección 3.1)*

### `ai/exceptions/`
- **`ai-provider.exceptions.ts`** *(activo — ver sección 3.5)*

### `shared/exceptions/`
- **`user.exceptions.ts`** *(activo — ver sección 3.2)*
- **`session.exceptions.ts`** *(activo — ver sección 3.3)*
- **`ai-credential.exceptions.ts`** *(activo — ver sección 3.4)*
- **`persona.exceptions.ts`** *(activo — ver sección 3.6)*
- **`tag.exceptions.ts`** *(activo — ver sección 3.7)*
- **`character.exceptions.ts`** *(activo — ver sección 3.8)*
- **`lorebook-entry.exceptions.ts`** *(activo — ver sección 3.9)*
- **`media.exceptions.ts`** *(activo — ver sección 3.10)*
- **`chat.exceptions.ts`** *(activo — ver sección 3.11)*
- **`chat-character.exceptions.ts`** *(activo — ver sección 3.12)*
- **`backup.exceptions.ts`** *(activo — ver sección 3.13)*
- **`system-seed.exceptions.ts`** *(activo — ver sección 3.13.1)*

### `roleplay/exceptions/`
- **`game-state.exceptions.ts`** *(activo — ver sección 3.14)*
- **`dice-roll.exceptions.ts`** *(activo — ver sección 3.15)*

### `mcp/exceptions/`
- **`mcp.exceptions.ts`** *(activo — ver sección 3.16)*

*(Mantener este catálogo sincronizado con `docs/diseño-api.md` cada vez que se agregue, modifique o retire una excepción.)*
