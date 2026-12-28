# Arquitectura y Detalles de Implementación

**Proyecto:** Plataforma web de chat y juego de rol con personajes de fantasía (BYOK)  
**Archivo:** `docs/arquitectura.md`  
**Versión:** 1.0  
**Estado:** Aprobado como guía técnica de implementación  
**Documentos relacionados:** `AGENTS.md` *(planificado)*, `docs/requerimientos.md`, `docs/modelo-de-datos.md`, `docs/diseño-api.md`, `docs/catalogo-modelos.md`, `docs/excepciones-dominio.md`

---

## 1. Visión general y decisiones de stack

La aplicación sigue una arquitectura **monolítica modular** desplegada con Docker Compose, optimizada inicialmente para ejecución local/personal con mínimo consumo de recursos y diseñada para escalar a una plataforma web comunitaria bajo modelo **BYOK (*Bring Your Own Key*)** sin rediseños estructurales.

| Capa | Tecnología | Justificación técnica |
| :--- | :--- | :--- |
| **Backend** | NestJS + TypeScript | Estructura modular orientada a dominio, inyección de dependencias nativa y separación clara de capas |
| **Persistencia** | PostgreSQL 16 + TypeORM | Integridad referencial, transacciones ACID, `JSONB` nativo para fichas híbridas RPG y migraciones controladas |
| **Caché externa** | **Ninguna (sin Redis)** | Ver sección 1.1 |
| **Frontend** | Vue 3 + Vite + Pinia + TypeScript | SPA reactiva ligera para streaming SSE en tiempo real, estado de fichas RPG y cambio de modelo en caliente |
| **Reverse Proxy / Web** | Nginx (en contenedor `web`) | Sirve la SPA compilada y reenvía `/api/*` en el mismo origen sin problemas de CORS y con buffering SSE desactivado |
| **Object Storage** | API S3-compatible (MinIO local / R2 / S3) | Opcional y desactivable mediante interruptor binario `S3_ENABLED` |
| **Proveedores IA** | OpenRouter (remoto BYOK) y Ollama (local) | Desacoplados mediante patrón *Adapter* y diccionarios tipados de modelos |

### 1.1 Por qué no se incluye Redis
- **Descifrado de API keys:** una API key ocupa ~60–100 bytes. Descifrarla con AES-256-GCM en `node:crypto` (con aceleración AES-NI / ARMv8) toma microsegundos (menos de 0.1 ms), frente a cientos de milisegundos o segundos de inferencia en el proveedor IA. Mantener claves descifradas en Redis añadiría consumo de RAM, sincronización y superficie de exposición sin ganancia real.
- **Contexto de chat:** las APIs de modelos de lenguaje son *stateless*; el contexto ensamblado debe enviarse igualmente en cada turno. El ahorro real de latencia y costos proviene del *prompt caching* del proveedor (manteniendo estable el inicio del prompt), no de cachear filas de PostgreSQL.
- **Sesiones JWT:** las validaciones de revocación/refresh sobre `sessions` por clave primaria o índice único en PostgreSQL toman ~1 ms en uso local o comunidades pequeñas.

---

## 2. Arquitectura modular orientada a dominio (DDD)

El backend se divide en **tres módulos de dominio** claramente delimitados y una **base transversal (`Shared`)**, respetando la convención de carpetas de NestJS dentro de cada módulo.

```text
                +----------------------+       +----------------------+
                | CharacterChatModule  |       |    RoleplayModule    |
                |   (standard_chat)    |       |   (roleplay_game)    |
                +----------------------+       +----------------------+
                    |              |               |              |
                    |              v               v              |
                    |        +---------------------------+        |
                    |        |       SharedModule        |        |
                    |        | Auth/JWT, Sessions, BYOK  |        |
                    |        | Crypto, S3/MinIO, Media   |        |
                    |        | Personas, Tags, Lorebook  |        |
                    |        | Characters, Base Chats,   |        |
                    |        | Messages, Summaries,      |        |
                    |        | JSON Backup               |        |
                    |        +---------------------------+        |
                    |                                             |
                    +----------------------+----------------------+
                                           v
                                  +-----------------+
                                  |    AiModule     |
                                  |   (stateless)   |
                                  | Adapters +      |
                                  | Model Catalogs  |
                                  +-----------------+
```

### 2.1 Reglas estrictas de dependencia
1. **`AiModule` es completamente *stateless*:** no importa TypeORM, `SharedModule`, `CharacterChatModule` ni `RoleplayModule`. Recibe todos sus datos por parámetro (proveedor, clave de modelo, API key ya descifrada si aplica, mensajes y señal de cancelación).
2. **Aislamiento entre modos:** `CharacterChatModule` y `RoleplayModule` **no se importan entre sí**. Esto evita condicionales cruzados (`if mode === 'roleplay_game'`) y mantiene separadas las mecánicas narrativas de las mecánicas RPG.
3. **Dependencia unidireccional:** `CharacterChatModule` y `RoleplayModule` importan `SharedModule` y `AiModule`. `SharedModule` puede importar `AiModule` únicamente donde requiera validar parejas `(provider, modelKey)` o generar imágenes bajo `S3_ENABLED=true`, evitando siempre dependencias circulares.
4. **Propiedad de entidades:** las tablas troncales (`users`, `sessions`, `ai_credentials`, `personas`, `characters`, `tags`, `character_tags`, `lorebook_entries`, `chats`, `chat_characters`, `messages`, `memory_summaries`) residen en `SharedModule`; `game_states` reside en exclusiva dentro de `RoleplayModule`.

