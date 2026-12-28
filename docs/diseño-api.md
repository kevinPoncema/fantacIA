# Documento de Diseño de API (REST + SSE)

**Proyecto:** Plataforma web de chat y juego de rol con personajes de fantasía (BYOK)  
**Archivo:** `docs/diseño-api.md`  
**Versión:** 1.0  
**Base URL:** `/api` (en desarrollo: `http://localhost:3000/api`; en Docker + Nginx: mismo origen `/api`)  
**Relacionado con:** `docs/requerimientos.md`, `docs/modelo-de-datos.md`, `docs/arquitectura.md`, `docs/catalogo-modelos.md`, `docs/excepciones-dominio.md`

---

## 1. Convenciones generales

### 1.1 Idioma y formato
- **Rutas, claves JSON, query params y valores enumerados:** inglés (`camelCase` en JSON y query params, `kebab-case` en rutas).
- **Textos orientados al usuario (`message` de error, `displayName`, etiquetas):** español.
- **IDs:** UUID v4 en formato string.
- **Fechas:** ISO-8601 UTC (`"2026-12-26T20:40:00.000Z"`).
- **Precisión monetaria:** `estimatedCostUsd` se serializa como `string` decimal (ej. `"0.00012000"`) o `null`, coherente con `numeric(12, 8)` devuelto por `node-postgres`.
- **Campos nulos:** siempre explícitos con `null` cuando aplique; no omitir claves estructurales en respuestas de entidad única.

### 1.2 Paginación estándar (listados)
Query params opcionales comunes: `page` (default `1`), `limit` (default `20`, máx. `100`).

```json
{
  "items": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 42,
    "totalPages": 3
  }
}
```

### 1.3 Formato estándar de error JSON
```json
{
  "error": {
    "code": "validation_error",
    "message": "Los datos enviados no son válidos.",
    "details": [
      {
        "field": "name",
        "reason": "El nombre no puede superar los 80 caracteres."
      }
    ],
    "retryable": false,
    "requestId": "req_01j9f8k2a4c7"
  }
}
```
*(`details` se incluye cuando existen errores de validación por campo; `retryable` indica si el cliente puede mostrar acción de reintento, por ejemplo ante fallos temporales del proveedor IA.)*

---

## 2. Autenticación JWT y cabeceras HTTP

### 2.1 Estrategia Access JWT + Refresh Token (sin Redis)
1. **Access Token (JWT):** vida corta (~15 minutos), firmado con `HS256` usando `JWT_ACCESS_SECRET` (clave independiente de `APP_MASTER_KEY`). Viaja en la cabecera `Authorization: Bearer <accessToken>`.
2. **Refresh Token:** vida larga (~7 días por defecto, configurable en `.env`), token opaco aleatorio o JWT firmado con `JWT_REFRESH_SECRET` cuyo hash se persiste en `sessions.token_hash`. Se entrega en cookie `HttpOnly` (`rp_refresh_token`, `SameSite=Lax`, `Path=/api/auth`, `Secure` en producción) para evitar acceso desde JavaScript en el navegador.
3. **Revocación inmediata:** al cerrar sesión se marca `sessions.revoked_at`. El servidor comprueba el estado de `sid` en `sessions` al refrescar y en operaciones críticas (guardar/borrar API keys), o en cada petición protegida (una lectura indexada por PK en PostgreSQL suele tardar < 1 ms en uso local/comunidad pequeña).
4. **Contenido permitido del payload del Access JWT:**
```json
{
  "sub": "8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10",
  "sid": "3a1b9c8d-7e6f-4d5c-8b4a-1e2f3a4b5c6d",
  "username": "kevin_rp",
  "jti": "9f8e7d6c-5b4a-4321-8765-abcdef123456",
  "iat": 1766781600,
  "exp": 1766782500
}
```
> **Regla estricta:** el JWT **no** incluye `apiKey`, `encryptedApiKey`, `passwordHash` ni `email`.

### 2.2 Cabeceras HTTP

| Cabecera | Dirección | Cuándo se usa | Valor / Ejemplo |
| :--- | :--- | :--- | :--- |
| `Authorization` | Request | Toda ruta protegida | `Bearer <accessToken>` |
| `Content-Type` | Request | Endpoints JSON | `application/json` |
| `Content-Type` | Request | Subida de archivo S3/MinIO | `multipart/form-data; boundary=...` |
| `Accept` | Request | Endpoints SSE de streaming | `text/event-stream` |
| `X-Request-Id` | Req / Res | Trazabilidad opcional (el servidor genera uno si falta) | `req_01j9f8k2a4c7` |
| `Cookie` | Request | Solo en `/api/auth/refresh` y `/api/auth/logout` | `rp_refresh_token=<token>` |
| `Set-Cookie` | Response | En `/api/auth/login`, `/register`, `/refresh` y `/logout` | `rp_refresh_token=...; HttpOnly; SameSite=Lax; Path=/api/auth` |
| `Cache-Control` | Response | Respuestas SSE | `no-cache, no-transform` |
| `X-Accel-Buffering` | Response | Respuestas SSE (desactiva buffer en Nginx) | `no` |
| `Content-Disposition` | Response | Exportaciones JSON | `attachment; filename="backup-2026-12-26.json"` |

---

## 3. Índice general de endpoints

