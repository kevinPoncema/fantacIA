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
| `OllamaUnreachableException` | `ollama_unreachable` | `503` | `true` | No fue posible conectar con el servidor local de Ollama. | Fallo de red o timeout al intentar invocar inferencia contra `OLLAMA_BASE_URL`. |

---

## 4. Archivos planificados por entidad o función lógica (se agregarán en cada fase)

### `common/exceptions/` *(transversal)*
- **`crypto.exceptions.ts`** *(activo — ver sección 3.1)*

### `ai/exceptions/`
- **`ai-provider.exceptions.ts`** *(activo — ver sección 3.5)*

### `shared/exceptions/`
- **`user.exceptions.ts`** *(activo — ver sección 3.2)*
- **`session.exceptions.ts`** *(activo — ver sección 3.3)*
- **`ai-credential.exceptions.ts`** *(activo — ver sección 3.4)*
- **`persona.exceptions.ts`:** `PersonaNotFoundException`.
- **`tag.exceptions.ts`:** `TagSlugAlreadyExistsException`, `InvalidTagIdsException`.
- **`character.exceptions.ts`:** `CharacterNotFoundException`, `CharacterPrivateException`, `CharacterArchivedException`.
- **`lorebook-entry.exceptions.ts`:** `LorebookEntryNotFoundException`.
- **`media.exceptions.ts`:** `S3StorageDisabledException`, `CostAcknowledgementRequiredException`, `InvalidObjectPathException`, `MediaNotFoundException`, `FileTooLargeException`, `UnsupportedMediaTypeException`.
- **`chat.exceptions.ts`:** `ChatNotFoundException`, `ChatModeMismatchException`, `NotLastUserTurnException`, `GenerationInProgressException`, `InvalidMaxOutputTokensException`.
- **`chat-character.exceptions.ts`:** `CharacterAlreadyInChatException`.
- **`backup.exceptions.ts`:** `UnsupportedSchemaVersionException`, `InvalidBackupPayloadException`.

### `roleplay/exceptions/`
- **`game-state.exceptions.ts`:** excepciones propias de lectura, validación y reversión de `GameState`.
- **`dice-roll.exceptions.ts`:** `InvalidRollTokenException`.

*(Cada archivo se trasladará a la sección 3 "Catálogo activo" únicamente cuando exista implementado en código, manteniendo sincronía exacta con `docs/diseño-api.md`.)*