---

## 3. Estructura de carpetas del proyecto

Se adopta la estructura estándar de NestJS con directorios dedicados para controladores, servicios, repositorios, entidades y DTOs, manteniendo la base compartida organizada y fácil de navegar.

```text
fantasy-roleplay/
├── AGENTS.md                            # Reglas obligatorias para agentes y colaboradores
├── docker-compose.yml                   # Postgres, API, Web (Nginx) y perfil opcional MinIO
├── .env.example                         # Plantilla de variables de entorno (sin secretos)
├── docs/
│   ├── requerimientos.md                # RF, RNF y convenciones de idioma
│   ├── modelo-de-datos.md               # Diagrama ER, tablas, JSONB, índices e invariantes
│   ├── diseño-api.md                    # Endpoints REST, JWT, payloads JSON y SSE
│   ├── catalogo-modelos.md              # Selección curada de modelos OpenRouter
│   ├── excepciones-dominio.md           # Catálogo vivo de excepciones de dominio personalizadas
│   └── arquitectura.md                  # Este documento
├── backend/                             # NestJS + TypeORM
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── package.json
│   └── src/
│       ├── main.ts                      # Prefijo /api, ValidationPipe, cookie-parser, CORS dev
│       ├── app.module.ts                # ConfigModule, TypeOrmModule, Ai, Shared, CharacterChat, Roleplay
│       ├── config/
│       │   └── env.validation.ts        # Validación fail-fast al arranque (claves, S3, DB)
│       ├── database/
│       │   ├── data-source.ts           # Configuración CLI de migraciones TypeORM
│       │   └── migrations/
│       ├── common/                      # Utilidades puras, excepciones, filtros, guards y tipos globales
│       │   ├── crypto/
│       │   │   └── aes-gcm.service.ts   # AES-256-GCM + enmascarado + helpers de hash
│       │   ├── exceptions/
│       │   │   ├── domain.exception.ts  # Clase base abstracta DomainException
│       │   │   └── crypto.exceptions.ts # Excepciones criptográficas/BYOK (un archivo por entidad/función)
│       │   ├── filters/
│       │   │   └── http-exception.filter.ts  # Mapea DomainException/HttpException a { error: { code, message, ... } }
│       │   ├── guards/
│       │   │   └── jwt-auth.guard.ts    # Valida Authorization: Bearer y estado de sesión
│       │   ├── decorators/
│       │   │   └── current-user.decorator.ts
│       │   └── types/
│       │       └── sse-events.types.ts  # Contratos tipados de eventos SSE
│       ├── ai/                          # Módulo 1: Gestión de IA (stateless)
│       │   ├── ai.module.ts
│       │   ├── controllers/
│       │   │   └── ai.controller.ts     # GET /api/ai/catalog, modelos y health Ollama
│       │   ├── services/
│       │   │   ├── ai.service.ts        # Fachada: valida proveedor/modelo y delega en factory
│       │   │   └── prompt-builder.service.ts  # Ensamblado por capas (estático -> dinámico)
│       │   ├── adapters/                # Patrón Adapter SOLO en este módulo
│       │   │   ├── ai-provider.interface.ts
│       │   │   ├── ai-adapter.factory.ts
│       │   │   ├── openai-sse-stream.helper.ts  # Parseo SSE compartido OpenAI-compatible
│       │   │   ├── openrouter.adapter.ts
│       │   │   └── ollama.adapter.ts
│       │   └── catalogs/                # Diccionarios tipados de modelos y estilos
│       │       ├── ai-provider.types.ts
│       │       ├── openrouter-models.catalog.ts
│       │       ├── ollama-models.catalog.ts
│       │       ├── model-catalog.registry.ts
│       │       └── image-styles.catalog.ts
│       ├── shared/                      # Base transversal de datos y servicios comunes
│       │   ├── shared.module.ts
│       │   ├── controllers/
│       │   │   ├── auth.controller.ts
│       │   │   ├── settings.controller.ts
│       │   │   ├── personas.controller.ts
│       │   │   ├── tags.controller.ts
│       │   │   ├── characters.controller.ts
│       │   │   ├── lorebook.controller.ts
│       │   │   ├── media.controller.ts
│       │   │   ├── chats.controller.ts
│       │   │   ├── chat-characters.controller.ts
│       │   │   └── backup.controller.ts
│       │   ├── services/
│       │   │   ├── auth.service.ts
│       │   │   ├── settings.service.ts
│       │   │   ├── persona.service.ts
│       │   │   ├── tag.service.ts
│       │   │   ├── character.service.ts
│       │   │   ├── lorebook.service.ts
│       │   │   ├── storage.service.ts   # Wrapper S3/MinIO gobernado por S3_ENABLED
│       │   │   ├── media.service.ts     # Subida y generación IA con aviso de costos
│       │   │   ├── chat-base.service.ts # Bandeja, cambios en caliente, consumo y resúmenes
│       │   │   ├── lorebook-matcher.service.ts
│       │   │   ├── memory-compaction.service.ts
│       │   │   └── backup.service.ts    # Exportación e importación JSON con remapeo UUID
│       │   ├── repositories/            # Encapsulan TODO el acceso a TypeORM
│       │   │   ├── user.repository.ts
│       │   │   ├── session.repository.ts
│       │   │   ├── ai-credential.repository.ts
│       │   │   ├── persona.repository.ts
│       │   │   ├── tag.repository.ts
│       │   │   ├── character.repository.ts
│       │   │   ├── lorebook-entry.repository.ts
│       │   │   ├── chat.repository.ts
│       │   │   ├── chat-character.repository.ts
│       │   │   ├── message.repository.ts
│       │   │   └── memory-summary.repository.ts
│       │   ├── entities/                # Entidades TypeORM de Shared
│       │   └── dto/                     # DTOs validados con class-validator
│       ├── character-chat/              # Módulo 2: Modo chat convencional
│       │   ├── character-chat.module.ts
│       │   ├── controllers/
│       │   │   └── character-chat.controller.ts
│       │   ├── services/
│       │   │   └── character-chat-turn.service.ts
│       │   └── dto/
│       └── roleplay/                    # Módulo 3: Modo juego de rol (GM)
│           ├── roleplay.module.ts
│           ├── controllers/
│           │   └── roleplay.controller.ts
│           ├── services/
│           │   ├── roleplay-turn.service.ts
│           │   ├── game-state.service.ts
│           │   └── dice.service.ts      # Azar real, sesgo configurable y firma rollToken
│           ├── repositories/
│           │   └── game-state.repository.ts
│           ├── entities/
│           │   └── game-state.entity.ts
│           └── dto/
└── frontend/                            # Vue 3 + Vite + Pinia + TypeScript
    ├── Dockerfile
    ├── nginx.conf                       # SPA fallback + proxy /api sin buffering SSE
    ├── vite.config.ts                   # Proxy /api en desarrollo local
    ├── package.json
    └── src/
        ├── api/                         # Clientes HTTP (JWT + refresh) y cliente POST SSE
        ├── stores/                      # Pinia: auth, settings, catalog, characters, chat, roleplay
        ├── composables/                 # Lógica reactiva reutilizable (streaming, dado, modales)
        ├── views/                       # Auth, Catalog, CharacterEditor, Chat, Roleplay, Settings
        └── components/                  # MessageBubble, StatusIndicator, ModelSwitcher, DiceModal, GameStatePanel
```