| Módulo | Método | Ruta | Auth JWT | Descripción |
| :--- | :--- | :--- | :---: | :--- |
| **Auth** | `POST` | `/api/auth/register` | No | Registrar usuario, iniciar sesión y emitir tokens |
| **Auth** | `POST` | `/api/auth/login` | No | Iniciar sesión y emitir access JWT + refresh cookie |
| **Auth** | `POST` | `/api/auth/refresh` | Cookie | Rotar refresh token y emitir nuevo access JWT |
| **Auth** | `POST` | `/api/auth/logout` | Sí | Revocar sesión actual y limpiar cookie |
| **Auth** | `GET` | `/api/auth/me` | Sí | Obtener perfil del usuario autenticado |
| **Auth** | `PATCH` | `/api/auth/me` | Sí | Actualizar username o avatar de perfil |
| **Auth** | `GET` | `/api/auth/sessions` | Sí | Listar sesiones activas del usuario |
| **Auth** | `DELETE` | `/api/auth/sessions/:sessionId` | Sí | Revocar una sesión específica |
| **Settings** | `GET` | `/api/settings` | Sí | Consultar flags de entorno y credenciales enmascaradas |
| **Settings** | `PUT` | `/api/settings/credentials/:provider` | Sí | Guardar/rotar API key cifrada y modelo preferido |
| **Settings** | `PATCH` | `/api/settings/credentials/:provider` | Sí | Actualizar modelo preferido o `isActive` sin reenviar key |
| **Settings** | `DELETE` | `/api/settings/credentials/:provider` | Sí | Eliminar API key almacenada del proveedor |
| **AI** | `GET` | `/api/ai/catalog` | Sí | Diccionarios de proveedores, modelos (incluye `:free` dinámicos de OpenRouter y Ollama local) y estilos de imagen |
| **AI** | `GET` | `/api/ai/providers/openrouter/models/free` | Sí | Obtener dinámicamente y rankear los modelos gratuitos de chat de OpenRouter (con caché en memoria y respaldo local) |
| **AI** | `GET` | `/api/ai/providers/:provider/models` | Sí | Listar modelos de un proveedor |
| **AI** | `GET` | `/api/ai/providers/ollama/health` | Sí | Verificar disponibilidad de Ollama local |
| **AI** | `GET` | `/api/ai/providers/ollama/models/installed` | Sí | Listar modelos instalados en Ollama con detalles y estado en RAM (`/api/tags` + `/api/ps`) |
| **AI** | `POST` | `/api/ai/providers/ollama/models/pull/stream` | Sí | Descargar un modelo de Ollama con progreso SSE en tiempo real (`/api/pull`) |
| **AI** | `POST` | `/api/ai/providers/ollama/models/unload` | Sí | Liberar de memoria RAM un modelo cargado (`keep_alive: 0`) |
| **AI** | `DELETE` | `/api/ai/providers/ollama/models/:modelName` | Sí | Eliminar un modelo instalado en Ollama (`/api/delete`) |
| **Personas** | `GET` | `/api/personas` | Sí | Listar perfiles `Persona` del usuario |
| **Personas** | `POST` | `/api/personas` | Sí | Crear perfil `Persona` |
| **Personas** | `GET` | `/api/personas/:personaId` | Sí | Obtener detalle de una `Persona` |
| **Personas** | `PATCH` | `/api/personas/:personaId` | Sí | Editar perfil `Persona` |
| **Personas** | `DELETE` | `/api/personas/:personaId` | Sí | Eliminar `Persona` (`SET NULL` en chats) |
| **Tags** | `GET` | `/api/tags` | Sí | Listar etiquetas disponibles |
| **Tags** | `POST` | `/api/tags` | Sí | Crear etiqueta |
| **Tags** | `DELETE` | `/api/tags/:tagId` | Sí | Eliminar etiqueta |
| **Characters** | `GET` | `/api/characters` | Sí | Listar catálogo público y/o propios con filtros |
| **Characters** | `POST` | `/api/characters` | Sí | Crear personaje |
| **Characters** | `GET` | `/api/characters/:characterId` | Sí | Obtener ficha completa del personaje |
| **Characters** | `PATCH` | `/api/characters/:characterId` | Sí | Editar personaje (solo creador) |
| **Characters** | `DELETE` | `/api/characters/:characterId` | Sí | Borrado lógico (`status = "archived"`) |
| **Characters** | `POST` | `/api/characters/:characterId/restore` | Sí | Restaurar personaje archivado a `active` |
| **Lorebook** | `GET` | `/api/characters/:characterId/lorebook` | Sí | Listar reglas del mundo de un personaje |
| **Lorebook** | `POST` | `/api/characters/:characterId/lorebook` | Sí | Crear regla del mundo |
| **Lorebook** | `PATCH` | `/api/characters/:characterId/lorebook/:entryId` | Sí | Editar regla del mundo |
| **Lorebook** | `DELETE` | `/api/characters/:characterId/lorebook/:entryId` | Sí | Eliminar regla del mundo |
| **Media** | `POST` | `/api/media/upload` | Sí | Subir imagen a S3/MinIO (`S3_ENABLED=true`) |
| **Media** | `POST` | `/api/media/generate-image` | Sí | Generar avatar IA y guardarlo en S3/MinIO (`S3_ENABLED=true`) |
| **Media** | `GET` | `/api/media/object` | Sí | Servir objeto del bucket desde ruta relativa |
| **Chats (base)** | `GET` | `/api/chats` | Sí | Bandeja común de conversaciones y partidas |
| **Chats (base)** | `GET` | `/api/chats/:chatId` | Sí | Detalle general de un chat y sus personajes puente |
| **Chats (base)** | `PATCH` | `/api/chats/:chatId` | Sí | Actualizar título, modelo en caliente, `maxOutputTokens`, `diceBiasMode` |
| **Chats (base)** | `DELETE` | `/api/chats/:chatId` | Sí | Eliminar chat y registros dependientes |
| **Chats (base)** | `GET` | `/api/chats/:chatId/messages` | Sí | Historial paginado de mensajes |
| **Chats (base)** | `GET` | `/api/chats/:chatId/summaries` | Sí | Listar resúmenes episódicos (`MemorySummary`) |
| **Chats (base)** | `POST` | `/api/chats/:chatId/summaries/compact` | Sí | Disparar compactación manual de memoria (v2) |
| **Chats (base)** | `POST` | `/api/chats/:chatId/summaries/digest` | Sí | Generar resumen maestro editable (*resumen de resúmenes*) |
| **Chats (base)** | `GET` | `/api/chats/:chatId/usage` | Sí | Totales de tokens y costo estimado del chat |
| **ChatCharacters** | `GET` | `/api/chats/:chatId/characters` | Sí | Listar personajes vinculados al chat |
| **ChatCharacters** | `POST` | `/api/chats/:chatId/characters` | Sí | Vincular personaje adicional al chat |
| **ChatCharacters** | `PATCH` | `/api/chats/:chatId/characters/:chatCharacterId` | Sí | Cambiar rol, `isActiveInScene` o `localNotes` |
| **ChatCharacters** | `DELETE` | `/api/chats/:chatId/characters/:chatCharacterId` | Sí | Desvincular personaje del chat |
| **CharacterChat** | `POST` | `/api/character-chat/chats` | Sí | Crear chat en modo `standard_chat` |
| **CharacterChat** | `POST` | `/api/character-chat/chats/:chatId/continue` | Sí | Continuar conversación en chat nuevo con resumen maestro inicial |
| **CharacterChat** | `POST` | `/api/character-chat/chats/:chatId/messages/stream` | Sí | Enviar mensaje y recibir streaming SSE |
| **CharacterChat** | `POST` | `/api/character-chat/chats/:chatId/messages/retry/stream` | Sí | Reintentar último turno fallido sin duplicar mensaje |
| **CharacterChat** | `POST` | `/api/character-chat/chats/:chatId/messages/regenerate/stream` | Sí | Invalidar última respuesta IA y regenerar vía SSE |
| **CharacterChat** | `POST` | `/api/character-chat/chats/:chatId/messages/continue/stream` | Sí | Continuar respuesta `incomplete` vía SSE |
| **CharacterChat** | `PATCH` | `/api/character-chat/chats/:chatId/messages/last-user` | Sí | Editar último mensaje del usuario e invalidar el turno |
| **Roleplay** | `POST` | `/api/roleplay/chats` | Sí | Crear partida `roleplay_game` + `GameState` inicial |
| **Roleplay** | `POST` | `/api/roleplay/chats/:chatId/continue` | Sí | Continuar partida en chat nuevo clonando `GameState` y resumen maestro |
| **Roleplay** | `GET` | `/api/roleplay/chats/:chatId/game-state` | Sí | Leer ficha viva `GameState` |
| **Roleplay** | `PATCH` | `/api/roleplay/chats/:chatId/game-state` | Sí | Editar manualmente atributos, inventario, ubicación, NPCs |
| **Roleplay** | `POST` | `/api/roleplay/chats/:chatId/dice-rolls` | Sí | Tirar dado en servidor (azar real + sesgo + firma) |
| **Roleplay** | `POST` | `/api/roleplay/chats/:chatId/turns/stream` | Sí | Ejecutar turno GM con snapshot previo vía SSE |
| **Roleplay** | `POST` | `/api/roleplay/chats/:chatId/turns/retry/stream` | Sí | Reintentar último turno GM sin duplicar mensaje |
| **Roleplay** | `POST` | `/api/roleplay/chats/:chatId/turns/regenerate/stream` | Sí | Restaurar snapshot, invalidar última respuesta y regenerar |
| **Roleplay** | `POST` | `/api/roleplay/chats/:chatId/turns/continue/stream` | Sí | Continuar narración truncada (`incomplete`) vía SSE |
| **Roleplay** | `PATCH` | `/api/roleplay/chats/:chatId/turns/last-user` | Sí | Editar último mensaje del usuario y restaurar `GameState` |
| **Backup** | `GET` | `/api/backup/export/character/:characterId` | Sí | Exportar personaje, lorebooks y etiquetas en JSON |
| **Backup** | `GET` | `/api/backup/export/chat/:chatId` | Sí | Exportar partida autocontenida en JSON |
| **Backup** | `GET` | `/api/backup/export/full` | Sí | Exportar respaldo total del usuario (sin secretos) |
| **Backup** | `POST` | `/api/backup/import` | Sí | Importar respaldo JSON regenerando UUIDs |

---

## 4. Especificación detallada por módulo y entidad

### 4.1 Auth (`User` y `Session`)

#### `POST /api/auth/register`
- **Auth:** No.
- **Request Body:**
```json
{
  "username": "kevin_rp",
  "email": "usuario@ejemplo.com",
  "password": "PasswordSeguro123!"
}
```
- **Response `201 Created`** *(emite cookie `Set-Cookie: rp_refresh_token=...; HttpOnly; SameSite=Lax; Path=/api/auth`)*:
```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "tokenType": "Bearer",
  "expiresInSeconds": 900,
  "user": {
    "id": "8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10",
    "username": "kevin_rp",
    "email": "usuario@ejemplo.com",
    "avatarUrl": null,
    "createdAt": "2026-12-26T20:00:00.000Z",
    "updatedAt": "2026-12-26T20:00:00.000Z"
  }
}
```
- **Errores:** `409 Conflict` (`email_already_exists`, `username_already_exists`), `400 Bad Request` (`validation_error`).

#### `POST /api/auth/login`
- **Auth:** No.
- **Request Body:**
```json
{
  "email": "usuario@ejemplo.com",
  "password": "PasswordSeguro123!"
}
```
- **Response `200 OK`:** misma estructura que `register` + cookie `rp_refresh_token`.
- **Errores:** `401 Unauthorized` (`invalid_credentials`).

#### `POST /api/auth/refresh`
- **Auth:** cookie `rp_refresh_token` obligatoria. Rota el token (revoca o reemplaza el hash en `sessions`).
- **Request Body:** vacío.
- **Response `200 OK`:**
```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "tokenType": "Bearer",
  "expiresInSeconds": 900
}
```
- **Errores:** `401 Unauthorized` (`invalid_or_expired_session`).

#### `POST /api/auth/logout`
- **Auth:** `Authorization: Bearer <accessToken>` (+ cookie si existe).
- **Response `204 No Content`:** revoca la sesión en BD y limpia `rp_refresh_token` (`Max-Age=0`).

