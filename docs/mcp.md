# Guía del Servidor MCP (`fantacIA`)

**Archivo:** `docs/mcp.md`  
**Endpoint:** `POST /api/mcp`  
**Transporte:** MCP **Streamable HTTP** (*stateless*, respuestas JSON directas con `enableJsonResponse: true`)  
**Autenticación:** **HTTP Basic Auth** (`email` o `username` + contraseña del usuario)  
**Relacionado con:** [requerimientos.md](./requerimientos.md), [arquitectura.md](./arquitectura.md), [diseño-api.md](./diseño-api.md), [excepciones-dominio.md](./excepciones-dominio.md)

---

## 1. Propósito y alcance

El módulo `McpModule` (`backend/src/mcp/`) expone un servidor oficial **Model Context Protocol** orientado a la **gestión de personajes, mundos (lorebooks), personas, etiquetas, respaldos JSON, consultas y toma de decisiones de rol** (`GameState`, participantes en escena, tiradas de dado en servidor).

Por diseño, el servidor MCP funciona en **modo *stateless*** (no crea sesiones en PostgreSQL ni requiere Redis) y **no genera consumo de IA**.

### Operaciones excluidas explícitamente

| Categoría bloqueada | Ejemplos excluidos |
| :--- | :--- |
| **Borrado de chats** | `delete_chat` (`DELETE /api/chats/:chatId`) |
| **Chateo y turnos conversacionales** | Envío, streaming, reintento, regeneración, continuación o edición del último turno |
| **Gestión de credenciales BYOK y MCP** | Lectura/escritura/borrado de API keys (`settings`), CRUD de claves MCP |
| **Sesiones y autenticación JWT** | `register`, `login`, `refresh`, `logout`, `listSessions`, `revokeSession` |
| **Consumo utilitario de IA** | `compact_chat_memory`, `generate_chat_memory_digest`, `generate_media_image` |
| **Mutaciones en Ollama local** | `pull_ollama_model`, `unload_ollama_model`, `delete_ollama_model` |

---

## 2. Arquitectura y seguridad

- **Capa de transporte pura:** `McpModule` no importa TypeORM ni repositorios propios. Todas las herramientas delegan en los servicios públicos de `SharedModule`, `AiModule`, `CharacterChatModule` y `RoleplayModule`, heredando todas las validaciones e invariantes de dominio.
- **Convivencia con JWT:** `McpController` usa `@Public()` (omite el `JwtAuthGuard` global) junto con `@UseGuards(McpBasicAuthGuard)`, que exige **HTTP Basic Auth** y rechaza tokens `Bearer`.
- **Verificación *stateless*:** `AuthService.verifyBasicCredentials(identifier, plainPassword)` admite tanto `email` como `username`, valida con `bcrypt` (protegido contra *timing attacks* con hash dummy) y **no** crea registros en `sessions`.
- **Desafío estándar:** ante cabecera ausente, malformada o credenciales inválidas responde `401 Unauthorized` con `WWW-Authenticate: Basic realm="fantacIA MCP", charset="UTF-8"`.
- **Protección contra *DNS Rebinding*:** si el cliente envía cabecera `Origin`, debe coincidir con `MCP_ALLOWED_ORIGINS`. En desarrollo se permiten los orígenes locales (`localhost`/`127.0.0.1` en puertos `8080` y `5173`); en producción, si `MCP_ALLOWED_ORIGINS` no está definida, se rechaza cualquier petición con `Origin` (los clientes CLI/IDE sin `Origin` funcionan con normalidad tras autenticarse).
- **Métodos HTTP no soportados:** `GET /api/mcp` y `DELETE /api/mcp` devuelven `405 Method Not Allowed` con `Allow: POST`.
- **Higiene de secretos:** nunca se registran cabeceras `Authorization`, contraseñas, `passwordHash` ni API keys en logs, respuestas ni errores MCP.
- **Despliegue en línea:** al usar HTTP Basic Auth, exponer `/api/mcp` únicamente detrás de **HTTPS/TLS**.

### Permisos heredados por usuario

| Recurso | Regla aplicada |
| :--- | :--- |
| **Perfil (`users`)** | Solo lectura/edición del propio usuario autenticado (sin `passwordHash`). |
| **Personas (`personas`)** | Acceso exclusivo del `userId` propietario. |
| **Etiquetas (`tags`)** | Lectura y creación abiertas; borrado bloqueado si las usan personajes de otros usuarios (`tag_in_use`). |
| **Personajes (`characters`)** | Privados solo accesibles por su creador (`character_private`). Públicos legibles por todos; editar, archivar o restaurar solo por el creador (`character_forbidden`). Borrado siempre lógico (`archived`). |
| **Lorebooks (`lorebook_entries`)** | Lectura en personajes públicos o propios; escritura solo por el creador del personaje. |
| **Chats, mensajes, resúmenes, consumo y `GameState`** | Filtrados estrictamente por `userId` propietario (`chat_not_found`). Respeta invariantes `last_active_character_in_scene` y `primary_character_cannot_be_removed`. |
| **Media S3 (`upload_media_image`, `get_media_object`)** | Desactivado cuando `S3_ENABLED=false` (`s3_storage_disabled`). Validación de *magic bytes*, límite `MEDIA_MAX_UPLOAD_MB` y aislamiento de rutas por usuario. |

---

## 3. Variables de entorno

| Variable | Tipo | Default | Descripción |
| :--- | :---: | :--- | :--- |
| `MCP_ENABLED` | `boolean` | `true` | Interruptor global. Si es `false`, `/api/mcp` responde `403 mcp_disabled`. |
| `MCP_ALLOWED_ORIGINS` | `string` (CSV) | *(opcional)* | Lista separada por comas de orígenes permitidos cuando el cliente envía `Origin`. |