---

## 4. Patrones de diseño obligatorios

### 4.1 Patrón estricto Controlador → Servicio → Repositorio

| Capa | Qué hace | Qué tiene prohibido |
| :--- | :--- | :--- |
| **Controller** | Declara rutas, aplica guards/pipes, valida DTOs, gestiona el transporte HTTP/SSE (cabeceras, `AbortSignal`, escritura de eventos) y delega en **un método público de servicio**. | Lógica de negocio, transacciones, acceso a repositorios, llamadas a adapters o cifrado directo. |
| **Service** | Aplica invariantes de dominio, coordina servicios colaboradores y repositorios, define límites transaccionales y emite eventos de estado del flujo. | Inyectar `@InjectRepository(...)` de TypeORM, escribir SQL/QueryBuilder crudo o acoplarse a detalles HTTP fuera de callbacks/generadores de stream. |
| **Repository** | Clase `@Injectable()` que envuelve `Repository<T>` / `DataSource` de TypeORM y expone operaciones con nombre de dominio (`findActivePublicCharacters`, `getNextSequenceForUpdate`, `invalidateLastTurn`, `restorePreviousSnapshot`). | Lógica de negocio compleja, llamadas a `AiModule`, cifrado de llaves o mapeo HTTP. |

**Excepciones válidas (donde no aplica repositorio):**
- `AiModule`: sigue `Controller (lectura) → Service → Factory / Adapter`.
- Servicios puros de infraestructura o cálculo: `AesGcmService`, `StorageService`, `DiceService`, `PromptBuilderService`, `LorebookMatcherService`.
- Frontend Vue 3: sigue `View / Component → Pinia Store / Composable → API Client` (sin llamadas `fetch` ni parseo SSE dentro de archivos `.vue`).

### 4.2 Patrón Orquestador (público + auxiliares `private`)

Todo caso de uso compuesto de dos o más pasos se implementa mediante **un método público orquestador** que actúa como índice legible de la secuencia de negocio, manteniendo un nivel uniforme de abstracción y delegando cada sub-responsabilidad en métodos **`private`**.

**Reglas del patrón:**
1. El método público no mezcla orquestación con bucles de bajo nivel, parseo de strings ni detalles técnicos.
2. Los métodos auxiliares son estrictamente `private`. Si otra clase necesita una pieza auxiliar, esa pieza se extrae a un servicio dedicado (respetando SRP).
3. El orquestador controla la emisión de estados SSE (`status`), los bloques `try/catch/finally` de alto nivel (liberación de bloqueo de generación en curso, preservación de mensaje del usuario ante fallos) y el límite de las transacciones.

#### Flujos orquestados clave (diseño conceptual)