#### `GET /api/auth/me`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "id": "8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10",
  "username": "kevin_rp",
  "email": "usuario@ejemplo.com",
  "avatarUrl": null,
  "createdAt": "2026-12-26T20:00:00.000Z",
  "updatedAt": "2026-12-26T20:00:00.000Z"
}
```

#### `PATCH /api/auth/me`
- **Auth:** JWT.
- **Request Body:**
```json
{
  "username": "kevin_gm",
  "avatarUrl": "https://cdn.ejemplo.com/avatars/kevin.png"
}
```
- **Response `200 OK`:** objeto `user` actualizado (sin `passwordHash`).

#### `GET /api/auth/sessions`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "3a1b9c8d-7e6f-4d5c-8b4a-1e2f3a4b5c6d",
      "isCurrent": true,
      "deviceLabel": "Chrome en Linux",
      "createdAt": "2026-12-26T20:00:00.000Z",
      "expiresAt": "2027-01-02T20:00:00.000Z",
      "revokedAt": null
    }
  ]
}
```

#### `DELETE /api/auth/sessions/:sessionId`
- **Auth:** JWT.
- **Response `204 No Content`:** revoca la sesión si pertenece al usuario.

---

### 4.2 Settings (`AiCredential` y flags de entorno)

#### `GET /api/settings`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "isS3StorageEnabled": true,
  "credentials": [
    {
      "id": "4e9a2c10-2b3d-4c5e-9f10-1234567890ab",
      "provider": "openrouter",
      "hasApiKey": true,
      "keyMask": "sk-or-...9f4a",
      "preferredModelKey": "mimo-v2-6-flash",
      "isActive": true,
      "updatedAt": "2026-12-26T20:10:00.000Z"
    },
    {
      "id": null,
      "provider": "ollama",
      "hasApiKey": false,
      "keyMask": null,
      "preferredModelKey": "qwen-9b-local",
      "isActive": true,
      "updatedAt": null
    }
  ]
}
```

#### `PUT /api/settings/credentials/:provider`
Cifra `apiKey` con AES-256-GCM y guarda o reemplaza la credencial del proveedor (`openrouter` u `ollama`).
- **Auth:** JWT.
- **Request Body:**
```json
{
  "apiKey": "sk-or-v1-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "preferredModelKey": "mimo-v2-6-flash",
  "isActive": true
}
```
*(Para `ollama`, `apiKey` puede omitirse o enviarse como `null`.)*
- **Response `200 OK`:**
```json
{
  "id": "4e9a2c10-2b3d-4c5e-9f10-1234567890ab",
  "provider": "openrouter",
  "hasApiKey": true,
  "keyMask": "sk-or-...xxxx",
  "preferredModelKey": "mimo-v2-6-flash",
  "isActive": true,
  "updatedAt": "2026-12-26T20:15:00.000Z"
}
```
- **Errores:** `400 Bad Request` (`invalid_provider`, `invalid_model_for_provider`, `api_key_required`).

#### `PATCH /api/settings/credentials/:provider`
Actualiza preferencias sin reenviar ni tocar la API key cifrada.
- **Auth:** JWT.
- **Request Body:**
```json
{
  "preferredModelKey": "gemma-4-26b-a4b",
  "isActive": true
}
```
- **Response `200 OK`:** objeto `credential` enmascarado.

#### `DELETE /api/settings/credentials/:provider`
- **Auth:** JWT.
- **Response `204 No Content`.**

---

### 4.3 AiModule (Proveedores, diccionarios de modelos y estilos)

#### `GET /api/ai/catalog`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "providers": [
    {
      "provider": "openrouter",
      "displayName": "OpenRouter",
      "requiresApiKey": true,
      "models": [
        {
          "modelKey": "mimo-v2-6-flash",
          "displayName": "Xiaomi MiMo-V2.6-Flash",
          "providerModelId": "xiaomi/mimo-v2.6-flash",
          "supportsStructuredJson": true,
          "contextWindowTokens": 1000000,
          "isActive": true
        },
        {
          "modelKey": "gemma-4-31b",
          "displayName": "Google Gemma 4 31B",
          "providerModelId": "google/gemma-4-31b-it",
          "supportsStructuredJson": true,
          "contextWindowTokens": 262000,
          "isActive": true
        }
      ]
    },
    {
      "provider": "ollama",
      "displayName": "Ollama (Local)",
      "requiresApiKey": false,
      "models": [
        {
          "modelKey": "qwen-9b-local",
          "displayName": "Qwen 3.5 9B Local",
          "providerModelId": "qwen3.5:9b",
          "supportsStructuredJson": true,
          "contextWindowTokens": 256000,
          "isActive": true
        }
      ]
    }
  ],
  "imageStyles": [
    {
      "styleKey": "classic_bw_manga",
      "displayName": "Classic Black & White Manga"
    },
    {
      "styleKey": "flat_color_line_art",
      "displayName": "Line Art with Flat Colors"
    },
    {
      "styleKey": "vibrant_cartoon",
      "displayName": "Vibrant Cartoon Illustration"
    }
  ]
}
```
*(El frontend usa `modelKey` y `displayName` para el selector; `providerModelId` queda disponible para referencia y auditoría. Los modelos reales dependen del diccionario vigente en `src/ai/catalogs/`.)*

#### `GET /api/ai/providers/openrouter/models/free`
Consulta la API pública de OpenRouter (`GET https://openrouter.ai/api/v1/models`, sin requerir API key), filtra únicamente modelos gratuitos aptos para chat/rol (excluye audio/imagen/embeddings, `toolcall`, modelos `< 4B`, alias dinámicos `~` y variantes `reasoning`), los ordena con un puntaje determinista (ventana de contexto, soporte JSON estructurado, familia y tamaño) y deja `openrouter/free` al final como router de respaldo.

- **Auth:** JWT.
- **Query Params:** `refresh=false` (si es `true`, ignora el caché en memoria y consulta OpenRouter en vivo).
- **Caché:** 1 hora para respuestas `live`; 60 segundos de backoff para respaldo local si OpenRouter no responde.
- **Response `200 OK`:**
```json
{
  "provider": "openrouter",
  "source": "live",
  "fetchedAt": "2026-12-27T20:55:00.000Z",
  "expiresAt": "2026-12-27T21:55:00.000Z",
  "models": [
    {
      "modelKey": "glm-5-3-free",
      "displayName": "Z.ai GLM 5.3 (Gratis)",
      "providerModelId": "z-ai/glm-5.3:free",
      "supportsStructuredJson": true,
      "contextWindowTokens": 1048576,
      "isActive": true
    },
    {
      "modelKey": "openrouter-free",
      "displayName": "OpenRouter Free (Auto)",
      "providerModelId": "openrouter/free",
      "supportsStructuredJson": false,
      "contextWindowTokens": 200000,
      "isActive": true
    }
  ]
}
```
*(Si OpenRouter no está disponible y no hay caché vivo previo, devuelve `source: "fallback_catalog"` usando las entradas `:free` activas de `openrouter-models.catalog.ts`.)*

#### `GET /api/ai/providers/:provider/models`
- **Auth:** JWT.
- **Query Params:** `includeInactive=false`, `structuredJsonOnly=false`.
- **Response `200 OK`:**
```json
{
  "provider": "openrouter",
  "models": [
    {
      "modelKey": "mimo-v2-6-flash",
      "displayName": "Xiaomi MiMo-V2.6-Flash",
      "providerModelId": "xiaomi/mimo-v2.6-flash",
      "supportsStructuredJson": true,
      "contextWindowTokens": 1000000,
      "isActive": true
    }
  ]
}
```
- **Errores:** `400 Bad Request` (`invalid_provider`).

#### `GET /api/ai/providers/ollama/health`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "provider": "ollama",
  "isReachable": true,
  "installedModelIds": ["qwen3.5:9b", "dolphin3:8b"],
  "checkedAt": "2026-12-26T20:20:00.000Z"
}
```

---

### 4.4 Personas (`Persona`)

#### `GET /api/personas`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "11111111-2222-4333-8444-555555555555",
      "name": "Kael",
      "pronouns": "él",
      "description": "Explorador taciturno que lleva un mapa incompleto de las ruinas.",
      "createdAt": "2026-12-26T20:05:00.000Z",
      "updatedAt": "2026-12-26T20:05:00.000Z"
    }
  ]
}
```

#### `POST /api/personas`
- **Auth:** JWT.
- **Request Body:**
```json
{
  "name": "Kael",
  "pronouns": "él",
  "description": "Explorador taciturno que lleva un mapa incompleto de las ruinas."
}
```
- **Response `201 Created`:** objeto `Persona` completo.

#### `GET /api/personas/:personaId`
- **Auth:** JWT.
- **Response `200 OK`:** objeto `Persona`.
- **Errores:** `404 Not Found` (`persona_not_found`).