---

## 4. Catálogo de herramientas MCP

### 4.1 Perfil (`profile.mcp-tools.ts`)
- `get_my_profile` *(solo lectura)*: datos públicos del usuario autenticado.
- `update_my_profile`: actualiza `username` o `avatarUrl`.

### 4.2 Catálogo IA y Ollama — solo lectura (`ai-catalog.mcp-tools.ts`)
- `get_ai_catalog` *(solo lectura)*: proveedores, modelos y estilos de imagen disponibles.
- `list_provider_models` *(solo lectura)*: modelos de un proveedor (`openrouter` u `ollama`).
- `list_openrouter_free_models` *(solo lectura)*: modelos gratuitos de chat descubiertos en OpenRouter.
- `check_ollama_health` *(solo lectura)*: disponibilidad del servidor local de Ollama y modelos instalados.
- `list_ollama_installed_models` *(solo lectura)*: detalle de modelos locales instalados y su estado en memoria.

### 4.3 Personas (`persona.mcp-tools.ts`)
- `list_personas` *(solo lectura)*
- `get_persona` *(solo lectura)*
- `create_persona`
- `update_persona`
- `delete_persona` *(destructiva; chats existentes conservan `personaSnapshot`)*

### 4.4 Etiquetas (`tag.mcp-tools.ts`)
- `list_tags` *(solo lectura)*
- `create_tag`
- `delete_tag` *(destructiva; restringida si está en uso por otros usuarios)*

### 4.5 Personajes (`character.mcp-tools.ts`)
- `list_characters` *(solo lectura)*: filtros `scope` (`all`/`public`/`mine`), `status`, `suggestedMode`, `tagSlugs`, `search`, `page`, `limit`.
- `get_character` *(solo lectura)*
- `create_character`
- `update_character`
- `archive_character` *(borrado lógico `status = "archived"`)*
- `restore_character` *(restaura a `status = "active"`)*

### 4.6 Lorebooks (`lorebook.mcp-tools.ts`)
- `list_lorebook_entries` *(solo lectura)*
- `create_lorebook_entry`
- `update_lorebook_entry`
- `delete_lorebook_entry` *(destructiva)*

### 4.7 Chats y escena — sin borrado ni turnos (`chat.mcp-tools.ts`)
- `list_chats` *(solo lectura)*
- `get_chat` *(solo lectura)*
- `update_chat`: cambia `title`, `activeProvider`, `activeModelKey`, `maxOutputTokens` o `diceBiasMode`.
- `create_standard_chat`: crea chat `standard_chat` sin ejecutar turnos de IA.
- `continue_standard_chat`: continúa un chat en uno nuevo con `summaryText` provisto manualmente.
- `create_roleplay_chat`: crea partida `roleplay_game` con `GameState` inicial sin ejecutar turnos de IA.
- `continue_roleplay_chat`: continúa una partida clonando `GameState` con `summaryText` manual.
- `list_chat_messages` *(solo lectura)*
- `list_chat_summaries` *(solo lectura)*
- `get_chat_usage` *(solo lectura)*
- `list_chat_characters` *(solo lectura)*
- `add_chat_character`
- `update_chat_character`
- `remove_chat_character` *(destructiva; respeta principal y último activo)*

### 4.8 Estado y decisiones de rol — sin IA (`roleplay.mcp-tools.ts`)
- `get_game_state` *(solo lectura)*: obtiene la ficha viva `GameState` de una partida propia.
- `update_game_state`: actualiza manualmente ubicación, objetivo, escenario inicial, atributos, inventario, notas de NPCs y estados activos.
- `roll_dice`: ejecuta una tirada real en el servidor (`crypto.randomInt`) aplicando modificador del atributo y `diceBiasMode`, devolviendo resultado interpretado y `rollToken` firmado con HMAC (sin consumo de IA).

### 4.9 Respaldos JSON (`backup.mcp-tools.ts`)
- `export_character` *(solo lectura)*
- `export_chat` *(solo lectura)*
- `export_full_backup` *(solo lectura; excluye siempre `ai_credentials`, `sessions` y `password_hash`)*
- `import_backup`: importa `character`, `chat` o `full_backup` regenerando UUIDs.

### 4.10 Almacenamiento de imágenes S3 (`media.mcp-tools.ts`)
- `upload_media_image`: recibe `purpose`, `mimeType` (`image/png`, `image/jpeg`, `image/webp`) y `base64Content`.
- `get_media_object` *(solo lectura)*: devuelve metadatos e imagen codificada en base64.

---

## 5. Formato de errores en herramientas

Las excepciones de dominio (`DomainException`) capturadas dentro de una herramienta se devuelven como `CallToolResult` con `isError: true`:

```json
{
  "code": "character_private",
  "message": "No tienes permiso para acceder a este personaje privado.",
  "retryable": false
}
```

Los errores inesperados se sanitizan y devuelven `code: "internal_server_error"` sin exponer stack traces ni detalles internos.

---

## 6. Conexión desde clientes MCP

### Configuración JSON (ejemplo)

```json
{
  "mcpServers": {
    "fantacia": {
      "url": "http://localhost:8080/api/mcp",
      "headers": {
        "Authorization": "Basic <base64(email_o_username:password)>"
      }
    }
  }
}
```

### Prueba rápida con `curl`

```bash
curl -sS -X POST http://localhost:8080/api/mcp \
  -u "usuario@ejemplo.com:TuPassword" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```