**A. Turno de chat convencional (`CharacterChatTurnService.executeTurn`):**
1. `private validateChatAndAcquireGenerationLock(...)` — verifica pertenencia, modo `standard_chat`, ausencia de generación concurrente y validez del proveedor/modelo.
2. `private persistUserMessage(...)` — guarda el turno del usuario con `sequence` transaccional (`MAX(sequence) + 1`).
3. `private loadTurnContext(...)` — lee personajes activos en escena (`isActiveInScene = true`), lorebooks aplicables, resúmenes existentes y últimos mensajes válidos. *(Emite `status: preparing_scene` / `building_context` solo si corresponde.)*
4. `private resolveProviderCredentials(...)` — obtiene y descifra en memoria la API key si el proveedor lo requiere.
5. `private buildPromptMessages(...)` — delega en `PromptBuilderService` respetando presupuesto de tokens y excluyendo `Character.introduction`.
6. `private streamModelResponse(...)` — emite `status: awaiting_model`, transmite `token` y recoge `usage` y `finishReason` respetando `AbortSignal`.
7. `private persistAssistantOutcome(...)` — guarda la respuesta como `valid`, `incomplete` (por límite de tokens o cancelación con texto parcial) o `failed` (preservando el mensaje del usuario intacto).
8. `private triggerBackgroundCompactionIfNeeded(...)` — reservado para compactación episódica en v2 cuando se supere el umbral de mensajes no resumidos.

**B. Turno de Rol Game (`RoleplayTurnService.executeTurn`):**
1. `private validateRoleplayTurnAndLock(...)` — verifica modo `roleplay_game`, valida y consume `rollToken` si fue enviado, y adquiere bloqueo por chat.
2. `private persistUserMessage(...)` — registra el turno del jugador con `sequence` transaccional.
3. `private capturePreviousStateSnapshot(...)` — guarda una copia limpia (sin recursión) del `GameState` actual en `previousTurnSnapshot` antes de cualquier cambio del turno.
4. `private loadRoleplayContext(...)` — carga participantes activos, `personaSnapshot`, `GameState` compacto, lorebooks coincidentes, resúmenes y ventana reciente.
5. `private buildGameMasterMessages(...)` — ensambla instrucciones de GM, estado compacto e interpretación ya resuelta de la tirada de dado (`success` / `partial_success` / `failure`).
6. `private streamGameMasterNarration(...)` — transmite narración en vivo mediante `AiService`.
7. `private extractAndApplyStateUpdates(...)` — emite `status: updating_game_state`, aplica cambios estructurados sobre `GameState` y emite `game_state_updated`.
8. `private persistRoleplayOutcome(...)` — persiste el mensaje del GM con `rpgEvent`, `providerModelId`, tokens y costo estimado, y actualiza `lastActivityAt`.

**C. Reversión y edición del último turno (`regenerateLastTurn` / `editLastUserTurn`):**
1. `private assertIsLastTurn(...)` — garantiza que solo se opere sobre el último turno; rechaza turnos antiguos con `409 not_last_user_turn`.
2. `private invalidateDisplacedMessages(...)` — marca los mensajes desplazados como `status = "invalidated"` sin borrado físico.
3. `private restorePreviousGameStateIfRoleplay(...)` — en `RoleplayModule`, restaura `GameState` desde `previousTurnSnapshot` dentro de la misma transacción.
4. `private persistEditedUserMessageOrStream(...)` — inserta el mensaje editado como `valid` o dispara la nueva generación.

### 4.3 Validaciones, parseos y mapeos planos (auxiliares pequeños)

Cuando una función requiera múltiples validaciones, transformaciones de payload o mapeos de error (como en `AesGcmService`, `openai-sse-stream.helper.ts` u `OpenRouterAdapter`), **se debe aplicar descomposición plana**:

1. **Un auxiliar `private` (o función pura de módulo) por verificación lógica:** evita `if/else` y bucles anidados; usa retornos tempranos (*early returns* / *early throws*).
2. **Mapas declarativos en lugar de cadenas de `if`:** emplea `Map` o `Record` para traducir códigos HTTP, proveedores o estrategias a fábricas de excepciones de dominio.
3. **Construcción declarativa de objetos:** prefiere *object spreads* condicionales para cabeceras y payloads opcionales en lugar de mutar objetos en múltiples `if`.
4. **Reutilización sin duplicar lógica:** extrae formateos o validaciones puras compartidas (p. ej. `formatCostUsd`) a un helper común del módulo.

---

## 5. Diseño de `AiModule`: Patrón Adapter y Diccionarios de Modelos

### 5.1 Patrón Adapter (confinado exclusivamente a `src/ai/adapters/`)

Todos los proveedores implementan una única interfaz `AiProviderAdapter` (cumpliendo OCP y LSP):
- `streamChat(request): AsyncGenerator<AiStreamEvent>` — emite fragmentos normalizados (`token`, `usage`, `done`).
- `completeText(request): Promise<AiCompletionResult>` — usado para tareas no interactivas (extracción de cambios JSON de `GameState`, compactación en `MemorySummary`).
- `generateImage?(request): Promise<AiGeneratedImageResult>` — método opcional (ISP) implementado solo por proveedores que soporten generación de imágenes.
- `checkHealth?(): Promise<AiHealthStatus>` — opcional (implementado por `OllamaAdapter`).

`AiAdapterFactory` selecciona la instancia correcta según `AiProvider` (`openrouter` | `ollama`). Para añadir OpenAI o Google en el futuro solo se crea un nuevo adapter y su diccionario, sin modificar `CharacterChatModule` ni `RoleplayModule`.