#### `PATCH /api/personas/:personaId`
- **Auth:** JWT. (No altera `personaSnapshot` en chats ya creados.)
- **Request Body:** parcial (`name`, `pronouns`, `description`).
- **Response `200 OK`:** objeto `Persona` actualizado.

#### `DELETE /api/personas/:personaId`
- **Auth:** JWT.
- **Response `204 No Content`.** *(En `chats`, `persona_id` pasa a `null` y `persona_snapshot` se conserva.)*

---

### 4.5 Tags (`Tag`)

#### `GET /api/tags`
- **Auth:** JWT.
- **Query Params:** `search` (opcional).
- **Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "a1b2c3d4-1111-4222-8333-999988887777",
      "name": "Fantasía",
      "slug": "fantasy"
    }
  ]
}
```

#### `POST /api/tags`
- **Auth:** JWT.
- **Request Body:**
```json
{
  "name": "Fantasía oscura",
  "slug": "dark-fantasy"
}
```
*(Si `slug` se omite, el backend lo normaliza desde `name`.)*
- **Response `201 Created`:** objeto `Tag`.
- **Errores:** `409 Conflict` (`tag_slug_already_exists`).

#### `DELETE /api/tags/:tagId`
- **Auth:** JWT.
- **Response `204 No Content`.**

---

### 4.6 Characters (`Character` y `CharacterTag`)

#### `GET /api/characters`
- **Auth:** JWT.
- **Query Params:**
  - `scope`: `"all"` (públicos activos + propios), `"public"` (solo públicos activos), `"mine"` (propios, incluye archivados si `status=archived`)
  - `status`: `"active"` | `"archived"` (default `"active"`)
  - `suggestedMode`: `"standard_chat"` | `"roleplay_game"`
  - `tag`: slug de etiqueta (repetible o separado por comas)
  - `search`: texto en `name` o `introduction`
  - `page`, `limit`
- **Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "c7b8a9d0-1234-4567-89ab-cdef01234567",
      "creatorId": "8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10",
      "name": "Lyra de Ceniza",
      "introduction": "Guardiana de una biblioteca sellada bajo las montañas.",
      "personality": "Analítica, serena y protectora con los archivos prohibidos.",
      "welcomeMessage": "*Cierra un tomo polvoriento al escuchar tus pasos.* No deberías haber encontrado esta puerta...",
      "suggestedMode": "standard_chat",
      "visibility": "public",
      "allowDerivatives": true,
      "status": "active",
      "avatarSource": "s3_storage",
      "avatarReference": "avatars/8d4c1c2e/lyra.png",
      "avatarUrl": "/api/media/object?path=avatars%2F8d4c1c2e%2Flyra.png",
      "imageGenerationMeta": {
        "subjectPresentation": "female",
        "description": "Túnica oscura, ojos plateados, iluminación de vela.",
        "styleKey": "flat_color_line_art",
        "referenceImageReference": null
      },
      "tags": [
        {
          "id": "a1b2c3d4-1111-4222-8333-999988887777",
          "name": "Fantasía",
          "slug": "fantasy"
        }
      ],
      "createdAt": "2026-12-26T20:12:00.000Z",
      "updatedAt": "2026-12-26T20:12:00.000Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```
*(Nota: `avatarUrl` es una propiedad calculada de respuesta: igual a `avatarReference` si `avatarSource = "external_url"`, o la ruta relativa hacia `/api/media/object` cuando proviene de S3/MinIO.)*

#### `POST /api/characters`
- **Auth:** JWT.
- **Request Body:**
```json
{
  "name": "Lyra de Ceniza",
  "introduction": "Guardiana de una biblioteca sellada bajo las montañas.",
  "personality": "Analítica, serena y protectora con los archivos prohibidos.",
  "welcomeMessage": "*Cierra un tomo polvoriento al escuchar tus pasos.* No deberías haber encontrado esta puerta...",
  "suggestedMode": "standard_chat",
  "visibility": "public",
  "allowDerivatives": true,
  "avatarSource": "external_url",
  "avatarReference": "https://cdn.ejemplo.com/lyra.png",
  "imageGenerationMeta": null,
  "tagIds": ["a1b2c3d4-1111-4222-8333-999988887777"]
}
```
- **Response `201 Created`:** objeto `Character` completo.
- **Errores:** `400 Bad Request` (`validation_error`, `invalid_tag_ids`), `403 Forbidden` (`s3_storage_disabled` si `avatarSource` es `s3_storage` o `ai_generated` con `S3_ENABLED=false`).

#### `GET /api/characters/:characterId`
- **Auth:** JWT. (Un personaje `private` solo es accesible por su `creatorId`.)
- **Response `200 OK`:** objeto `Character` completo (incluye `lorebookEntryCount: 3`).
- **Errores:** `404 Not Found` (`character_not_found`), `403 Forbidden` (`character_private`).

#### `PATCH /api/characters/:characterId`
- **Auth:** JWT (solo `creatorId`).
- **Request Body:** subconjunto de campos de creación (`tagIds` reemplaza el conjunto de etiquetas si se envía).
- **Response `200 OK`:** objeto `Character` actualizado.

#### `DELETE /api/characters/:characterId` (borrado lógico)
- **Auth:** JWT (solo `creatorId`). Cambia `status` a `"archived"`; no borra chats existentes.
- **Response `200 OK`:**
```json
{
  "id": "c7b8a9d0-1234-4567-89ab-cdef01234567",
  "status": "archived",
  "updatedAt": "2026-12-26T20:25:00.000Z"
}
```

#### `POST /api/characters/:characterId/restore`
- **Auth:** JWT (solo `creatorId`). Cambia `status` a `"active"`.
- **Response `200 OK`:**
```json
{
  "id": "c7b8a9d0-1234-4567-89ab-cdef01234567",
  "status": "active",
  "updatedAt": "2026-12-26T20:26:00.000Z"
}
```

---

### 4.7 Lorebook (`LorebookEntry`)

