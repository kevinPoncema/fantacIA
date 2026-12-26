# fantacIA

Plataforma web de **chat y juego de rol con personajes de fantasía** bajo el modelo **BYOK (*Bring Your Own Key*)**, donde cada usuario aporta y costea su propia clave de API. Diseñada inicialmente para uso local con Docker Compose y preparada para escalar a una plataforma comunitaria sin rediseños estructurales.

> **Estado actual:** Fase de diseño y especificación técnica (documentación aprobada en `docs/`; implementación de código pendiente).

---

## Modos de operación

| Modo | Nombre en UI | Descripción |
| :--- | :--- | :--- |
| `standard_chat` | *Chat convencional* | La IA encarna al personaje (o personajes activos en escena) en una conversación narrativa fluida. |
| `roleplay_game` | *Rol Game (GM)* | La IA actúa como Maestro de Juego, narra el mundo y controla NPCs secundarios, con ficha viva `GameState`, tiradas de dado reales en servidor y respaldo de 1 turno para reversión. |

El modo se sugiere en el personaje (`Character.suggestedMode`) y queda congelado en la conversación (`Chat.mode`) al crear el chat.

---

## Características principales

- **Autenticación y sesiones revocables (sin Redis):** Access Token **JWT** de vida corta en cabecera (`Authorization: Bearer <accessToken>`) + Refresh Token en cookie `HttpOnly` (`rp_refresh_token`), respaldado en la tabla `sessions` (hash del token) para rotación y revocación inmediata.
- **Seguridad BYOK:** Las API keys de proveedores remotos se guardan aisladas en `ai_credentials`, cifradas con **AES-256-GCM** (`node:crypto`, IV aleatorio de 12 bytes, `authTagLength: 16`, formato versionado `v1:k1:...`). Nunca viajan en el JWT, cookies, logs ni backups; se descifran solo en memoria del servidor al invocar al proveedor.
- **Proveedores IA desacoplados:** Patrón *Adapter* con soporte inicial para **OpenRouter** (remoto BYOK) y **Ollama** (local, sin API key), usando diccionarios tipados de modelos intercambiables.
- **Personajes, etiquetas y lorebooks:** Visibilidad todo-o-nada (`public` / `private`), borrado lógico (`active` / `archived`), etiquetas N:M y reglas de mundo condicionales (`LorebookEntry`) activadas por palabras clave.
- **Identidad en la ficción (`Persona`):** Perfiles ficticios del usuario copiados como snapshot textual al iniciar cada chat (sin *tool calling*).
- **Chats multi-personaje (`ChatCharacter`):** Reutilización de personajes entre partidas con roles (`game_master`, `primary`, `companion`), notas locales y control de presencia (`isActiveInScene`) para ahorrar tokens.
- **Streaming SSE en tiempo real:** `POST` con `text/event-stream`, cancelación explícita (`AbortController`), estados de procesamiento reales y actualización estructurada de `GameState` en una fase posterior a la narración.
- **Mecánicas RPG verificables:** Tiradas generadas con `crypto.randomInt`, modos de suerte (`fair`, `favorable`, `epic`), resultado interpretado (`success`, `partial_success`, `failure`) y `rollToken` firmado con HMAC-SHA256.
- **Almacenamiento S3 opcional (`S3_ENABLED`):** `external_url` siempre disponible; subida de archivos (`s3_storage`) y generación de avatares con IA (`ai_generated`, previa confirmación de costos) habilitadas solo con `S3_ENABLED=true`.
- **Respaldo portable JSON:** Exportación de `character`, `chat` autocontenido o `full_backup` (sin secretos), con `schemaVersion` e importación transaccional que regenera UUIDs.

---

## Stack tecnológico