### 5.2 Diferencias operativas entre adaptadores iniciales

| Aspecto | `OpenRouterAdapter` | `OllamaAdapter` |
| :--- | :--- | :--- |
| **Endpoint** | `https://openrouter.ai/api/v1/chat/completions` | `${OLLAMA_BASE_URL}/chat/completions` (protocolo OpenAI-compatible; desde Docker hacia host: `http://host.docker.internal:11434/v1`) |
| **Autenticación** | `Authorization: Bearer <decryptedApiKey>` obligatoria | Sin clave obligatoria (cabecera marcador local ignorada por Ollama) |
| **Cabeceras extra** | `HTTP-Referer` y `X-Title` para identificación de app | Ninguna especial |
| **Streaming y parseo** | Reutiliza `openai-sse-stream.helper.ts`; ignora keep-alives `: OPENROUTER PROCESSING` | Reutiliza `openai-sse-stream.helper.ts`; timeout inicial más tolerante para carga en frío del modelo en RAM/VRAM |
| **Contabilidad** | Solicita `stream_options.include_usage = true`; registra tokens y `estimatedCostUsd` | Costo local `"0.00000000"`; registra tokens si Ollama los informa |
| **Errores sanitizados** | Mapea HTTP 401/403 → `provider_auth_failed`, 402 → `insufficient_credits`, 429 → `rate_limited`; nunca expone cabeceras ni API key | Mapea fallos de conexión → `ollama_unreachable` (`503`) |

### 5.3 Diccionarios tipados de modelos (en lugar de enums rígidos)

Cada proveedor mantiene un diccionario inmutable indexado por una **clave interna estable (`modelKey`)** dentro de `src/ai/catalogs/`:

| Propiedad de entrada | Tipo | Propósito |
| :--- | :--- | :--- |
| `modelKey` | `string` | Clave estable usada en `Chat.activeModelKey` y peticiones del frontend (ej. `mimo-v2-6-flash`, `qwen-9b-local`) |
| `displayName` | `string` | Nombre simplificado mostrado en el selector de Vue 3 (ej. *"Xiaomi MiMo-V2.6-Flash"*) |
| `providerModelId` | `string` | Identificador exacto enviado al proveedor y persistido en `Message.providerModelId` |
| `requiresApiKey` | `boolean` | Indica si el servicio debe exigir credencial descifrada antes de invocar al adapter |
| `supportsStructuredJson` | `boolean` | Permite priorizar modelos fiables para actualizaciones JSON de `GameState` |
| `contextWindowTokens` | `number` | Referencia para presupuestar la ventana de contexto |
| `isActive` | `boolean` | Permite retirar un modelo del selector sin romper chats ni registros históricos |

**Separación de referencia vs. auditoría:** si un proveedor renombra o reemplaza un slug, basta actualizar `providerModelId` en el diccionario sin migrar la tabla `chats`; mientras tanto, `messages.provider_model_id` conserva el identificador exacto que atendió cada turno histórico.

---

## 6. Seguridad, autenticación y criptografía

### 6.1 Autenticación JWT + sesiones revocables (sin Redis)
- **Access Token (JWT):** firmado con `HS256` mediante `JWT_ACCESS_SECRET`, TTL corto (`15m`), enviado en `Authorization: Bearer <accessToken>`. Payload mínimo: `sub` (`userId`), `sid` (`sessionId`), `username`, `jti`, `iat`, `exp`. **Nunca** incluye `apiKey`, `encryptedApiKey`, `email` ni `passwordHash`.
- **Refresh Token:** token de vida larga (`7d`, configurable) entregado exclusivamente en cookie `HttpOnly` (`rp_refresh_token`, `SameSite=Lax`, `Path=/api/auth`, `Secure` en producción). En `sessions.token_hash` se persiste únicamente su hash.
- **Rotación y revocación:** `/api/auth/refresh` rota el token en `sessions`; `/api/auth/logout` establece `sessions.revoked_at`. El `JwtAuthGuard` verifica firma/expiración del JWT y estado activo de `sid` en `sessions`, garantizando cierre de sesión inmediato sin Redis.
- **Contraseñas de usuario:** almacenadas en `users.password_hash` mediante hash unidireccional fuerte (**Argon2id** o **bcrypt**), nunca cifradas reversiblemente.
- **Excepción `McpModule` (`/api/mcp`):** el servidor MCP sobre Streamable HTTP (*stateless*) utiliza `McpBasicAuthGuard` con **HTTP Basic Auth** (`email:password` o `username:password` verificado con `bcrypt` en `AuthService.verifyBasicCredentials`, sin crear filas en `sessions`). En despliegues en línea debe exponerse únicamente detrás de **HTTPS/TLS**. `McpModule` es una capa de transporte superior sin TypeORM ni repositorios propios; delega en los servicios existentes preservando el carácter *stateless* de `AiModule` y el aislamiento entre `CharacterChatModule` y `RoleplayModule`. Detalle completo en [mcp.md](./mcp.md).