#### `GET /api/characters/:characterId/lorebook`
- **Auth:** JWT (personaje público o propio).
- **Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "77777777-8888-4999-8aaa-bbbbbbbbbbbb",
      "characterId": "c7b8a9d0-1234-4567-89ab-cdef01234567",
      "title": "El Sello de Ceniza",
      "content": "El sello solo se abre pronunciando el juramento de los tres archiveros.",
      "keywords": ["sello", "juramento", "puerta"],
      "priority": 10,
      "isEnabled": true,
      "createdAt": "2026-12-26T20:14:00.000Z",
      "updatedAt": "2026-12-26T20:14:00.000Z"
    }
  ]
}
```

#### `POST /api/characters/:characterId/lorebook`
- **Auth:** JWT (solo creador del personaje).
- **Request Body:**
```json
{
  "title": "El Sello de Ceniza",
  "content": "El sello solo se abre pronunciando el juramento de los tres archiveros.",
  "keywords": ["sello", "juramento", "puerta"],
  "priority": 10,
  "isEnabled": true
}
```
- **Response `201 Created`:** objeto `LorebookEntry`.

#### `PATCH /api/characters/:characterId/lorebook/:entryId`
- **Auth:** JWT (solo creador).
- **Request Body:** parcial (`title`, `content`, `keywords`, `priority`, `isEnabled`).
- **Response `200 OK`:** objeto `LorebookEntry` actualizado.

#### `DELETE /api/characters/:characterId/lorebook/:entryId`
- **Auth:** JWT (solo creador).
- **Response `204 No Content`.**

---

### 4.8 Media y almacenamiento S3/MinIO (`S3_ENABLED`)

#### `POST /api/media/upload`
- **Auth:** JWT. Requiere `S3_ENABLED=true`.
- **Headers:** `Content-Type: multipart/form-data`.
- **Form fields:**
  - `file`: imagen (`image/png`, `image/jpeg`, `image/webp`; tamaño máximo configurable en `.env`, p. ej. 5 MB).
  - `purpose`: `"character_avatar"` | `"character_reference"` | `"user_avatar"`.
- **Response `201 Created`:**
```json
{
  "avatarSource": "s3_storage",
  "objectPath": "avatars/8d4c1c2e/9d4f2a1b.webp",
  "url": "/api/media/object?path=avatars%2F8d4c1c2e%2F9d4f2a1b.webp",
  "mimeType": "image/webp",
  "sizeBytes": 184320
}
```
- **Errores:** `403 Forbidden` (`s3_storage_disabled`), `413 Payload Too Large` (`file_too_large`), `415 Unsupported Media Type` (`unsupported_media_type`).

#### `POST /api/media/generate-image`
Genera una imagen usando la API key del usuario en el proveedor configurado y persiste el resultado en S3/MinIO. Requiere `S3_ENABLED=true` **y** confirmación explícita del popup de costos (`costAcknowledged: true`).
- **Auth:** JWT.
- **Request Body:**
```json
{
  "provider": "openrouter",
  "modelKey": "image-gen-default",
  "costAcknowledged": true,
  "subjectPresentation": "female",
  "styleKey": "flat_color_line_art",
  "description": "Armadura ligera de cuero oscuro, expresión serena, luz de antorcha.",
  "referenceImageReference": null
}
```
- **Response `201 Created`:**
```json
{
  "avatarSource": "ai_generated",
  "objectPath": "avatars/8d4c1c2e/gen-a4b2c9.png",
  "url": "/api/media/object?path=avatars%2F8d4c1c2e%2Fgen-a4b2c9.png",
  "providerModelId": "provider/image-model-id",
  "estimatedCostUsd": "0.02000000",
  "imageGenerationMeta": {
    "subjectPresentation": "female",
    "description": "Armadura ligera de cuero oscuro, expresión serena, luz de antorcha.",
    "styleKey": "flat_color_line_art",
    "referenceImageReference": null
  }
}
```
- **Errores:** `403 Forbidden` (`s3_storage_disabled`), `400 Bad Request` (`cost_acknowledgement_required`, `missing_api_key`), `402 Payment Required` / `502 Bad Gateway` (`insufficient_credits`, `provider_error`).

#### `GET /api/media/object`
Sirve de forma segura un archivo desde S3/MinIO sin exponer credenciales ni acoplar las entidades al host del bucket.
- **Auth:** JWT.
- **Query Params:** `path` (ruta relativa validada contra *path traversal*).
- **Response `200 OK`:** binario de la imagen con `Content-Type` correspondiente y `Cache-Control: private, max-age=3600`.
- **Errores:** `403 Forbidden` (`s3_storage_disabled`, `invalid_object_path`), `404 Not Found` (`media_not_found`).

---

### 4.9 Chats base, mensajes, memoria y consumo (`Shared`)

#### `GET /api/chats`
- **Auth:** JWT.
- **Query Params:** `mode` (`"standard_chat"` | `"roleplay_game"`), `search`, `page`, `limit`.
- **Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "0f8fad5b-d9cb-469f-a165-70867728950e",
      "title": "El archivo bajo la montaña",
      "mode": "standard_chat",
      "activeProvider": "openrouter",
      "activeModelKey": "mimo-v2-6-flash",
      "maxOutputTokens": 600,
      "diceBiasMode": "fair",
      "characters": [
        {
          "chatCharacterId": "55555555-6666-4777-8888-999999999999",
          "characterId": "c7b8a9d0-1234-4567-89ab-cdef01234567",
          "name": "Lyra de Ceniza",
          "avatarUrl": "/api/media/object?path=avatars%2F8d4c1c2e%2Flyra.png",
          "roleInChat": "primary",
          "isActiveInScene": true
        }
      ],
      "lastActivityAt": "2026-12-26T20:30:00.000Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

#### `GET /api/chats/:chatId`
- **Auth:** JWT (dueño del chat).
- **Response `200 OK`:**
```json
{
  "id": "0f8fad5b-d9cb-469f-a165-70867728950e",
  "userId": "8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10",
  "personaId": "11111111-2222-4333-8444-555555555555",
  "personaSnapshot": "Nombre: Kael (él). Explorador taciturno que lleva un mapa incompleto de las ruinas.",
  "title": "El archivo bajo la montaña",
  "mode": "standard_chat",
  "activeProvider": "openrouter",
  "activeModelKey": "mimo-v2-6-flash",
  "maxOutputTokens": 600,
  "diceBiasMode": "fair",
  "lastActivityAt": "2026-12-26T20:30:00.000Z",
  "createdAt": "2026-12-26T20:20:00.000Z",
  "updatedAt": "2026-12-26T20:30:00.000Z",
  "characters": [
    {
      "id": "55555555-6666-4777-8888-999999999999",
      "characterId": "c7b8a9d0-1234-4567-89ab-cdef01234567",
      "name": "Lyra de Ceniza",
      "avatarUrl": "/api/media/object?path=avatars%2F8d4c1c2e%2Flyra.png",
      "status": "active",
      "roleInChat": "primary",
      "isActiveInScene": true,
      "localNotes": null
    }
  ]
}
```

#### `PATCH /api/chats/:chatId`
Permite cambiar título, **modelo en caliente**, `maxOutputTokens` y `diceBiasMode`. *(No permite cambiar `mode`.)*
- **Auth:** JWT (dueño del chat).
- **Request Body:**
```json
{
  "title": "Archivo de Ceniza — Acto I",
  "activeProvider": "ollama",
  "activeModelKey": "qwen-9b-local",
  "maxOutputTokens": 800,
  "diceBiasMode": "favorable"
}
```
- **Response `200 OK`:** objeto `Chat` actualizado.
- **Errores:** `400 Bad Request` (`invalid_model_for_provider`, `invalid_max_output_tokens`).

#### `DELETE /api/chats/:chatId`
- **Auth:** JWT (dueño del chat).
- **Response `204 No Content`.**

#### `GET /api/chats/:chatId/messages`
- **Auth:** JWT (dueño del chat).
- **Query Params:**
  - `includeInvalidated`: `false` (default; devuelve `valid` e `incomplete`, y `failed` si se solicita con `includeFailed=true`)
  - `includeFailed`: `false`
  - `afterSequence` / `beforeSequence` (paginación por cursor secuencial; **sin `afterSequence` devuelve los mensajes más recientes invertidos a orden cronológico `ASC`**, permitiendo cargar p. ej. los últimos `50` al abrir y bloques de `100` hacia atrás con `beforeSequence` al hacer scroll hacia arriba)
  - `limit`: default `50`, máx. `200`
- **Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "e1d2c3b4-1111-4222-8333-444455556666",
      "chatId": "0f8fad5b-d9cb-469f-a165-70867728950e",
      "chatCharacterId": "55555555-6666-4777-8888-999999999999",
      "sequence": 1,
      "senderRole": "assistant",
      "content": "*Cierra un tomo polvoriento al escuchar tus pasos.* No deberías haber encontrado esta puerta...",
      "status": "valid",
      "providerModelId": null,
      "promptTokens": null,
      "completionTokens": null,
      "estimatedCostUsd": null,
      "rpgEvent": null,
      "isSummarized": false,
      "createdAt": "2026-12-26T20:20:00.000Z"
    }
  ],
  "meta": {
    "hasMore": false,
    "lastSequence": 1
  }
}
```

#### `GET /api/chats/:chatId/summaries`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "99998888-7777-4666-8555-444433332222",
      "chatId": "0f8fad5b-d9cb-469f-a165-70867728950e",
      "summaryText": "Kael negoció acceso al segundo nivel de la biblioteca entregando un fragmento del mapa.",
      "startSequence": 2,
      "endSequence": 14,
      "tokenCount": 24,
      "createdAt": "2026-12-26T20:45:00.000Z"
    }
  ]
}
```

#### `POST /api/chats/:chatId/summaries/compact` *(trigger manual / v2)*
- **Auth:** JWT. Compacta mensajes antiguos fuera de la ventana reciente aún con `isSummarized = false`.
- **Response `201 Created`:** objeto `MemorySummary` creado (o `204 No Content` si no hay suficientes mensajes pendientes).

#### `POST /api/chats/:chatId/summaries/digest`
- **Auth:** JWT. Consolida todos los resúmenes episódicos (`MemorySummary`) existentes y los mensajes válidos sin resumir en un **resumen maestro editable** (*resumen de resúmenes*) usando el modelo de tareas internas. No modifica la conversación origen.
- **Response `200 OK`:**
```json
{
  "summaryText": "- Resumen consolidado de trama, relaciones, acuerdos y situación actual...",
  "sourceSummaryCount": 8,
  "sourceMessageCount": 14
}
```
- **Errores:** `409 Conflict` (`empty_memory_digest_source`) si el chat no tiene ni resúmenes ni mensajes válidos.

#### `GET /api/chats/:chatId/usage`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "chatId": "0f8fad5b-d9cb-469f-a165-70867728950e",
  "totalMessagesCount": 18,
  "totalPromptTokens": 9420,
  "totalCompletionTokens": 3180,
  "totalEstimatedCostUsd": "0.00142000",
  "byModel": [
    {
      "providerModelId": "xiaomi/mimo-v2.6-flash",
      "messageCount": 9,
      "promptTokens": 9420,
      "completionTokens": 3180,
      "estimatedCostUsd": "0.00142000"
    }
  ]
}
```

---

### 4.10 ChatCharacters (Tabla puente N:M)

#### `GET /api/chats/:chatId/characters`
- **Auth:** JWT.
- **Response `200 OK`:** lista `characters` con la misma forma que en `GET /api/chats/:chatId`.