| Capa | Tecnología |
| :--- | :--- |
| **Backend** | NestJS + TypeScript + TypeORM |
| **Base de datos** | PostgreSQL 16 (sin Redis) |
| **Frontend** | Vue 3 + Vite + Pinia + TypeScript |
| **Proxy / Web** | Nginx (SPA + proxy `/api/*` sin buffering SSE) |
| **Object Storage** | S3-compatible (MinIO local en perfil opcional `s3`, R2, B2, S3) |
| **Proveedores IA** | OpenRouter (remoto BYOK) y Ollama (local) |
| **Despliegue** | Docker Compose |

---

## Arquitectura modular

El backend se divide en cuatro bloques con dependencias unidireccionales:

- **`AiModule` (*stateless*):** adaptadores (`OpenRouterAdapter`, `OllamaAdapter`), fábrica, `PromptBuilderService` y diccionarios de modelos y estilos de imagen. Sin acceso a base de datos ni a otros módulos.
- **`SharedModule`:** autenticación JWT/sesiones, credenciales BYOK, cifrado AES-256-GCM, `Persona`, `Tag`, `Character`, `LorebookEntry`, almacenamiento S3, chats base, mensajes, resúmenes y backups JSON.
- **`CharacterChatModule`:** ejecución de turnos en modo `standard_chat`.
- **`RoleplayModule`:** ejecución de turnos GM en modo `roleplay_game`, `GameState` y `DiceService`.

*(Reglas clave: `CharacterChatModule` y `RoleplayModule` no se importan entre sí; flujo estricto `Controller → Service → Repository` y patrón Orquestador con auxiliares `private`.)*

---

## Estructura de documentación

| Documento | Contenido |
| :--- | :--- |
| [`docs/requerimientos.md`](docs/requerimientos.md) | Requerimientos funcionales (RF-01 a RF-34), no funcionales (RNF-01 a RNF-08) y convenciones. |
| [`docs/arquitectura.md`](docs/arquitectura.md) | Arquitectura DDD, estructura planificada de carpetas, patrones obligatorios, seguridad, SSE y Docker Compose. |
| [`docs/modelo-de-datos.md`](docs/modelo-de-datos.md) | Diagrama ER, diccionario de las 13 tablas, estructuras `JSONB`, índices e invariantes. |
| [`docs/diseño-api.md`](docs/diseño-api.md) | Especificación REST completa, autenticación JWT + refresh cookie, protocolo SSE y códigos de error. |
| [`docs/catalogo-modelos.md`](docs/catalogo-modelos.md) | Selección curada de modelos de OpenRouter (pago y `:free`) con costos orientativos y roles recomendados. |
| [`docs/excepciones-dominio.md`](docs/excepciones-dominio.md) | Catálogo vivo de excepciones de dominio personalizadas vinculadas al formato de error HTTP/SSE. |

---

## Convención de idiomas

| Capa | Idioma | Ejemplo |
| :--- | :--- | :--- |
| Código, BD, enums, rutas API, JSON y backups | **Inglés** | `Character`, `previous_turn_snapshot`, `"mode": "roleplay_game"` |
| Interfaz de usuario, estados SSE y mensajes de error | **Español** | *"Mensaje de bienvenida"*, *"Actualizando estado de partida..."* |

---

## Variables de entorno planificadas

Las principales variables que requerirá `.env` (detalle completo en [`docs/arquitectura.md`](docs/arquitectura.md#92-matriz-consolidada-de-variables-de-entorno-env)):

- **Base de datos y app:** `NODE_ENV`, `PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DB_HOST`, `DB_PORT`, `DB_SYNC`.
- **Seguridad y sesiones:** `JWT_ACCESS_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_SECRET`, `JWT_REFRESH_TTL_DAYS`, `APP_MASTER_KEY` (32 bytes en base64, independiente de los secretos JWT), `DICE_ROLL_SIGNING_SECRET`.
- **Proveedores IA:** `OLLAMA_BASE_URL`, `OPENROUTER_APP_URL`, `OPENROUTER_APP_NAME`.
- **Almacenamiento S3 (opcional):** `S3_ENABLED`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_FORCE_PATH_STYLE`, `MEDIA_MAX_UPLOAD_MB`.