### 6.2 Cifrado en reposo de API keys (BYOK)
- **Algoritmo:** **AES-256-GCM** usando `node:crypto` nativo (cero librerías criptográficas externas).
- **Clave maestra:** `APP_MASTER_KEY` de 32 bytes (256 bits) codificada en base64, estrictamente separada de `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` y `DICE_ROLL_SIGNING_SECRET`.
- **Parámetros obligatorios:**
  - IV aleatorio criptográfico de **12 bytes** generado en cada cifrado (nunca reutilizado).
  - `authTagLength: 16` fijado explícitamente al cifrar y al descifrar.
  - Formato versionado autocontenido: `v1:k1:<iv_b64>:<tag_b64>:<ciphertext_b64>` (facilita rotación futura de clave `k2` sin romper registros antiguos).
- **Ciclo de vida en memoria:** se descifra exclusivamente dentro del flujo de llamada al proveedor remoto y se descarta al finalizar la operación. Los errores de validación de etiqueta (`authTag`) abortan la operación y se reportan como dato corrupto sin filtrar detalles internos.
- **Higiene contra fugas:** prohibido registrar `apiKey`, `encryptedApiKey` o headers `Authorization` en loggers, excepciones HTTP o archivos de respaldo JSON.

### 6.3 Integridad de tiradas de dado en `RoleplayModule`
- `DiceService` genera números aleatorios en el servidor (usando `crypto.randomInt` para azar real uniforme) y aplica `Chat.diceBiasMode`:
  - `fair`: 1 tirada estándar.
  - `favorable`: ventaja (2 tiradas, se toma la mayor).
  - `epic`: ventaja o ajuste de alivio ante rachas de fallos.
- El resultado incluye el veredicto resuelto (`success`, `partial_success`, `failure`) y se devuelve junto a un `rollToken` firmado con HMAC-SHA256 (`DICE_ROLL_SIGNING_SECRET`) y expiración corta (p. ej. 5 minutos). Así se verifica autenticidad al enviar el turno GM sin crear una tabla extra en BD.

---

## 7. Ensamblado de contexto, memoria y streaming SSE

### 7.1 Presupuestador de contexto (orden estático → dinámico)
Para reducir el consumo de tokens y maximizar aciertos de *prompt caching* en proveedores compatibles de OpenRouter, `PromptBuilderService` ensambla el array de mensajes en orden determinista:

1. **Capa 0 — Identidad estática (`system`):** `personality`, reglas de formato y `localNotes` únicamente de los personajes vinculados con `isActiveInScene = true`. `Character.introduction` **nunca** se incluye.
2. **Capa 1 — Identidad del jugador (`system`):** `Chat.personaSnapshot` inyectado como texto plano (sin *tool calling*).
3. **Capa 2 — Reglas de mundo condicionales (`system`):** entradas activas de `LorebookEntry` cuyas `keywords` coincidan con los últimos turnos, ordenadas por `priority` y acotadas a un porcentaje del presupuesto (p. ej. ~15 %).
4. **Capa 3 — Memoria episódica (`system`, lista para v2):** bloques condensados de `MemorySummary` ordenados por `endSequence`.
5. **Capa 4 — Estado de partida y dado (`system`, solo `roleplay_game`):** proyección compacta de `GameState` (`location`, `currentObjective`, `attributes` en formato `nombre: valor/max`, `inventory` en formato `objeto xCant`, `activeStatuses`, `npcNotes`) y resultado interpretado de la tirada del turno. Las descripciones detalladas solo se incluyen cuando aportan contexto específico.
6. **Capa 5 — Ventana reciente (`user` / `assistant`):** últimos mensajes `valid` (e `incomplete` continuados) que quepan en el presupuesto restante, garantizando la inclusión íntegra del último mensaje del usuario.

### 7.2 Estrategia de actualización de `GameState` en `roleplay_game`
Para preservar streaming fluido y evitar que modelos económicos rompan la narración con JSON malformado:
- **Fase 1 (streaming):** el GM genera la narración libre hacia el usuario en tiempo real (`token`).
- **Fase 2 (actualización estructurada):** tras cerrar la narración, se emite `status: updating_game_state` y se ejecuta una llamada ligera con `completeText` solicitando únicamente un parche JSON compacto de cambios (o ninguno si no hubo cambios mecánicos). Si el modelo devuelve JSON inválido, la narración ya entregada se conserva intacta y el usuario puede ajustar la ficha manualmente sin perder el turno.

### 7.3 Streaming SSE, cancelación y concurrencia
- **Transporte:** `POST` con respuesta `text/event-stream` (`Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`) y pings `: ping\n\n` cada ~15 s.
- **Cancelación:** el frontend usa `fetch()` + `ReadableStream` + `AbortController`. Al cancelar, el controlador propaga el aborto al `AbortSignal` del adapter; el texto ya recibido se guarda como `incomplete`.
- **Bloqueo por conversación:** un mapa en memoria por `chatId` (suficiente para despliegue de instancia única sin Redis) evita dos generaciones simultáneas sobre el mismo chat devolviendo `409 generation_in_progress`.
- **Estados visibles sin parpadeo:** solo se emiten eventos `status` para etapas con latencia perceptible (`preparing_scene`, `building_context`, `compacting_memory`, `awaiting_model`, `updating_game_state`).
- **Enrutamiento y detección de cortes en `OpenRouterAdapter`:** se envía `reasoning: { enabled: false }` para evitar salidas vacías por consumo total en pensamiento interno, y no se fuerza `provider: { sort: 'price' }` para priorizar estabilidad del proveedor. Si el stream cierra sin `finish_reason: "stop"` explícito, `parseOpenAiSseStream` devuelve `finishReason: 'length'` para persistir la respuesta como `incomplete` y habilitar el botón `Continuar`.
- **Preferencias locales del cliente (`frontend`):** `useClientPreferences` persiste en `localStorage` (`fantacia_client_preferences_v1`) los ajustes exclusivamente locales que no requieren columnas de BD: `autoSwitchModelOnFailure`, `maxAutoModelSwitches`, `fallbackModelRotationList`, `ttsVoiceUri`, `ttsRate` y `ttsPitch`. La lectura en voz alta (`useTextToSpeech`) usa `window.speechSynthesis` del navegador sin llamadas de red.
- **Capa de micro-animaciones (`frontend/src/style.css`):** tokens globales y recetas de `transitions.dev` (`button-press-and-hover`, `modal-open-close`, `toast-open-close`, `shimmer-text`, `drawer-sheet`, `list-row-enter-and-exit`), todas con soporte de `prefers-reduced-motion: reduce` y listener pasivo `touchstart` en `main.ts` para `:active` en iOS Safari.