#### `POST /api/chats/:chatId/characters`
- **Auth:** JWT.
- **Request Body:**
```json
{
  "characterId": "d2e3f4a5-1234-4567-89ab-cdef01234567",
  "roleInChat": "companion",
  "isActiveInScene": true,
  "localNotes": "Conoce la entrada trasera del santuario."
}
```
- **Response `201 Created`:** fila `ChatCharacter` con nombre y avatar del personaje.
- **Errores:** `409 Conflict` (`character_already_in_chat`), `403 Forbidden` (`character_private`), `400 Bad Request` (`character_archived`).

#### `PATCH /api/chats/:chatId/characters/:chatCharacterId`
- **Auth:** JWT.
- **Request Body:**
```json
{
  "roleInChat": "primary",
  "isActiveInScene": false,
  "localNotes": "Permanece vigilando el campamento."
}
```
- **Response `200 OK`:** objeto `ChatCharacter` actualizado.

#### `DELETE /api/chats/:chatId/characters/:chatCharacterId`
- **Auth:** JWT.
- **Response `204 No Content`.** *(No borra mensajes previos; `chat_character_id` queda en `null`.)*

---

### 4.11 CharacterChatModule (`standard_chat`)

#### `POST /api/character-chat/chats`
Crea un chat en modo `standard_chat`, congela `personaSnapshot` y añade el `welcomeMessage` del personaje principal como `sequence = 1` (opcional vía `includeWelcomeMessage`).
- **Auth:** JWT.
- **Request Body:**
```json
{
  "title": "Encuentro en la biblioteca",
  "characterIds": ["c7b8a9d0-1234-4567-89ab-cdef01234567"],
  "personaId": "11111111-2222-4333-8444-555555555555",
  "activeProvider": "openrouter",
  "activeModelKey": "mimo-v2-6-flash",
  "maxOutputTokens": 600,
  "includeWelcomeMessage": true
}
```
- **Response `201 Created`:** objeto `Chat` completo (igual que `GET /api/chats/:chatId`) + `initialMessages: [...]`.
- **Errores:** `400 Bad Request` (`character_archived`, `invalid_model_for_provider`), `403 Forbidden` (`character_private`).

#### `POST /api/character-chat/chats/:chatId/messages/stream`
- **Auth:** JWT.
- **Headers:** `Accept: text/event-stream`, `Content-Type: application/json`.
- **Request Body:**
```json
{
  "content": "*Muestro el fragmento de pergamino.* Solo busco traducir esta inscripción."
}
```
- **Response `200 OK` (`text/event-stream`):** flujo SSE descrito en la sección 5.
- **Errores previos al stream:** `404 Not Found` (`chat_not_found`), `400 Bad Request` (`chat_mode_mismatch`, `missing_api_key`), `409 Conflict` (`generation_in_progress`).

#### `POST /api/character-chat/chats/:chatId/messages/retry/stream`
Reutiliza el último mensaje válido del usuario sin duplicarlo (tras error `failed` o edición previa con `PATCH .../last-user`).
- **Auth:** JWT.
- **Headers:** `Accept: text/event-stream`.
- **Request Body:** vacío (`{}`).
- **Response `200 OK` (`text/event-stream`):** flujo SSE.

#### `POST /api/character-chat/chats/:chatId/messages/regenerate/stream`
Marca la última respuesta `valid`/`incomplete` de la IA como `invalidated` y genera una nueva sobre el último mensaje válido del usuario.
- **Auth:** JWT.
- **Headers:** `Accept: text/event-stream`.
- **Request Body:** vacío (`{}`).
- **Response `200 OK` (`text/event-stream`):** flujo SSE.

#### `POST /api/character-chat/chats/:chatId/messages/continue/stream`
Continúa una última respuesta con `status = "incomplete"`.
- **Auth:** JWT.
- **Headers:** `Accept: text/event-stream`.
- **Request Body:** vacío (`{}`).
- **Response `200 OK` (`text/event-stream`):** flujo SSE (anexa el texto o crea versión continua según lógica interna y devuelve `status: "valid"` o `"incomplete"` en `done`).

#### `PATCH /api/character-chat/chats/:chatId/messages/last-user`
Edita únicamente el **último turno** del usuario: invalida el mensaje original y cualquier respuesta de IA posterior de ese turno, e inserta el texto editado como nuevo mensaje `valid`. Luego el cliente llama a `/retry/stream`.
- **Auth:** JWT.
- **Request Body:**
```json
{
  "content": "*Dejo el pergamino sobre la mesa con cautela.* Necesito tu ayuda para descifrar esto."
}
```
- **Response `200 OK`:**
```json
{
  "invalidatedMessageIds": [
    "f1a2b3c4-1111-4222-8333-444455556666",
    "f2a2b3c4-1111-4222-8333-444455556666"
  ],
  "userMessage": {
    "id": "f3a2b3c4-1111-4222-8333-444455556666",
    "sequence": 6,
    "senderRole": "user",
    "content": "*Dejo el pergamino sobre la mesa con cautela.* Necesito tu ayuda para descifrar esto.",
    "status": "valid",
    "createdAt": "2026-12-26T20:38:00.000Z"
  },
  "requiresResponseRetry": true
}
```
- **Errores:** `409 Conflict` (`not_last_user_turn`).

#### `POST /api/character-chat/chats/:chatId/continue`
Crea un nuevo chat `standard_chat` conservando participantes, `personaSnapshot`, modelo y `maxOutputTokens` del chat origen, e inserta `summaryText` como su primera `MemorySummary` (`startSequence: 1, endSequence: 1`) dentro de la misma transacción. El chat original permanece intacto como archivo.
- **Auth:** JWT.
- **Request Body:**
```json
{
  "title": "Acto II — Continuación",
  "summaryText": "- Resumen maestro revisado por el usuario..."
}
```
- **Response `201 Created`:** objeto `Chat` creado + `initialMessages: []`.
- **Errores:** `400 Bad Request` (`chat_mode_mismatch`), `404 Not Found` (`chat_not_found`).

---

### 4.12 RoleplayModule (`roleplay_game`)

#### `POST /api/roleplay/chats`
Crea transaccionalmente `Chat` (`mode = "roleplay_game"`), los registros `ChatCharacter` y la fila inicial 1:1 en `GameState`.
- **Auth:** JWT.
- **Request Body:**
```json
{
  "title": "Las Ruinas del Alba",
  "personaId": "11111111-2222-4333-8444-555555555555",
  "participants": [
    {
      "characterId": "c7b8a9d0-1234-4567-89ab-cdef01234567",
      "roleInChat": "game_master",
      "isActiveInScene": true,
      "localNotes": null
    }
  ],
  "activeProvider": "openrouter",
  "activeModelKey": "mimo-v2-6-flash",
  "maxOutputTokens": 700,
  "diceBiasMode": "favorable",
  "includeWelcomeMessage": true,
  "initialGameState": {
    "location": "Bosque de Ceniza",
    "currentObjective": "Encontrar la llave del santuario",
    "attributes": [
      {
        "key": "health",
        "name": "Vida",
        "description": "Vitalidad física del jugador.",
        "currentValue": 20,
        "maxValue": 20
      },
      {
        "key": "wits",
        "name": "Ingenio",
        "description": "Capacidad para resolver acertijos o percibir engaños.",
        "currentValue": 3,
        "maxValue": null
      }
    ],
    "inventory": [
      {
        "name": "Daga de hierro",
        "quantity": 1,
        "description": "Hoja ligera para defensa rápida.",
        "numericProps": { "damage": 4, "weight": 1 }
      }
    ],
    "npcNotes": [],
    "activeStatuses": []
  }
}
```
- **Response `201 Created`:** objeto `Chat` completo + `gameState` + `initialMessages`.

#### `POST /api/roleplay/chats/:chatId/continue`
Crea una nueva partida `roleplay_game` clonando participantes, `personaSnapshot`, modelo, `maxOutputTokens`, `diceBiasMode` y el estado actual de `GameState` (`previousTurnSnapshot: null`), e inserta `summaryText` como su primera `MemorySummary` (`startSequence: 1, endSequence: 1`) de forma transaccional.
- **Auth:** JWT.
- **Request Body:**
```json
{
  "title": "Las Ruinas del Alba — Acto II",
  "summaryText": "- Resumen maestro revisado por el usuario..."
}
```
- **Response `201 Created`:** objeto `Chat` creado + `gameState` clonado + `initialMessages: []`.
- **Errores:** `400 Bad Request` (`chat_mode_mismatch`), `404 Not Found` (`chat_not_found`, `game_state_not_found`).

#### `GET /api/roleplay/chats/:chatId/game-state`
- **Auth:** JWT.
- **Response `200 OK`:**
```json
{
  "chatId": "0f8fad5b-d9cb-469f-a165-70867728950e",
  "location": "Bosque de Ceniza",
  "currentObjective": "Encontrar la llave del santuario",
  "attributes": [
    {
      "key": "health",
      "name": "Vida",
      "description": "Vitalidad física del jugador.",
      "currentValue": 16,
      "maxValue": 20
    }
  ],
  "inventory": [
    {
      "name": "Daga de hierro",
      "quantity": 1,
      "description": "Hoja ligera para defensa rápida.",
      "numericProps": { "damage": 4, "weight": 1 }
    }
  ],
  "npcNotes": [
    {
      "name": "Borm",
      "note": "Tabernero desconfiado; debe un favor al grupo."
    }
  ],
  "activeStatuses": ["Fatigado"],
  "canRevertLastTurn": true,
  "updatedAt": "2026-12-26T20:35:00.000Z"
}
```
*(No expone `previousTurnSnapshot` completo si no es necesario; `canRevertLastTurn` informa a la UI si existe respaldo previo.)*

#### `PATCH /api/roleplay/chats/:chatId/game-state`
Actualización manual de la ficha por el jugador.
- **Auth:** JWT.
- **Request Body:** parcial (`location`, `currentObjective`, `attributes`, `inventory`, `npcNotes`, `activeStatuses`).
- **Response `200 OK`:** objeto `GameState` actualizado.

#### `POST /api/roleplay/chats/:chatId/dice-rolls`
Resuelve la tirada en el servidor con azar real y aplicando `Chat.diceBiasMode`, devolviendo tanto el resultado legible (para la animación en Vue 3) como un token firmado (`rollToken`, HMAC stateless sin tabla adicional en BD) para enviarlo luego al turno GM sin manipulación.
- **Auth:** JWT.
- **Request Body:**
```json
{
  "sides": 20,
  "attributeKey": "wits",
  "difficulty": 14,
  "reason": "Detectar si el tabernero oculta algo"
}
```
*(Tanto `attributeKey` como `difficulty` y `reason` son opcionales.)*
- **Response `201 Created`:**
```json
{
  "diceRoll": {
    "sides": 20,
    "rawRolls": [7, 15],
    "chosenRoll": 15,
    "modifier": 3,
    "total": 18,
    "difficulty": 14,
    "biasMode": "favorable",
    "outcome": "success",
    "reason": "Detectar si el tabernero oculta algo"
  },
  "rollToken": "eyJyb2xsIjp7InNpZGVzIjoyMCwiY2hvc2VuUm9sbCI6MTV9fQ.hmac_signature",
  "expiresAt": "2026-12-26T20:45:00.000Z"
}
```

#### `POST /api/roleplay/chats/:chatId/turns/stream`
Ejecuta un turno completo de GM: guarda `previousTurnSnapshot`, arma contexto compacto con `GameState` y resultado interpretado de la tirada (si aplica), transmite la narración en SSE, actualiza `GameState` y persiste `rpgEvent`.
- **Auth:** JWT.
- **Headers:** `Accept: text/event-stream`, `Content-Type: application/json`.
- **Request Body:**
```json
{
  "content": "Observo atentamente las manos del tabernero mientras responde.",
  "rollToken": "eyJyb2xsIjp7InNpZGVzIjoyMCwiY2hvc2VuUm9sbCI6MTV9fQ.hmac_signature"
}
```
*(`rollToken` es opcional.)*
- **Response `200 OK` (`text/event-stream`):** flujo SSE descrito en la sección 5 (incluye evento `game_state_updated` al finalizar la actualización de ficha).
- **Errores previos al stream:** `400 Bad Request` (`chat_mode_mismatch`, `invalid_roll_token`, `missing_api_key`), `409 Conflict` (`generation_in_progress`).

#### `POST /api/roleplay/chats/:chatId/turns/retry/stream`
Reutiliza el último mensaje del usuario sin duplicarlo (opcionalmente aceptando `rollToken` si el turno lo requería).
- **Auth:** JWT.
- **Response `200 OK` (`text/event-stream`):** flujo SSE.

#### `POST /api/roleplay/chats/:chatId/turns/regenerate/stream`
Restaura `GameState` desde `previousTurnSnapshot`, invalida la última respuesta del GM y genera una nueva narración + actualización de ficha. *(La UI debe advertir previamente si hubo ediciones manuales en ese turno.)*
- **Auth:** JWT.
- **Response `200 OK` (`text/event-stream`):** flujo SSE.

#### `POST /api/roleplay/chats/:chatId/turns/continue/stream`
Continúa la última respuesta GM en estado `incomplete`.
- **Auth:** JWT.
- **Response `200 OK` (`text/event-stream`):** flujo SSE.

#### `PATCH /api/roleplay/chats/:chatId/turns/last-user`
Edita el último mensaje del usuario, invalida el mensaje desplazado y la respuesta del GM de ese turno, y restaura `GameState` desde `previousTurnSnapshot`.
- **Auth:** JWT.
- **Request Body:**
```json
{
  "content": "Intento distraer al tabernero ofreciendo una moneda de plata."
}
```
- **Response `200 OK`:**
```json
{
  "invalidatedMessageIds": [
    "a1a2b3c4-1111-4222-8333-444455556666",
    "a2a2b3c4-1111-4222-8333-444455556666"
  ],
  "userMessage": {
    "id": "a3a2b3c4-1111-4222-8333-444455556666",
    "sequence": 12,
    "senderRole": "user",
    "content": "Intento distraer al tabernero ofreciendo una moneda de plata.",
    "status": "valid",
    "createdAt": "2026-12-26T20:42:00.000Z"
  },
  "restoredGameState": {
    "chatId": "0f8fad5b-d9cb-469f-a165-70867728950e",
    "location": "Posada del Roble",
    "currentObjective": "Hablar con el tabernero",
    "attributes": [],
    "inventory": [],
    "npcNotes": [],
    "activeStatuses": []
  },
  "requiresResponseRetry": true
}
```

---

### 4.13 Backup (Exportación e importación JSON)

#### `GET /api/backup/export/character/:characterId`
- **Auth:** JWT (público o propio).
- **Headers respuesta:** `Content-Disposition: attachment; filename="character-<slug>.json"`.
- **Response `200 OK`:**
```json
{
  "schemaVersion": "1.0",
  "exportType": "character",
  "exportedAt": "2026-12-26T20:40:00.000Z",
  "data": {
    "tags": [{ "id": "...", "name": "Fantasía", "slug": "fantasy" }],
    "character": { "id": "...", "name": "Lyra de Ceniza", "...": "..." },
    "lorebookEntries": [{ "id": "...", "title": "El Sello de Ceniza", "...": "..." }]
  }
}
```

#### `GET /api/backup/export/chat/:chatId`
- **Auth:** JWT (dueño del chat).
- **Query Params:** `includeInvalidated=false`.
- **Response `200 OK`:**
```json
{
  "schemaVersion": "1.0",
  "exportType": "chat",
  "exportedAt": "2026-12-26T20:40:00.000Z",
  "includesInvalidatedMessages": false,
  "data": {
    "tags": [],
    "characters": [],
    "lorebookEntries": [],
    "chat": { "id": "...", "mode": "roleplay_game", "...": "..." },
    "chatCharacters": [],
    "gameState": {},
    "memorySummaries": [],
    "messages": []
  }
}
```

#### `GET /api/backup/export/full`
- **Auth:** JWT.
- **Query Params:** `includeInvalidated=false`.
- **Response `200 OK`:**
```json
{
  "schemaVersion": "1.0",
  "exportType": "full_backup",
  "exportedAt": "2026-12-26T20:40:00.000Z",
  "includesInvalidatedMessages": false,
  "data": {
    "personas": [],
    "tags": [],
    "characters": [],
    "lorebookEntries": [],
    "chats": [],
    "chatCharacters": [],
    "gameStates": [],
    "memorySummaries": [],
    "messages": []
  }
}
```
> **Seguridad:** ninguna exportación incluye `ai_credentials`, `sessions` ni `password_hash`.

#### `POST /api/backup/import`
Importa un archivo JSON generado por cualquiera de los tres alcances de exportación, regenerando todos los UUIDs mediante un mapa interno `oldId -> newId`.
- **Auth:** JWT.
- **Request Body:** el objeto JSON exportado completo (o `multipart/form-data` con campo `file`, aceptado según configuración del controlador).
- **Response `201 Created`:**
```json
{
  "exportType": "full_backup",
  "schemaVersion": "1.0",
  "importedCounts": {
    "personas": 1,
    "tags": 4,
    "characters": 3,
    "lorebookEntries": 7,
    "chats": 2,
    "gameStates": 1,
    "memorySummaries": 3,
    "messages": 64
  }
}
```
- **Errores:** `400 Bad Request` (`unsupported_schema_version`, `invalid_backup_payload`).

---

## 5. Protocolo de streaming SSE