---

## 8. Almacenamiento S3-compatible y respaldo JSON

### 8.1 Interruptor binario `S3_ENABLED`
`StorageService` encapsula un cliente compatible con la API de S3 (`@aws-sdk/client-s3` con `forcePathStyle: true` para compatibilidad directa con MinIO):
- **`S3_ENABLED=true`:** habilita `/api/media/upload`, `/api/media/generate-image` (previa validación de `costAcknowledged: true`) y `/api/media/object`. En base de datos se guarda solo la ruta relativa (`avatars/<userId>/<uuid>.webp`), nunca la URL del host de MinIO o S3.
- **`S3_ENABLED=false`:** el backend rechaza cualquier subida, generación o lectura de objetos con `403 s3_storage_disabled` y la UI oculta esas opciones dejando activa únicamente `external_url`.
- **Seguridad en lectura (`/api/media/object`):** valida el parámetro `path` contra *path traversal* (`..`, rutas absolutas o prefijos no permitidos) antes de consultar el bucket.

### 8.2 Arquitectura de exportación e importación JSON
`BackupService` implementa el flujo con patrón orquestador y transacción única al importar:
- **Exportación:** soporta `character`, `chat` (autocontenido) y `full_backup`, añadiendo `schemaVersion` y `exportedAt` y excluyendo estrictamente `ai_credentials`, `sessions` y `password_hash`.
- **Importación:** valida `schemaVersion` y estructura, construye un mapa en memoria `Map<oldId, newId>` regenerando todos los UUIDs, inserta en orden topológico (`personas` → `tags` → `characters` → `character_tags` → `lorebook_entries` → `chats` → `chat_characters` → `game_states` → `memory_summaries` → `messages`) y confirma la transacción completa o revierte ante cualquier error.
- **Nota operativa:** los archivos binarios almacenados en MinIO/S3 viven en su propio volumen/bucket y deben respaldarse aparte si se elimina el volumen de almacenamiento de objetos.

---

## 9. Topología de despliegue Docker Compose y entorno

### 9.1 Servicios y red interna
```text
[ Navegador (Vue 3) ]
         |
         v  http://localhost:8080 (único puerto público HTTP)
+--------------------+
|   web (Nginx)      |  Sirve SPA estática (/ -> index.html)
|   proxy_buffering  |  Reenvía /api/* -> http://api:3000 (sin buffer SSE)
+--------------------+
         |  red interna Docker
         v
+--------------------+        +--------------------+
|   api (NestJS)     |------->| postgres (PG 16)   |  Volumen: pgdata
+--------------------+        +--------------------+
    |          |
    |          +------------->[ minio (perfil s3)  ]  Opcional (S3_ENABLED=true)
    |                                                 Volumen: miniodata
    +------------------------>[ OpenRouter (HTTPS) / Ollama (host.docker.internal) ]
```

- **Exposición en local / LAN:** `web` se publica en `0.0.0.0:8080:80` para permitir acceso desde otros dispositivos en la misma red Wi-Fi sin abrir puertos en el router; `postgres` (`127.0.0.1:5432:5432`) y `minio` (`127.0.0.1:9000-9001`) permanecen restringidos a loopback y `api` solo usa `expose: ["3000"]` dentro de la red Docker.
- **Perfil opcional para MinIO:** el servicio `minio` se define con `profiles: ["s3"]` para no consumir memoria cuando `S3_ENABLED=false`. Se levanta con `docker compose --profile s3 up -d` cuando se necesite probar subida/generación de imágenes en local.
- **Migraciones TypeORM:** `DB_SYNC=true` únicamente en desarrollo inicial; para despliegues estables o producción se usa `DB_SYNC=false` y migraciones explícitas (`typeorm migration:run`).

### 9.2 Matriz consolidada de variables de entorno (`.env`)