### 5.1 Formato de trama y cancelación
- Los endpoints `/stream` responden con `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform` y `X-Accel-Buffering: no`.
- Cada evento usa bloques separados por doble salto de línea (`\n\n`):
```text
event: status
data: {"stage":"building_context"}

event: token
data: {"content":"*Cierra el "}

event: token
data: {"content":"tomo con cuidado.*"}

event: usage
data: {"providerModelId":"xiaomi/mimo-v2.6-flash","promptTokens":420,"completionTokens":180,"estimatedCostUsd":"0.00012000"}

event: done
data: {"messageId":"e1d2c3b4-1111-4222-8333-444455556666","status":"valid","chatCharacterId":"55555555-6666-4777-8888-999999999999","finishReason":"stop"}
```
- **Keep-alive:** comentarios `: ping\n\n` cada ~15 s mientras el modelo no emita tokens (evita cortes de proxy).
- **Cancelación:** cuando el cliente aborta la petición `fetch` mediante `AbortController`, el backend cierra la señal enviada al adapter de IA y guarda el texto ya recibido con `status = "incomplete"` (o no crea respuesta si no llegó ningún token).

### 5.2 Catálogo completo de eventos SSE

| `event` | Payload JSON (inglés) | Significado / texto en UI (español) |
| :--- | :--- | :--- |
| `status` | `{ "stage": "preparing_scene" }` | *Preparando escena...* |
| `status` | `{ "stage": "building_context" }` | *Definiendo contexto y reglas...* |
| `status` | `{ "stage": "compacting_memory" }` | *Compactando mensajes anteriores...* |
| `status` | `{ "stage": "awaiting_model" }` | *Esperando respuesta del modelo...* |
| `token` | `{ "content": "..." }` | Fragmento en vivo; reemplaza el estado de espera |
| `status` | `{ "stage": "updating_game_state" }` | *Actualizando estado de partida...* (solo `roleplay_game`) |
| `game_state_updated` | `{ "gameState": { ... }, "rpgEvent": { ... } }` | Ficha RPG y cambios del turno aplicados (solo `roleplay_game`) |
| `usage` | `{ "providerModelId": "...", "promptTokens": 420, "completionTokens": 180, "estimatedCostUsd": "0.00012000" }` | Consumo real o estimado del turno |
| `done` | `{ "messageId": "...", "status": "valid" \| "incomplete", "chatCharacterId": "..." \| null, "finishReason": "stop" \| "length" \| "aborted" }` | Fin normal o truncado del turno |
| `error` | `{ "code": "insufficient_credits", "retryable": true, "message": "Saldo insuficiente en el proveedor de IA.", "failedMessageId": "..." }` | Alerta en español + botón *Reintentar* sin duplicar mensaje |

---

## 6. Catálogo de códigos de error (`error.code`)

| HTTP | `code` | Mensaje orientativo en UI (es) |
| :--- | :--- | :--- |
| `400` | `validation_error` | Los datos enviados no son válidos. |
| `400` | `invalid_provider` | El proveedor seleccionado no es válido. |
| `400` | `invalid_model_for_provider` | El modelo elegido no pertenece o no está activo para ese proveedor. |
| `400` | `missing_api_key` | Debes configurar una API key activa para usar este proveedor. |
| `400` | `chat_mode_mismatch` | Esta acción no corresponde al modo de la conversación. |
| `400` | `cost_acknowledgement_required` | Debes confirmar el aviso de costos antes de generar una imagen. |
| `400` | `character_archived` | Este personaje está archivado y no puede usarse en nuevos chats. |
| `400` | `invalid_roll_token` | La tirada de dado expiró o no es válida. |
| `400` | `unsupported_schema_version` | La versión del archivo de respaldo no es compatible. |
| `401` | `invalid_credentials` | Correo o contraseña incorrectos. |
| `401` | `invalid_or_expired_session` | Tu sesión expiró. Vuelve a iniciar sesión. |
| `402` | `insufficient_credits` | Saldo insuficiente en el proveedor de IA. |
| `403` | `s3_storage_disabled` | El almacenamiento de archivos y la generación de imágenes están desactivados. |
| `403` | `character_private` | No tienes permiso para acceder a este personaje privado. |
| `404` | `chat_not_found` | No se encontró la conversación solicitada. |
| `404` | `character_not_found` | No se encontró el personaje solicitado. |
| `409` | `not_last_user_turn` | Solo es posible editar o regenerar el último turno. |
| `409` | `generation_in_progress` | Ya hay una respuesta generándose para esta conversación. |
| `409` | `character_already_in_chat` | Ese personaje ya está vinculado a este chat. |
| `409` | `last_active_character_in_scene` | Debe haber al menos un personaje activo en la escena. |
| `409` | `primary_character_cannot_be_removed` | El personaje principal con el que se inició la conversación no se puede desvincular. |
| `429` | `rate_limited` | Demasiadas solicitudes al proveedor. Intenta de nuevo en unos segundos. |
| `502` | `provider_auth_failed` | El proveedor rechazó tu API key. Revisa tu configuración. |
| `502` | `provider_error` | El proveedor de IA devolvió un error inesperado. |
| `503` | `ollama_unreachable` | No fue posible conectar con el servidor local de Ollama. |

---

## 7. Variables de entorno requeridas por esta API

| Variable | Uso |
| :--- | :--- |
| `JWT_ACCESS_SECRET` | Firma de access tokens JWT (independiente de `APP_MASTER_KEY`) |
| `JWT_ACCESS_TTL` | Ej. `15m` |
| `JWT_REFRESH_SECRET` | Firma/validación del refresh token (independiente de las demás) |
| `JWT_REFRESH_TTL_DAYS` | Ej. `7` |
| `APP_MASTER_KEY` | Clave de 32 bytes base64 para cifrar `ai_credentials.encrypted_api_key` |
| `DICE_ROLL_SIGNING_SECRET` | Secreto HMAC para firmar `rollToken` en `roleplay_game` |
| `S3_ENABLED` | `true` / `false` (controla `/api/media/*` y `ai_generated`) |
| `OLLAMA_BASE_URL` | Ej. `http://host.docker.internal:11434/v1` |
| `MCP_ENABLED` | `true` / `false` (default `true`; habilita o rechaza `/api/mcp`) |
| `MCP_ALLOWED_ORIGINS` | Lista CSV opcional de orígenes permitidos en `/api/mcp` |

---

## 8. Servidor MCP sobre HTTP (`/api/mcp`)

- **Transporte:** MCP **Streamable HTTP** *stateless* (`POST /api/mcp`). Los métodos `GET /api/mcp` y `DELETE /api/mcp` responden `405 Method Not Allowed` (`Allow: POST`).
- **Autenticación:** **HTTP Basic Auth** (`Authorization: Basic <base64(email|username:password)>`) exclusiva de `/api/mcp`. No crea filas en `sessions` ni acepta Access JWT. En ausencia o invalidez responde `401 Unauthorized` con `WWW-Authenticate: Basic realm="fantacIA MCP", charset="UTF-8"`.
- **Herramientas expuestas (sin borrado de chats, sin chateo y sin consumo de IA):**
  - **Perfil:** `get_my_profile`, `update_my_profile`
  - **Catálogo IA y Ollama (solo lectura):** `get_ai_catalog`, `list_provider_models`, `list_openrouter_free_models`, `check_ollama_health`, `list_ollama_installed_models`
  - **Personas:** `list_personas`, `get_persona`, `create_persona`, `update_persona`, `delete_persona`
  - **Etiquetas:** `list_tags`, `create_tag`, `delete_tag`
  - **Personajes:** `list_characters`, `get_character`, `create_character`, `update_character`, `archive_character`, `restore_character`
  - **Lorebooks:** `list_lorebook_entries`, `create_lorebook_entry`, `update_lorebook_entry`, `delete_lorebook_entry`
  - **Chats (sin borrar ni enviar turnos):** `list_chats`, `get_chat`, `update_chat`, `create_standard_chat`, `continue_standard_chat`, `create_roleplay_chat`, `continue_roleplay_chat`, `list_chat_messages`, `list_chat_summaries`, `get_chat_usage`, `list_chat_characters`, `add_chat_character`, `update_chat_character`, `remove_chat_character`
  - **Estado y decisiones RPG (sin IA):** `get_game_state`, `update_game_state`, `roll_dice`
  - **Respaldos JSON:** `export_character`, `export_chat`, `export_full_backup`, `import_backup`
  - **Media S3 (sin generación IA):** `upload_media_image`, `get_media_object`
- **Excluidas explícitamente:** `deleteChat`, envío/streaming/reintento/regeneración/continuación/edición de turnos, gestión de credenciales BYOK (`settings`), gestión de sesiones/JWT, gestión de claves MCP, mutaciones en Ollama (`pull`/`unload`/`delete`), compactación/digest de memoria y generación de imágenes con IA.
- **Errores MCP:** las excepciones de dominio (`DomainException`) dentro de una herramienta se devuelven como `CallToolResult` con `isError: true` y JSON `{ code, message, details?, retryable }` en español.
- **Guía completa:** consultar [mcp.md](./mcp.md) para catálogo detallado, permisos, variables de entorno y ejemplos de conexión.