| Variable | Obligatoria | Descripción |
| :--- | :---: | :--- |
| `NODE_ENV` | Sí | `development` o `production` |
| `PORT` | Sí | Puerto interno de NestJS (`3000`) |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Sí | Credenciales de PostgreSQL |
| `DB_HOST` / `DB_PORT` | Sí | Host (`postgres` en Docker, `localhost` fuera) y puerto (`5432`) |
| `DB_SYNC` | Sí | `true` solo en dev; `false` en producción |
| `JWT_ACCESS_SECRET` / `JWT_ACCESS_TTL` | Sí | Firma y vigencia del Access JWT (ej. `15m`) |
| `JWT_REFRESH_SECRET` / `JWT_REFRESH_TTL_DAYS` | Sí | Firma/validación y vigencia del Refresh Token (ej. `7`) |
| `APP_MASTER_KEY` | Sí | Clave maestra de 32 bytes en base64 para AES-256-GCM (independiente de JWT) |
| `DICE_ROLL_SIGNING_SECRET` | Sí | Secreto HMAC para `rollToken` en `RoleplayModule` |
| `OLLAMA_BASE_URL` | No | URL base OpenAI-compatible de Ollama (ej. `http://host.docker.internal:11434/v1`) |
| `OPENROUTER_APP_URL` / `OPENROUTER_APP_NAME` | No | Cabeceras `HTTP-Referer` y `X-Title` enviadas a OpenRouter |
| `S3_ENABLED` | Sí | `true` o `false` (controla subida y generación IA de imágenes) |
| `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` / `S3_FORCE_PATH_STYLE` | Si `S3_ENABLED=true` | Configuración del almacenamiento compatible con S3 (MinIO, R2, S3) |
| `MEDIA_MAX_UPLOAD_MB` | No | Límite de tamaño por imagen subida (default `5`) |
| `MCP_ENABLED` | No | `true` o `false` (default `true`); habilita o rechaza `POST /api/mcp` |
| `MCP_ALLOWED_ORIGINS` | No | Lista CSV opcional de orígenes permitidos para mitigar *DNS rebinding* cuando el cliente MCP envía cabecera `Origin` |
| `SEED_SYSTEM_PASSWORD` | No | Contraseña del usuario `system1` del seeder de personajes globales (si se omite, se genera una aleatoria). El seeder es idempotente (*insert-if-missing*) y se omite con `NODE_ENV=test` |

La guía operativa completa de despliegue con Docker Compose, Nginx, Ollama, MinIO y respaldos se encuentra en [deploy.md](./deploy.md).

---

## 9.1 Estrategia de contexto, paginación y continuidad de chats largos

- **Paginación automática hacia atrás (`GET /api/chats/:chatId/messages`):** cuando no se envía `afterSequence`, `MessageRepository.findByCursor` consulta los mensajes más recientes (`ORDER BY sequence DESC`) y los invierte a orden cronológico (`ASC`). El frontend carga los últimos **50** mensajes al abrir y solicita bloques de **100** anteriores con `beforeSequence` al hacer scroll cerca del borde superior, preservando la posición de lectura.
- **Presupuesto dinámico de prompt (`PromptBuilderService`):**
  - El lorebook se limita a `LOREBOOK_BUDGET_RATIO = 0.15` del presupuesto de entrada.
  - Los resúmenes de memoria (`MemorySummary`) se limitan a `MEMORY_SUMMARY_BUDGET_RATIO = 0.25`: mientras quepan todos, no se recorta ninguno; al acercarse al límite de la ventana, conserva los más recientes (siempre al menos el último).
- **Compactación y resumen maestro (*Continuar en chat nuevo*):**
  - `MemoryCompactionService.scheduleAutoCompactionIfNeeded` compacta en segundo plano al acumular 28 mensajes sin resumir (conservando los 12 más recientes).
  - `POST /api/chats/:chatId/summaries/digest` consolida resúmenes + mensajes pendientes en un resumen maestro editable en modal (`ContinueInNewChatModal.vue`).
  - `POST /api/character-chat/chats/:chatId/continue` y `POST /api/roleplay/chats/:chatId/continue` crean un chat nuevo con ese resumen como `MemorySummary` inicial (`startSequence: 1, endSequence: 1`) en una transacción, respetando las fronteras entre módulos (`RoleplayModule` clona `GameState`).
- **Edición del último turno en compositor:** la UI carga el texto del último mensaje del usuario en el compositor inferior (en lugar de un editor inline dentro de la burbuja), con confirmación/aviso de reversión en `roleplay_game`.

---

## 10. Checklist de cumplimiento arquitectónico

Antes de dar por terminada cualquier funcionalidad o revisión de código, verificar:
1. Ningún servicio inyecta `@InjectRepository(...)` directamente; todo acceso a BD pasa por `repositories/`.
2. `AiModule` no depende de TypeORM ni de ningún otro módulo de dominio.
3. `CharacterChatModule` y `RoleplayModule` no tienen importaciones cruzadas.
4. Los flujos compuestos siguen el patrón Orquestador (método público limpio + auxiliares `private`).
5. Ninguna API key, cabecera `Authorization`, `tokenHash` ni `passwordHash` aparece en respuestas JSON, JWT, logs ni exportaciones.
6. Todo identificador en código y respuesta JSON está en inglés; toda etiqueta, estado SSE mostrado y mensaje de error al usuario está en español.
7. Los errores de dominio usan subclases de `DomainException` organizadas en un archivo por entidad o función lógica (`<entidad-o-funcion>.exceptions.ts`, sin `domain` en el nombre), registradas en `docs/excepciones-dominio.md` (sin `new Error(...)` genérico en servicios ni adaptadores).
8. Las funciones con múltiples validaciones, parseos o mapeos se dividen en auxiliares pequeños y planos (sin `if/else` ni bucles anidados).