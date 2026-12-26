# Estrategia y Estructura de Pruebas del Backend

**Proyecto:** Plataforma web de chat y juego de rol con personajes de fantasía (BYOK)  
**Archivo:** `docs/estrategia-de-pruebas.md`  
**Versión:** 1.0  
**Estado:** Diseño aprobado para implementación (sin pruebas implementadas aún)  
**Relacionado con:** `AGENTS.md`, `docs/requerimientos.md`, `docs/arquitectura.md`, `docs/modelo-de-datos.md`, `docs/diseño-api.md`, `docs/catalogo-modelos.md`, `docs/excepciones-dominio.md`

---

## 1. Propósito, alcance y convenciones

Este documento define **cómo debe estructurarse e implementarse** la suite de pruebas del backend (`backend/`), cubriendo pruebas **unitarias** e **integración** para tres categorías obligatorias en cada flujo:

- **Happy path (`HP`):** comportamiento nominal esperado según `docs/`.
- **Bad path (`BP`):** entradas inválidas, permisos denegados, conflictos de negocio y fallos de dependencias externas (validando `DomainException`, código HTTP, `error.code`, `retryable` y mensaje en español).
- **Casos borde (`CB`):** límites numéricos, strings vacíos o solo espacios, concurrencia real, chunks SSE partidos, desconexiones abruptas, payloads malformados y estado residual.

### 1.1 Reglas obligatorias
1. **Solo backend:** este documento cubre exclusivamente `backend/` (configuración, criptografía, guards, filtros, `AiModule`, `SharedModule`, `CharacterChatModule`, `RoleplayModule`, repositorios TypeORM y migraciones).
2. **Sin Redis ni APIs externas reales:** ninguna prueba unitaria ni de integración debe consumir OpenRouter real ni depender de una instancia local activa de Ollama. Se usan *mocks* de `fetch`, servidores HTTP locales simulados y clientes S3 simulados (o MinIO opcional bajo perfil `--profile s3`).
3. **PostgreSQL real en integración:** no usar SQLite en memoria. El esquema depende de `uuid` (`pgcrypto`), `text[]`, `jsonb`, `numeric(12,8)`, restricciones `CHECK`, índices compuestos y bloqueo pesimista (`pessimistic_write`).
4. **Convención de idiomas (`AGENTS.md` §3):**
   - Nombres de archivos, bloques `describe`/`it`, helpers y fixtures en **inglés**.
   - Aserciones sobre textos visibles (`userMessage`, mensajes de validación en `details[].reason`) en **español**.
5. **Tipado estricto y limpieza:** prohibido `any`, `console.*` y silenciamiento de errores en el código de pruebas. Reutilizar fábricas tipadas de fixtures.
6. **Casos de regresión de auditoría:** los casos marcados con `[REG-<ID>]` corresponden a fallos o brechas detectados en la auditoría técnica del backend (p. ej. `[SEC-01]`, `[LOG-01]`) y funcionan como pruebas de regresión para garantizar que las correcciones aplicadas en el árbol actual no vuelvan a romperse.

---

## 2. Stack de pruebas y estructura de carpetas propuesta

### 2.1 Herramientas recomendadas (`devDependencies` en `backend/package.json`)
- **Runner y aserciones:** `jest`, `ts-jest`, `@types/jest`
- **Pruebas NestJS y HTTP/SSE:** `@nestjs/testing`, `supertest`, `@types/supertest`
- **Base de datos de integración:** PostgreSQL 16 efímero (servicio `postgres-test` en un override de Docker Compose o instancia dedicada `fantacia_test` ejecutada con `DB_SYNC=false` y migraciones reales).

### 2.2 Organización de directorios
`backend/tsconfig.build.json` ya excluye `test` y `**/*spec.ts`, por lo que se recomienda ubicar toda la suite bajo `backend/test/` para mantener `backend/src/` enfocado en producción:

```text
backend/
├── jest.config.ts                     # Configuración de pruebas unitarias
├── jest.integration.config.ts         # Configuración de pruebas de integración (runInBand)
├── .env.test                          # Variables de prueba (secretos falsos independientes, DB_SYNC=false)
└── test/
    ├── helpers/
    │   ├── test-app.factory.ts        # Levanta TestingModule / NestApplication con ValidationPipe, cookie-parser y HttpExceptionFilter
    │   ├── database-reset.helper.ts   # Ejecuta migraciones una vez y limpia tablas con TRUNCATE ... CASCADE entre suites
    │   ├── auth-session.helper.ts     # Registra usuarios, obtiene accessToken y cookie rp_refresh_token
    │   ├── mock-ai-server.helper.ts   # Servidor HTTP local OpenAI-compatible (SSE, keep-alive, chunk splitting, errores HTTP, aborto)
    │   ├── mock-s3.helper.ts          # Doble en memoria de S3Client compatible con PutObjectCommand / GetObjectCommand
    │   └── sse-client.helper.ts       # Lector de respuestas text/event-stream con AbortController y parseo de eventos
    ├── fixtures/
    │   ├── users.fixture.ts
    │   ├── characters.fixture.ts
    │   ├── chats.fixture.ts
    │   ├── game-state.fixture.ts
    │   ├── sse-payloads.fixture.ts
    │   └── backups.fixture.ts
    ├── unit/
    │   ├── config/
    │   │   └── env.validation.spec.ts
    │   ├── common/
    │   │   ├── aes-gcm.service.spec.ts
    │   │   ├── http-exception.filter.spec.ts
    │   │   ├── jwt-auth.guard.spec.ts
    │   │   ├── sse-writer.helper.spec.ts
    │   │   ├── pagination.helper.spec.ts
    │   │   ├── pg-error.helper.spec.ts
    │   │   └── request-id.middleware.spec.ts
    │   ├── ai/
    │   │   ├── openai-compatible.helper.spec.ts
    │   │   ├── openai-sse-stream.helper.spec.ts
    │   │   ├── openrouter.adapter.spec.ts
    │   │   ├── ollama.adapter.spec.ts
    │   │   ├── ai-adapter.factory.spec.ts
    │   │   ├── ai.service.spec.ts
    │   │   └── prompt-builder.service.spec.ts
    │   ├── shared/
    │   │   ├── auth.service.spec.ts
    │   │   ├── settings.service.spec.ts
    │   │   ├── ai-credential-resolver.service.spec.ts
    │   │   ├── persona.service.spec.ts
    │   │   ├── tag.service.spec.ts
    │   │   ├── character.service.spec.ts
    │   │   ├── lorebook.service.spec.ts
    │   │   ├── lorebook-matcher.service.spec.ts
    │   │   ├── storage.service.spec.ts
    │   │   ├── media.service.spec.ts
    │   │   ├── chat-generation-lock.service.spec.ts
    │   │   ├── memory-compaction.service.spec.ts
    │   │   ├── turn-stream-support.service.spec.ts
    │   │   ├── chat-base.service.spec.ts
    │   │   ├── backup.service.spec.ts
    │   │   └── helpers.spec.ts        # avatar-url.helper.ts, slug.helper.ts, persona-snapshot.helper.ts
    │   ├── character-chat/
    │   │   └── character-chat-turn.service.spec.ts
    │   └── roleplay/
    │       ├── dice.service.spec.ts
    │       ├── game-state.service.spec.ts
    │       ├── roleplay-state-patch.service.spec.ts
    │       └── roleplay-turn.service.spec.ts
    └── integration/
        ├── migrations-schema.int-spec.ts
        ├── auth.int-spec.ts
        ├── settings.int-spec.ts
        ├── ai-catalog.int-spec.ts
        ├── personas-tags.int-spec.ts
        ├── characters-lorebook.int-spec.ts
        ├── media.int-spec.ts
        ├── chats-messages-usage.int-spec.ts
        ├── character-chat-stream.int-spec.ts
        ├── roleplay-stream.int-spec.ts
        └── backup.int-spec.ts
```

### 2.3 Scripts sugeridos en `backend/package.json`

| Script | Propósito |
| :--- | :--- |
| `test` | Ejecuta la suite unitaria (`jest --config jest.config.ts`) |
| `test:watch` | Modo watch para desarrollo local de unitarios |
| `test:cov` | Cobertura sobre `src/**/*.ts` excluyendo `main.ts`, `*.module.ts`, `*.entity.ts` y migraciones |
| `test:int` | Ejecuta integración en serie (`jest --config jest.integration.config.ts --runInBand`) |
| `test:all` | Ejecuta `typecheck`, `test` y `test:int` |

### 2.4 Criterios de cobertura mínima sugeridos
- **Seguridad, criptografía y dominio crítico (`AesGcmService`, `JwtAuthGuard`, `DiceService`, `StorageService`, `LorebookMatcherService`, `PromptBuilderService`, `openai-sse-stream.helper.ts`):** `>= 90 %` de ramas y líneas.
- **Servicios de aplicación y respaldo (`AuthService`, `MediaService`, `GameStateService`, `BackupService`, `CharacterChatTurnService`, `RoleplayTurnService`):** `>= 85 %` de líneas.
- **Repositorios y controladores:** cubiertos principalmente por `test/integration/` (transacciones, SQL real, constraints, pipes y transporte SSE).

### 2.5 Estrategia de aislamiento y determinismo
- **Unitarios:** cero acceso a red ni base de datos; repositorios y colaboradores sustituidos con dobles tipados (`jest.Mocked<...>`). Usar `jest.useFakeTimers()` para probar expiración de `rollToken`, pings `: ping\n\n` de 15 s y timeouts de conexión.
- **Integración:** ejecutar con `--runInBand` sobre una única base `fantacia_test`. Correr `migration:run` en `globalSetup` (o al inicio del suite de migraciones). Limpiar datos entre `it` o `beforeEach` mediante `TRUNCATE TABLE ... RESTART IDENTITY CASCADE` en orden seguro.
- **Aislamiento de secretos en `.env.test`:** cuatro secretos base64/texto distintos y claramente ficticios (`APP_MASTER_KEY` de exactamente 32 bytes base64, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DICE_ROLL_SIGNING_SECRET`), `S3_ENABLED=false` por defecto (sobrescribiendo por `TestingModule` en `media.int-spec.ts` para probar ambos estados).
- **Aserciones negativas de seguridad:** crear un helper reutilizable `assertNoSensitiveFields(payload)` que verifique recursivamente la ausencia de `apiKey`, `encryptedApiKey`, `encrypted_api_key`, `passwordHash`, `password_hash`, `tokenHash`, `token_hash` y `Authorization`.

---

## 3. Diseño de pruebas unitarias (`backend/test/unit/`)

### 3.1 Configuración y utilidades transversales

#### `config/env.validation.spec.ts` → `validateEnvironment`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-ENV-01` | HP | Entorno válido con `S3_ENABLED=false` | Variables mínimas requeridas, sin variables S3 | Retorna `ValidatedEnvironment` con defaults (`PORT=3000`, `DB_SYNC=false`, `MEDIA_MAX_UPLOAD_MB=5`). |
| `U-ENV-02` | HP | Entorno válido con `S3_ENABLED=true` | Incluye endpoint, región, bucket, access/secret key | Retorna configuración S3 normalizada sin espacios extremos. |
| `U-ENV-03` | BP | `APP_MASTER_KEY` con longitud distinta a 32 bytes | Base64 de 16 o 33 bytes | Lanza error fail-fast mencionando 32 bytes. |
| `U-ENV-04` | BP | Secretos repetidos entre sí | `APP_MASTER_KEY === JWT_ACCESS_SECRET` (o cualquier par igual) | Lanza error fail-fast exigiendo los 4 secretos distintos. |
| `U-ENV-05` | BP | `S3_ENABLED=true` con falta de una variable S3 | Omite `S3_BUCKET` o `S3_SECRET_KEY` | Lanza error fail-fast por variable obligatoria faltante. |
| `U-ENV-06` | BP | `NODE_ENV`, booleanos o enteros inválidos | `NODE_ENV=staging`, `S3_ENABLED=yes`, `PORT=-1` o `3.5` | Lanza error fail-fast descriptivo. |
| `U-ENV-07` | CB | Valores con espacios alrededor | `"  3000  "`, `"  openrouter-app  "` | Recorta espacios correctamente; strings vacíos opcionales quedan `undefined`. |
| `U-ENV-08` | CB | `[REG-SEC-05]` `APP_MASTER_KEY` con base64 no canónico o `JWT_ACCESS_TTL` inválido | `"abc$"` / `"invalid_ttl"` / `CHANGE_ME_...` en `production` | Fail-fast rechazando formato inválido y placeholders en producción. |

#### `common/aes-gcm.service.spec.ts` → `AesGcmService`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-CRY-01` | HP | Ida y vuelta cifrar/descifrar | `"sk-or-v1-abc123def456"` | Descifrado idéntico; salida en formato `v1:k1:<iv>:<tag>:<ct>` (5 segmentos). |
| `U-CRY-02` | HP | Unicidad de IV por cifrado | Cifrar el mismo secreto 2 veces | IVs y ciphertexts distintos; ambos descifran al mismo valor. |
| `U-CRY-03` | HP | Enmascarado de API key (`maskApiKey`) | Clave `sk-or-v1-...9f4a`, clave genérica larga y clave corta (`<= 8` chars) | `"sk-or-...9f4a"`, `"xxxx...yyyy"` y máscara con asteriscos sin exponer el secreto completo. |
| `U-CRY-04` | HP | Hash de token opaco (`hashOpaqueToken`) | Token aleatorio | Determinista en hex (64 chars) y distinto para inputs distintos. |
| `U-CRY-05` | BP | `APP_MASTER_KEY` inválida en constructor | Clave de 16 bytes en base64 | Lanza `InvalidMasterKeyException` (`500`, `invalid_master_key`). |
| `U-CRY-06` | BP | Cifrar secreto vacío / solo espacios | `""` o `"   "` | Lanza `EmptySecretEncryptionException` (`400`, `empty_secret_value`). |
| `U-CRY-07` | BP | Hash de token vacío | `""` | Lanza `EmptyTokenHashException` (`400`, `empty_token_value`). |
| `U-CRY-08` | BP | Formato corrupto o segmentos vacíos | Menos/más de 5 partes o `v1:k1::tag:ct` | Lanza `InvalidEncryptedPayloadFormatException` (`500`). |
| `U-CRY-09` | BP | Versión o `keyId` no soportado | `v2:k1:...` o `v1:k2:...` | Lanza `UnsupportedEncryptedPayloadVersionException` (`500`). |
| `U-CRY-10` | BP | Dimensiones inválidas de IV/tag/ciphertext | IV de 11 bytes, tag de 15 bytes o ciphertext vacío | Lanza `InvalidEncryptedPayloadDimensionsException` (`500`). |
| `U-CRY-11` | BP | Manipulación de ciphertext o `authTag` (o clave distinta) | Invertir 1 byte del ciphertext o del tag | Lanza `EncryptedCredentialIntegrityException` (`500`) sin filtrar el secreto ni el stack criptográfico. |
| `U-CRY-12` | CB | Secretos con caracteres Unicode y longitudes extremas | 1 char y 512 chars UTF-8 con emojis/acentos | Ida y vuelta exacta sin truncamiento. |

#### `common/http-exception.filter.spec.ts` → `HttpExceptionFilter`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-FLT-01` | HP | Mapeo de `DomainException` | `InsufficientCreditsException` sin `X-Request-Id` | HTTP `402`, JSON `{ error: { code, message (es), retryable: true, requestId: 'req_...' } }` y cabecera `X-Request-Id`. |
| `U-FLT-02` | HP | Propagación de `X-Request-Id` entrante | Header `x-request-id: req_custom` | Reutiliza el mismo ID en body y respuesta. |
| `U-FLT-03` | HP | `DomainException` con `details` | Error con lista `{ field, reason }` | Incluye `details` intacto en el payload. |
| `U-FLT-04` | BP | `HttpException` de validación (`rawMessage` array) | Lista de errores de `ValidationPipe` | HTTP `400`, `code: 'validation_error'`, mensaje en español y `details` poblado (`[REG-REQ-01]`: verificar `field` real). |
| `U-FLT-05` | BP | Excepción desconocida (`new Error('secret db leak')`) | Error no controlado | HTTP `500`, `code: 'internal_server_error'`, `retryable: true`, mensaje genérico en español sin filtrar `secret db leak`. |
| `U-FLT-06` | CB | `[REG-LOG-03]` Excepción tras `response.headersSent === true` | Simular fallo post-`flushHeaders()` en SSE | No llama `setHeader`, `status` ni `json`; cierra con `response.end()` si no terminó. |
| `U-FLT-07` | CB | `[REG-REQ-01]` Excepción nativa de NestJS en inglés (`ParseUUIDPipe`, `404 Cannot GET`) | `BadRequestException('Validation failed (uuid v 4 is expected)')` | Devuelve mensaje amigable en español, no texto crudo en inglés. |

#### `common/jwt-auth.guard.spec.ts` → `JwtAuthGuard`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-GRD-01` | HP | Ruta marcada con `@Public()` | Sin cabecera `Authorization` | Retorna `true` sin consultar `JwtService` ni `SessionRepository`. |
| `U-GRD-02` | HP | Token Bearer válido y sesión activa del mismo usuario | JWT con `sub`, `sid`, `username`, `jti`; sesión no revocada ni expirada | Inyecta `request.user` (`userId`, `sessionId`, `username`) y retorna `true`. |
| `U-GRD-03` | BP | Ausencia o esquema distinto de `Bearer` | Sin header, `Basic xxx`, o `Bearer   ` | Lanza `InvalidOrExpiredSessionException` (`401`). |
| `U-GRD-04` | BP | JWT expirado, mal firmado o sin `sub`/`sid`/`username` | Token inválido o con payload incompleto | Lanza `InvalidOrExpiredSessionException` (`401`). |
| `U-GRD-05` | BP | Sesión revocada, expirada o de otro usuario | `findActiveById` retorna `null` o `userId` distinto | Lanza `InvalidOrExpiredSessionException` (`401`). |
| `U-GRD-06` | CB | `[REG-SEC-03]` Algoritmo distinto a `HS256` | JWT firmado con `HS512` o `none` | Rechaza con `InvalidOrExpiredSessionException` (`401`); verifica llamada a `verifyAsync` con `algorithms: ['HS256']`. |

#### `common/sse-writer.helper.spec.ts` → `openSseStreamSession`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-SSEW-01` | HP | Cabeceras iniciales y envío de eventos | Abrir sesión y emitir `status` + `token` | Fija `200`, `text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, `flushHeaders()` y formato `event: ...\ndata: {...}\n\n`. |
| `U-SSEW-02` | HP | Keep-alive periódico cada 15 s | `jest.advanceTimersByTime(15_000)` | Escribe `: ping\n\n` y deja de emitir tras `close()`. |
| `U-SSEW-03` | CB | Desconexión abrupta del cliente antes de `writableEnded` | Emitir evento `close` en `response` | Dispara `abortSignal.aborted === true`; `[REG-LOG-03]` limpia el timer y no vuelve a escribir. |
| `U-SSEW-04` | CB | Llamadas múltiples a `close()` o `sendEvent()` post-cierre | Invocar `close()` 2 veces y luego `sendEvent()` | Idempotente; no escribe sobre stream cerrado ni `destroyed`. |

---

#### `common/pagination.helper.spec.ts`, `pg-error.helper.spec.ts` y `request-id.middleware.spec.ts`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-CMN-01` | HP / CB | `clampPositiveInt` (`pagination.helper.ts`) | Valores válidos, `undefined`, `0`, `-5`, `NaN`, mayores al máximo | Retorna default para inválidos y acota al máximo permitido. |
| `U-CMN-02` | HP / BP | Detector de código PostgreSQL `23505` (`pg-error.helper.ts`) | Error TypeORM `QueryFailedError` con `driverError.code = '23505'`, otro código o `null` | Identifica correctamente violación de unicidad sin falsos positivos. |
| `U-CMN-03` | HP / CB | `RequestIdMiddleware` (`request-id.middleware.ts`) | Con y sin cabecera `X-Request-Id` (o vacía/solo espacios) | Propaga el ID válido o genera `req_<id>` y lo adjunta a la respuesta HTTP. |

### 3.2 `AiModule` (stateless)

#### `ai/openai-sse-stream.helper.spec.ts` → `parseOpenAiSseStream` y `formatCostUsd`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-SSE-01` | HP | Stream estándar con tokens, `usage` y `finish_reason: "stop"` | Chunks SSE completos + `data: [DONE]` | Emite `token`, `usage` (con costo formateado a 8 decimales) y un solo `done` con `stop`. |
| `U-SSE-02` | HP | Respuesta cortada por límite (`finish_reason: "length"`) | Chunk final con `length` | Emite `done` con `finishReason: 'length'`. |
| `U-SSE-03` | HP | `formatCostUsd` con número, string decimal y `undefined` | `0.00012`, `"0.00034"`, `undefined` | `"0.00012000"`, `"0.00034000"`, `null` (o `defaultCostUsd`). |
| `U-SSE-04` | CB | Líneas partidas entre múltiples chunks de red | Partir `data: {"choices":[{"delta":{"content":"Hola"}}]}` en 3 fragmentos sin `\n` | Reconstruye buffer y emite `"Hola"` íntegro. |
| `U-SSE-05` | CB | Caracteres UTF-8 multibyte partidos entre `Uint8Array` | Partir `"á"` o emoji en bytes separados | `TextDecoder` con `{ stream: true }` reconstruye sin caracteres de reemplazo. |
| `U-SSE-06` | CB | Keep-alives `: OPENROUTER PROCESSING` y líneas vacías | Intercalados entre `data:` | Los ignora sin fallar. |
| `U-SSE-07` | CB | Último fragmento sin `\n` final al cerrar stream | `readResult.done = true` con `data: ...` en buffer | Parsea la cola y emite el chunk restante antes de `done`. |
| `U-SSE-08` | CB | JSON malformado en una línea `data:` | `data: {broken json` seguido de token válido | Ignora línea inválida defensivamente y continúa procesando el stream. |
| `U-SSE-09` | CB | `usage` llega en un chunk separado después de `finish_reason` | Chunk `stop`, luego chunk con `usage`, luego `[DONE]` | Emite ambos eventos sin perder métricas de tokens/costo. |
| `U-SSE-10` | CB | Aborto vía `AbortSignal` antes y durante `reader.read()` | Abortar `AbortController` | Emite `done` con `finishReason: 'aborted'`, libera `reader.releaseLock()` (`[REG-LOG-05]`: y llama `reader.cancel()`). |
| `U-SSE-11` | CB | Stream termina sin `finish_reason` ni `[DONE]` | EOF inesperado sin aborto | Emite `done` con `finishReason: 'stop'` (no queda colgado). |
| `U-SSE-12` | CB | `[REG-LOG-14]` `formatCostUsd` con notación científica o negativos | `"1.5e-5"`, `-0.01`, `"abc"` | `"0.00001500"` para notación científica; `defaultCostUsd` para negativos o inválidos. |

#### `ai/openrouter.adapter.spec.ts` → `OpenRouterAdapter`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-OR-01` | HP | `streamChat` exitoso | `fetch` mock devuelve `200` + `ReadableStream` SSE | Envía `Authorization: Bearer`, `HTTP-Referer`, `X-Title`, `stream_options.include_usage: true`, `provider.sort: "price"` y produce chunks normalizados. |
| `U-OR-02` | HP | `completeText` con `responseFormatJson: true` | `fetch` mock devuelve JSON válido con `usage.cost` | Envía `response_format: { type: 'json_object' }` y mapea contenido, `usage` y `finishReason`. |
| `U-OR-03` | HP | `generateImage` con `b64_json` crudo y con prefijo `data:image/webp;base64,...` | `fetch` mock devuelve imagen | Decodifica `imageBytes`, detecta `mimeType` y extrae `estimatedCostUsd`. |
| `U-OR-04` | BP | API key vacía o solo espacios | `decryptedApiKey: "  "` | Lanza `ProviderApiKeyMissingException` (`400`) antes de llamar `fetch`. |
| `U-OR-05` | BP | Mapeo de errores HTTP | `401`, `403`, `402`, `429`, `500` | `ProviderAuthFailedException` (`401`/`403`), `InsufficientCreditsException` (`402`), `RateLimitedException` (`429`), `ProviderErrorException` (`500`). Ningún mensaje expone la API key ni headers. |
| `U-OR-06` | BP | Cuerpo de stream vacío (`response.body === null`) o imagen sin `b64_json` | Mock `200` sin datos | Lanza `ProviderErrorException` (`502`). |
| `U-OR-07` | CB | `[REG-LOG-05]` Aborto durante `fetch` o timeout de stream | Rechazo `AbortError` / `TimeoutError` | Si `callerAbortSignal.aborted`, maneja cancelación sin falso `provider_error`; si es timeout, lanza `ProviderErrorException`. |
| `U-OR-08` | CB | `[REG-LOG-11]` Proxy devuelve HTML con HTTP `200` en `completeText` / `generateImage` | `response.json()` falla con `SyntaxError` | Lanza `ProviderErrorException` sanitizada (`502`). |

#### `ai/ollama.adapter.spec.ts` → `OllamaAdapter`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-OL-01` | HP | `streamChat` y `completeText` sin API key | `fetch` mock `200` | Costo fijo `"0.00000000"`, `messages` y `max_tokens` enviados a `/chat/completions`, sin cabecera `Authorization`. |
| `U-OL-02` | HP | `checkHealth` alcanzable | Mock `GET /api/tags` devuelve lista de modelos | `isReachable: true` e `installedModelIds` poblado. |
| `U-OL-03` | BP | Fallo de red al invocar chat | `fetch` rechaza (`ECONNREFUSED`) | Lanza `OllamaUnreachableException` (`503`, `ollama_unreachable`). |
| `U-OL-04` | BP | `checkHealth` caído o HTTP `500` | `fetch` falla o `!response.ok` | Retorna `{ isReachable: false, installedModelIds: [] }` sin lanzar excepción. |
| `U-OL-05` | CB | Normalización de `OLLAMA_BASE_URL` con trailing slashes | `"http://host.docker.internal:11434/v1///"` | Construye `/v1/chat/completions` y `/api/tags` sin dobles barras. |
| `U-OL-06` | CB | `[REG-LOG-11]` `checkHealth` o `completeText` reciben HTML con HTTP `200` | JSON inválido | `checkHealth` retorna `isReachable: false`; `completeText` lanza `ProviderErrorException`. |

#### `ai/ai-adapter.factory.spec.ts` y `ai/ai.service.spec.ts`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-AI-01` | HP | `AiAdapterFactory.getAdapter` | `'openrouter'`, `'ollama'` | Retorna el adaptador correspondiente. |
| `U-AI-02` | HP | `getCatalog` y `getModelsForProvider` | `includeInactive=false/true`, `structuredJsonOnly=true` | Solo incluye activos por defecto; incluye `imageStyles`; filtra `supportsStructuredJson` correctamente. |
| `U-AI-03` | HP | `resolveActiveModel` válido | `('openrouter', 'mimo-v2-6-flash')` | Retorna `providerModelId: 'xiaomi/mimo-v2.6-flash'`. |
| `U-AI-04` | BP | Proveedor inexistente o modelo inválido/inactivo | `('openai', 'x')` o `('openrouter', 'no-existe')` | `InvalidProviderException` (`400`) / `InvalidModelForProviderException` (`400`). |
| `U-AI-05` | BP | `generateImage` sobre proveedor sin soporte (`ollama`) | `('ollama', request)` | Lanza `ProviderErrorException`. |
| `U-AI-06` | BP | `streamChat`/`completeText` en `openrouter` sin `decryptedApiKey` | `decryptedApiKey: undefined` | Lanza `ProviderApiKeyMissingException` (`400`) sin invocar al adapter. |
| `U-AI-07` | CB | `[REG-LOG-09]` Separación de modalidad imagen vs chat | Resolver `image-gen-default` para chat o `gemma-4-26b-a4b` para imagen | Rechaza ambos usos cruzados. |

#### `ai/prompt-builder.service.spec.ts` → `PromptBuilderService`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-PR-01` | HP | Orden estático → dinámico (prompt caching) | Todos los layers presentes (`standard_chat` y `roleplay_game`) | Orden exacto: identidad personajes → `personaSnapshot` → lorebook → `memorySummaries` → `gameState` + tirada → mensajes recientes. |
| `U-PR-02` | HP | Exclusión estructural de `Character.introduction` y personajes inactivos | Personajes con `isActiveInScene: true` y `false` | Solo entran los `isActiveInScene: true`; `introduction` no aparece en ningún mensaje del prompt. |
| `U-PR-03` | HP | Formato compacto de `GameState` y tirada interpretada | Atributos con/sin `maxValue`, inventario, estados, NPCs, `diceRoll` | Proyecta `Vida: 16/20`, `Ingenio: 3`, `Daga de hierro x1` y `resultado interpretado: success`. |
| `U-PR-04` | CB | Presupuesto de tokens para lorebook (15 %) | Entradas de prioridad alta/baja que superan el 15 % | Prioriza mayor `priority`, omite las que no caben sin romper el orden ni lanzar error. |
| `U-PR-05` | CB | Último mensaje del usuario siempre protegido | Presupuesto muy pequeño frente a un último mensaje muy largo | Descarta turnos antiguos pero **nunca** recorta el último mensaje (`recentMessages[last]`). |
| `U-PR-06` | CB | Entradas vacías (`characters: []`, `recentMessages: []`, `personaSnapshot: "   "`) | Sin contexto opcional | No genera mensajes `system` vacíos ni lanza excepciones. |
| `U-PR-07` | CB | Atribución de hablante en chat multi-personaje | Mensaje `assistant` con `speakerName` | Formatea `[Nombre]: contenido`; si `speakerName` es nulo, mantiene el contenido limpio. |

---

### 3.3 `SharedModule`

#### `shared/auth.service.spec.ts` → `AuthService`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-AUT-01` | HP | `registerUser` con email en mayúsculas | `"  USER@Test.COM  "` | Normaliza a `"user@test.com"`, hashea con bcrypt, crea sesión, firma JWT **sin** `email`/`passwordHash`/`apiKey`. |
| `U-AUT-02` | HP | `loginUser` válido | Credenciales coincidentes | Emite `accessToken` (`HS256`), `refreshToken` opaco y `user` sin `passwordHash`. |
| `U-AUT-03` | HP | `refreshAccessToken` válido | Cookie válida de sesión activa | Rota token en `sessions` y retorna nuevo `accessToken` + nuevo `refreshToken`. |
| `U-AUT-04` | HP | `logoutSession` y `revokeUserSession` | Sesión propia | Revoca en `SessionRepository`. |
| `U-AUT-05` | BP | Registro con email o username duplicado | Ya existen en BD | `EmailAlreadyExistsException` (`409`) / `UsernameAlreadyExistsException` (`409`). |
| `U-AUT-06` | BP | Login con correo inexistente o password incorrecta | Usuario nulo o mismatch | `InvalidCredentialsException` (`401`). (`[REG-SEC-07]`: verificar comparación bcrypt dummy cuando no existe usuario.) |
| `U-AUT-07` | BP | Refresh con cookie vacía, inexistente o revocada | `undefined` / hash no encontrado | `InvalidOrExpiredSessionException` (`401`). |
| `U-AUT-08` | BP | Revocar sesión ajena o inexistente | `findOwnedById` retorna `null` | `SessionNotFoundException` (`404`). |
| `U-AUT-09` | CB | `[REG-SEC-03]` Rotación concurrente fallida | `rotateSessionToken` retorna `false` (`affected === 0`) | Lanza `InvalidOrExpiredSessionException` (`401`) sin emitir `accessToken`. |

#### `shared/settings.service.spec.ts` → `SettingsService`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-SET-01` | HP | `getSettings` sin credenciales previas | BD vacía para el usuario | Devuelve ambos proveedores con `hasApiKey: false`, `keyMask: null` y flag `isS3StorageEnabled`. |
| `U-SET-02` | HP | `upsertCredential` para `openrouter` y `ollama` | API key en `openrouter`, `apiKey: null` en `ollama` | Cifra clave de `openrouter` con `AesGcmService`, devuelve solo `keyMask` y `hasApiKey: true`; permite `ollama` sin clave. |
| `U-SET-03` | HP | `updateCredentialPreferences` sin reenviar clave | Credencial `openrouter` existente | Actualiza `preferredModelKey` / `isActive` sin tocar `encryptedApiKey`. |
| `U-SET-04` | BP | `upsertCredential` en `openrouter` sin API key | `apiKey: ""` o `undefined` | `ApiKeyRequiredException` (`400`). |
| `U-SET-05` | BP | Proveedor o `preferredModelKey` inválido/inactivo | `('openrouter', 'qwen-9b-local')` | `InvalidProviderException` / `InvalidModelForProviderException` (`400`). |
| `U-SET-06` | BP | `PATCH` inicial en `openrouter` cuando no existe credencial | Sin registro previo | `ApiKeyRequiredException` (`400`). |

#### `shared/persona.service.spec.ts`, `tag.service.spec.ts`, `character.service.spec.ts`, `lorebook.service.spec.ts` y `lorebook-matcher.service.spec.ts`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-PER-01` | HP | `formatPersonaSnapshot` con y sin pronombres/descripción | Casos completos y mínimos | Genera `"Nombre: Kael (él). Explorador..."` o `"Nombre: Kael."`. |
| `U-PER-02` | BP | Leer/editar/borrar persona ajena o inexistente | `findOwnedById` / `deleteOwnedPersona` sin coincidencia | `PersonaNotFoundException` (`404`). |
| `U-TAG-01` | HP | `createTag` auto-generando slug con acentos | `{ name: "Fantasía Oscura" }` | Crea slug `"fantasia-oscura"`. |
| `U-TAG-02` | BP | `createTag` duplicado o `deleteTag` inexistente | Slug ya existente / id nulo | `TagSlugAlreadyExistsException` (`409`) / `TagNotFoundException` (`404`). |
| `U-TAG-03` | CB | `[REG-LOG-12]` `createTag` con solo símbolos (`"!!!"`) | `resolvedSlug === ""` | Rechaza con error `400` en lugar de guardar slug vacío. |
| `U-CHR-01` | HP | `resolveAvatarUrl` para `external_url` vs `s3_storage`/`ai_generated` | URL externa vs ruta relativa | Devuelve URL directa o `/api/media/object?path=<encoded>`. |
| `U-CHR-02` | HP | `createCharacter` con `tagIds` duplicados | `[id1, id1]` | Deduplica antes de validar y guardar. |
| `U-CHR-03` | BP | `getReadableCharacter` sobre personaje `private` ajeno | `visibility: 'private'`, distinto `creatorId` | `CharacterPrivateException` (`403`). |
| `U-CHR-04` | BP | `update`/`archive`/`restore` sobre personaje ajeno | Distinto `creatorId` | `CharacterForbiddenException` (`403`). |
| `U-CHR-05` | BP | Crear/editar personaje con `s3_storage`/`ai_generated` cuando `S3_ENABLED=false` | Storage deshabilitado | `S3StorageDisabledException` (`403`). |
| `U-CHR-06` | BP | `tagIds` con algún UUID inexistente | `foundTags.length !== tagIds.length` | `InvalidTagIdsException` (`400`). |
| `U-CHR-07` | CB | `[REG-LOG-12]` `avatarReference` S3 con path traversal | `avatarSource: 's3_storage'`, `avatarReference: '../secret'` | Rechaza con `InvalidObjectPathException` (`403`). |
| `U-LOR-01` | HP | `LorebookService.createEntry` normalizando keywords | `["  sello ", "", "sello"]` | Guarda `["sello"]` sin duplicados ni vacíos. |
| `U-LOR-02` | BP | Editar/borrar entry de personaje ajeno o `entryId` inexistente | Permiso denegado / no existe | `CharacterForbiddenException` (`403`) / `LorebookEntryNotFoundException` (`404`). |
| `U-LOM-01` | HP | Coincidencia insensible a mayúsculas y tildes | Keyword `"corazon"`, texto `"CORAZÓN de piedra"` | Coincide y ordena por `priority DESC`. |
| `U-LOM-02` | CB | Keywords vacías, deshabilitadas (`isEnabled: false`) o metacaracteres regex (`(a+)+$`) | Corpus grande con caracteres especiales | Ignora vacías y deshabilitadas; busca por `.includes()` plano (inmune a ReDoS). |

#### `shared/storage.service.spec.ts` y `shared/media.service.spec.ts`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-STR-01` | HP | `validateObjectPath` válido | `"avatars/<uuid>/a.webp"`, `"references/<uuid>/b.png"` | Retorna path recortado. |
| `U-STR-02` | BP | `S3_ENABLED=false` | Llamar `assertEnabled`, `putObject`, `getObject` | `S3StorageDisabledException` (`403`). |
| `U-STR-03` | BP | Path traversal y prefijos prohibidos | `"../etc/passwd"`, `"avatars/../x"`, `"/avatars/x"`, `"avatars\\x"`, `"avatars/a\0b"`, `"other/x.png"`, `""` | `InvalidObjectPathException` (`403`). |
| `U-STR-04` | CB | `[REG-LOG-11]` Error de AWS SDK distinto a `404` | `AccessDenied` o timeout de red | No lo enmascara como `404`; lanza error de almacenamiento no disponible. |
| `U-MED-01` | HP | `uploadImage` válido (`png`/`jpeg`/`webp`) | Archivo dentro del límite | Guarda bajo `<folder>/<userId>/<uuid>.<ext>` y retorna URL relativa. |
| `U-MED-02` | HP | `generateImage` con `costAcknowledged: true` y API key válida | Respuesta IA simulada | Construye prompt con presentación/estilo/descripción, sube a S3 y retorna `imageGenerationMeta` + `estimatedCostUsd`. |
| `U-MED-03` | BP | `generateImage` con `costAcknowledged: false` | Storage habilitado | `CostAcknowledgementRequiredException` (`400`) antes de llamar a IA. |
| `U-MED-04` | BP | `uploadImage` sin archivo, MIME no soportado o tamaño > `MEDIA_MAX_UPLOAD_MB` | `image/svg+xml`, `6 MB` con límite `5 MB` | `UnsupportedMediaTypeException` (`415`) / `FileTooLargeException` (`413`). |
| `U-MED-05` | BP | `[REG-SEC-01]` `getObject` / `loadReferenceImageDataUrl` de otro usuario | Usuario B pide `references/<userA>/x.png` | `InvalidObjectPathException` (`403`). |
| `U-MED-06` | BP | `[REG-SEC-04]` MIME spoofeado (contenido HTML declarado como `image/png`) | Magic bytes no coinciden | `UnsupportedMediaTypeException` (`415`). |

#### `shared/chat-generation-lock.service.spec.ts`, `memory-compaction.service.spec.ts`, `turn-stream-support.service.spec.ts` y `chat-base.service.spec.ts`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-LCK-01` | HP | Acquire → release → acquire | Mismo `chatId` | Permite volver a adquirir tras liberar; chats distintos no se bloquean entre sí. |
| `U-LCK-02` | BP | Doble acquire concurrente | Mismo `chatId` | Lanza `GenerationInProgressException` (`409`, `retryable: true`). |
| `U-CHB-01` | HP | `getChatUsage` con strings numéricos de PostgreSQL | `totalEstimatedCostUsd: "0.00142000"` | Retorna contadores numéricos y costos formateados como string decimal con 8 decimales (sin concatenación). |
| `U-CHB-02` | HP | `MemoryCompactionService.compactMemory` con mensajes fuera de ventana reciente | `15` mensajes no resumidos (`KEEP_RECENT_MESSAGES_COUNT = 12`) | Compacta los 3 más antiguos con el modelo interno y retorna `MemorySummaryView`. |
| `U-CHB-03` | CB | `MemoryCompactionService.compactMemory` con `<= 12` mensajes | `12` mensajes pendientes | Retorna `null` (HTTP `204`) sin invocar `AiService`. |
| `U-CHB-04` | BP | `updateChat` con `maxOutputTokens < 1` o pareja `(provider, modelKey)` inválida | `maxOutputTokens: 0` | `InvalidMaxOutputTokensException` / `InvalidModelForProviderException` (`400`). |
| `U-CHB-05` | BP | `addChatCharacter` con personaje archivado, privado ajeno o duplicado | Estado `archived` / link existente | `CharacterArchivedException` (`400`) / `CharacterPrivateException` (`403`) / `CharacterAlreadyInChatException` (`409`). |
| `U-CHB-06` | CB | `[REG-LOG-08]` `MemoryCompactionService.compactMemory` con respuesta vacía del LLM o dos llamadas simultáneas | `content: "   "` / lock ocupado | Lanza error sin marcar mensajes como resumidos y evita duplicados concurrentes. |
| `U-TSS-01` | HP | `TurnStreamSupportService` (stream de tokens, `usage`, `done`, validación de personajes/persona) | Mock `AiService` + repositorios | Centraliza streaming SSE, persistencia `valid`/`incomplete`/`failed` y exclusión de `Character.introduction` sin acoplar `CharacterChatModule` con `RoleplayModule`. |
| `U-ACR-01` | HP / BP | `AiCredentialResolverService` (credencial activa, inactiva, faltante, proveedor sin clave) | `openrouter` vs `ollama` | Descifra en memoria solo cuando `requiresApiKey = true`; lanza `MissingApiKeyException` si falta o está inactiva. |

#### `shared/backup.service.spec.ts` → `BackupService`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-BCK-01` | HP | Exportar `character`, `chat` y `full_backup` | Bundles completos de repositorio | Incluye `schemaVersion: "1.0"`, `exportType`, `exportedAt` y `filename` normalizado; cero secretos. |
| `U-BCK-02` | HP | `importBackup` válido para los 3 tipos | Envelope v1.0 | Construye `BackupImportBundle`, llama `importBundleTransactionally` y retorna `importedCounts`. |
| `U-BCK-03` | BP | Raíz no objeto, `schemaVersion` distinta (`"2.0"`), `exportType` inválido o `data` ausente | Payloads corruptos | `InvalidBackupPayloadException` (`400`) / `UnsupportedSchemaVersionException` (`400`). |
| `U-BCK-04` | BP | `exportType: 'character'` sin `character` o `'chat'` sin `chat` o sección no-array | `{ tags: "bad" }` | `InvalidBackupPayloadException` (`400`). |
| `U-BCK-05` | CB | `[REG-LOG-06]` Ítems internos con campos faltantes o enums inválidos | `message.sequence: -1`, `chat.mode: 'hack'` | Rechaza con `InvalidBackupPayloadException` (`400`) antes de tocar BD. |

---

### 3.4 `CharacterChatModule` (`standard_chat`)

#### `character-chat/character-chat-turn.service.spec.ts` → `CharacterChatTurnService`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-CC-01` | HP | `createChat` con `includeWelcomeMessage: true/false` y `personaId` | Personaje activo + persona propia | Congela `personaSnapshot`, asigna `primary`/`companion`, crea mensaje inicial solo si `includeWelcomeMessage !== false`. |
| `U-CC-02` | HP | Turno streaming completo (`prepareNewMessageTurn` + `executePreparedTurn`) | Stream devuelve `token`, `usage`, `done(stop)` | Emite `building_context`, `awaiting_model`, `token`, `usage`, `done(valid)`; persiste usuario y asistente; libera lock. |
| `U-CC-03` | HP | `prepareRetryTurn` reutilizando último mensaje usuario | Último mensaje válido es `user` | **No** llama a `insertNextMessage` para el usuario (sin duplicación). |
| `U-CC-04` | HP | `prepareRegenerateTurn` | Último turno tiene `user` + `assistant` | Invalida solo las respuestas `assistant` posteriores sin borrar físicamente y reutiliza el mensaje `user`. |
| `U-CC-05` | HP | `prepareContinueTurn` + `executePreparedTurn` | Último mensaje `assistant` es `incomplete` | Añade directiva de continuación, usa `appendContinuedMessage` y actualiza a `valid`/`incomplete`. |
| `U-CC-06` | HP | `editLastUserTurn` | Último turno válido de usuario | Invalida el mensaje original y respuestas posteriores, inserta nuevo `user` válido y retorna `requiresResponseRetry: true`. |
| `U-CC-07` | BP | Operar sobre un chat `roleplay_game` | `chat.mode === 'roleplay_game'` | Lanza `ChatModeMismatchException` (`400`) antes de tomar el lock. |
| `U-CC-08` | BP | `retry` cuando el último mensaje es `assistant`, `continue` cuando es `valid`, `regenerate` sin respuesta previa | Estados incompatibles | `NoRetryableMessageException` / `NoIncompleteMessageException` / `NotLastUserTurnException` (`409`) y **libera el lock**. |
| `U-CC-09` | BP | Fallo de proveedor IA (`InsufficientCreditsException`) | Adapter lanza error antes del primer token | Conserva intacto el mensaje del usuario, inserta asistente con `status = 'failed'`, emite `event: error` con `retryable: true` y `failedMessageId`, y libera el lock. |
| `U-CC-10` | CB | Respuesta cortada por `length` o cancelada con texto parcial | `finishReason: 'length'` / `'aborted'` con `generatedText.length > 0` | Persiste con `status = 'incomplete'`. |
| `U-CC-11` | CB | Cancelación sin tokens recibidos | `finishReason: 'aborted'` y `generatedText === ""` | **No** inserta mensaje asistente vacío; emite `done` con `finishReason: 'aborted'`. |
| `U-CC-12` | CB | `[REG-LOG-05]` Error de red tras emitir tokens parciales | 2 tokens enviados y luego excepción | Conserva el texto parcial como `incomplete` antes de reportar el error. |
| `U-CC-13` | CB | Exclusión de `Character.introduction` y error al insertar mensaje tras adquirir lock | `insertNextMessage` falla en BD | Nunca pasa `introduction` a `PromptBuilderService`; libera el lock en `catch`/`finally`. |

---

### 3.5 `RoleplayModule` (`roleplay_game`)

#### `roleplay/dice.service.spec.ts` → `DiceService`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-DIC-01` | HP | Modos de sesgo `fair`, `favorable` y `epic` | Mock de `crypto.randomInt` | `fair`: 1 tirada; `favorable`: 2 tiradas tomando `max`; `epic`: 3 tiradas tomando `max`. Nunca usa `Math.random()`. |
| `U-DIC-02` | HP | Interpretación con `difficulty` explícita | `total >= difficulty`, `difficulty - 2`, `difficulty - 3` | `success`, `partial_success`, `failure` respectivamente. |
| `U-DIC-03` | HP | Interpretación sin `difficulty` | Ratios `>= 0.65`, `0.35..0.64`, `< 0.35` | `success`, `partial_success`, `failure`. |
| `U-DIC-04` | HP | Firma y verificación HMAC de `rollToken` | Token recién emitido para `(chatId, userId)` | `verifyRollToken` retorna `diceRoll` exacto usando `timingSafeEqual`. |
| `U-DIC-05` | BP | Token manipulado (1 char alterado), malformado o firma de longitud distinta | `"abc.def"`, payload alterado | Lanza `InvalidRollTokenException` (`400`). |
| `U-DIC-06` | BP | Token expirado | `jest.advanceTimersByTime(5 * 60 * 1_000 + 1)` | Lanza `InvalidRollTokenException` (`400`). |
| `U-DIC-07` | BP | Token de otro `chatId` o de otro `userId` | Contexto distinto al firmado | Lanza `InvalidRollTokenException` (`400`). |
| `U-DIC-08` | CB | `[REG-SEC-02]` Reutilización (replay) de `rollToken` | Llamar verificación 2 veces con el mismo token vigente | Segunda llamada lanza `InvalidRollTokenException` (`400`). |
| `U-DIC-09` | CB | `[REG-LOG-13]` Modificador positivo sin `difficulty` | `sides: 20, chosenRoll: 10, modifier: 4, difficulty: null` | El `modifier` impacta la interpretación del resultado. |

#### `roleplay/game-state.service.spec.ts` → `GameStateService`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-GS-01` | HP | `captureSnapshot` | Estado con arreglos anidados (`attributes`, `inventory`, `npcNotes`) | Copia profunda independiente (`structuredClone`) **sin** `previousTurnSnapshot` anidado. |
| `U-GS-02` | HP | `applyAiPatchWithSnapshot` con parche válido completo | `location`, `currentObjective`, `attributeDeltas`, `inventoryAdded/Removed`, `statusesAdded/Removed`, `npcNotesUpserted` | Acota atributos a `[0, maxValue]`, agrupa inventario por nombre case-insensitive, elimina ítems con `quantity <= 0`, deduplica estados y devuelve `stateChanges`. |
| `U-GS-03` | HP | Parche envuelto en markdown ```` ```json ... ``` ```` | Respuesta de modelo económico con fences | Extrae JSON y aplica cambios normalmente. |
| `U-GS-04` | BP | Parche JSON sintácticamente inválido o vacío | `"{bad"`, `""`, `"null"` | No lanza error; guarda snapshot sin alterar campos y retorna `stateChanges: []`. |
| `U-GS-05` | BP | Chat inexistente / modo `standard_chat` / `GameState` ausente | Precondiciones inválidas | `ChatNotFoundException` / `ChatModeMismatchException` / `GameStateNotFoundException`. |
| `U-GS-06` | CB | `[REG-LOG-01]` Parche con tipos inválidos o `location > 160` chars | `attributeDeltas: "bad"`, `statusesAdded: [123]`, `inventoryAdded: [{ name: 42, quantity: 1 }]`, `location: "x".repeat(200)` | No lanza `TypeError` ni desborda `varchar(160)`; ignora campos inválidos / recorta `location` sin romper el turno. |
| `U-GS-07` | CB | `[REG-LOG-02]` `updateGameStateManually` concurrente con stream | `ChatGenerationLockService` ocupado | Rechaza con `GenerationInProgressException` (`409`). |

#### `roleplay/roleplay-state-patch.service.spec.ts` y `roleplay/roleplay-turn.service.spec.ts`
| ID | Tipo | Caso | Precondición / Entrada | Resultado esperado |
| :--- | :---: | :--- | :--- | :--- |
| `U-RP-01` | HP | `createChat` con `initialGameState` y participante `game_master` | Participantes válidos y persona propia | Crea transaccionalmente chat, participantes, `GameState` y bienvenida del `game_master`. |
| `U-RP-02` | HP | `rollDice` con `attributeKey` existente | Atributo `wits = 3` en `GameState` | Pasa `modifier: 3` a `DiceService.rollDice` y usa `chat.diceBiasMode`. |
| `U-RP-03` | HP | Turno GM completo con `rollToken` y Fase 2 JSON | Stream `stop` + parche JSON válido | Emite `status(building_context)`, `awaiting_model`, `token`, `usage`, `status(updating_game_state)`, `game_state_updated`, `done(valid)`; usa `nemotron-3-5-lightning` en OpenRouter; guarda `rpgEvent`. |
| `U-RP-04` | BP | Turno sobre chat `standard_chat` o `rollToken` inválido | Precondición inválida | `ChatModeMismatchException` / `InvalidRollTokenException` (`400`) y libera lock. |
| `U-RP-05` | CB | Fase 2 falla (`completeText` lanza error) | Narración ya transmitida | Conserva la narración intacta y la persiste como `valid`/`incomplete` (no `failed`). |
| `U-RP-06` | CB | `[REG-LOG-01]` `applyAiPatchWithSnapshot` falla con error de BD | Narración ya transmitida | Conserva la narración intacta y emite `done` sin sobrescribirla con `failed`. |
| `U-RP-07` | CB | Turno abortado o narración vacía | `finishReason: 'aborted'` o texto `""` | **Omite** Fase 2 de `GameState` (`updating_game_state`). |
| `U-RP-08` | CB | `prepareRetryTurn` con y sin nuevo `rollToken` | Último mensaje `user` tenía `rpgEvent.diceRoll` | Reutiliza el `diceRoll` original sin duplicar mensaje si no se envía nuevo `rollToken`. |
| `U-RP-09` | CB | `[REG-LOG-02]` `editLastUserTurn` / `prepareRegenerateTurn` | Turno 1 exitoso + Turno 2 fallido | Restaura snapshot únicamente cuando se desplaza el turno que lo generó; ejecuta en una sola transacción. |
| `U-RP-10` | CB | `[REG-LOG-12]` `createChat` con `characterId` duplicado en `participants` | Mismo personaje dos veces | Deduplica o rechaza con `409` en vez de fallar por constraint de BD (`500`). |

---

## 4. Diseño de pruebas de integración (`backend/test/integration/`)

Las pruebas de integración levantan la aplicación NestJS completa (con prefijo `/api`, `cookie-parser`, `ValidationPipe`, `HttpExceptionFilter` y `JwtAuthGuard`) conectada a **PostgreSQL 16 real** con migraciones ejecutadas. Solo se sustituyen los límites externos (`mock-ai-server.helper.ts` para OpenRouter/Ollama y `mock-s3.helper.ts` para S3/MinIO).

### 4.1 `migrations-schema.int-spec.ts` — Migraciones e invariantes de PostgreSQL
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-MIG-01` | HP | `migration:run` → `migration:revert` → `migration:run` en BD vacía | Todas las 13 tablas (`users`, `sessions`, `ai_credentials`, `personas`, `tags`, `characters`, `character_tags`, `lorebook_entries`, `chats`, `chat_characters`, `messages`, `memory_summaries`, `game_states`), índices y FKs existen y revierten limpiamente. |
| `I-MIG-02` | BP | Violación de restricciones `CHECK` | Rechaza `messages.sequence = 0`, `prompt_tokens = -1`, `estimated_cost_usd = -0.1`, `chats.max_output_tokens = 0`, `memory_summaries.end_sequence < start_sequence` y valores de enum inválidos. |
| `I-MIG-03` | HP | Políticas `ON DELETE` | `users -> chats/sessions/ai_credentials/personas` (`CASCADE`); `characters -> chat_characters` (`RESTRICT`); `users -> characters` (`RESTRICT`); `personas -> chats.persona_id` (`SET NULL`); `chat_characters -> messages.chat_character_id` (`SET NULL`); `characters -> lorebook_entries/character_tags` (`CASCADE`). |

### 4.2 `auth.int-spec.ts` — Autenticación JWT, cookies y sesiones
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-AUT-01` | HP | `register` → `me` → `PATCH me` → `GET sessions` → `refresh` → `logout` | `201`/`200`/`204`; cookie `rp_refresh_token` tiene `HttpOnly`, `SameSite=Lax`, `Path=/api/auth`; JWT decodificado no contiene `email`, `apiKey`, `encryptedApiKey` ni `passwordHash`; `password_hash` en BD no es texto plano; tras `logout`, el `accessToken` antiguo falla inmediatamente con `401`. |
| `I-AUT-02` | BP | Acceso sin token, token manipulado, login incorrecto, email/username duplicado | `401 invalid_or_expired_session`, `401 invalid_credentials`, `409 email_already_exists` / `username_already_exists`. |
| `I-AUT-03` | BP | IDOR en `DELETE /api/auth/sessions/:sessionId` | Usuario B intenta revocar sesión de Usuario A → `404 session_not_found`; la sesión de A sigue activa. |
| `I-AUT-04` | CB | `[REG-SEC-03]` 2 peticiones `POST /api/auth/refresh` simultáneas con la misma cookie | Con `Promise.all`: exactamente **1** responde `200` y **1** responde `401 invalid_or_expired_session`. |
| `I-AUT-05` | CB | `[REG-LOG-10]` `PATCH /api/auth/me` con `avatarUrl` relativo de S3 (`/api/media/object?path=avatars%2F...`) | Aceptado cuando `S3_ENABLED=true` y pertenece al usuario. |
| `I-AUT-06` | CB | `[REG-REQ-01]` Validación DTO y `ParseUUIDPipe` | `400 validation_error` con `details[].field` real y mensajes en español. |

### 4.3 `settings.int-spec.ts` — Credenciales BYOK en BD
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-SET-01` | HP | `PUT /api/settings/credentials/openrouter` → `GET` → `PATCH` → `DELETE` | Columna `ai_credentials.encrypted_api_key` empieza por `v1:k1:` y **no** contiene el texto plano; `GET`/`PUT`/`PATCH` solo exponen `hasApiKey`/`keyMask`; `PATCH` no borra `encrypted_api_key`; `DELETE` retorna `204`. |
| `I-SET-02` | BP | `PUT openrouter` sin `apiKey`, proveedor desconocido o modelo inactivo | `400 api_key_required`, `400 invalid_provider`, `400 invalid_model_for_provider`. |
| `I-SET-03` | CB | Aislamiento entre usuarios | Usuario B no ve ni afecta credenciales BYOK de Usuario A. |

### 4.4 `ai-catalog.int-spec.ts` — Catálogo IA y salud de Ollama
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-AI-01` | HP | `GET /api/ai/catalog` y `GET /api/ai/providers/:provider/models` | Retorna diccionarios, `imageStyles` y respeta filtros `includeInactive` y `structuredJsonOnly`. |
| `I-AI-02` | HP | `GET /api/ai/providers/ollama/health` con servidor mock arriba y abajo | `200` con `isReachable: true` + modelos instalados, o `isReachable: false` cuando no responde. |
| `I-AI-03` | BP | `GET /api/ai/providers/invalid/models` o acceso sin JWT | `400 invalid_provider` / `401 invalid_or_expired_session`. |

### 4.5 `personas-tags.int-spec.ts` y `characters-lorebook.int-spec.ts`
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-PER-01` | HP | CRUD completo de `personas` + borrado con chat vinculado | Al borrar `Persona`, `chats.persona_id` pasa a `NULL` y `chats.persona_snapshot` permanece intacto. |
| `I-PER-02` | BP | IDOR en `GET/PATCH/DELETE /api/personas/:personaId` | Usuario B recibe `404 persona_not_found`. |
| `I-TAG-01` | HP | Crear/filtrar/borrar tags y asociarlos a personajes | `GET /api/tags?search=...` y filtro `GET /api/characters?tag=slug1,slug2`. |
| `I-TAG-02` | CB | `[REG-SEC-06]` Carrera concurrente `POST /api/tags` con mismo slug | 1 responde `201` y la otra `409 tag_slug_already_exists` (no `500`). |
| `I-CHR-01` | HP | Crear personaje `public` y `private`, listar con `scope=all/public/mine`, archivar y restaurar | Personajes archivados desaparecen de `status=active` y aparecen en `scope=mine&status=archived`; siguen visibles dentro de chats existentes. |
| `I-CHR-02` | BP | IDOR sobre personaje `private` y edición/archivado de personaje `public` ajeno | `403 character_private` en lectura/vinculación; `403 character_forbidden` en `PATCH`/`DELETE`/`restore` y en CRUD de lorebook ajeno. |
| `I-CHR-03` | BP | Crear personaje con `avatarSource: 's3_storage'` o `'ai_generated'` cuando `S3_ENABLED=false` | `403 s3_storage_disabled`. |
| `I-LOR-01` | HP | CRUD de `lorebook_entries` en personaje propio y lectura en público ajeno | `201`/`200`/`204`; palabras clave limpiadas y orden por `priority DESC`. |

### 4.6 `media.int-spec.ts` — Almacenamiento S3/MinIO y seguridad
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-MED-01` | BP | `S3_ENABLED=false` en los 3 endpoints (`/upload`, `/generate-image`, `/object`) | Todos retornan `403 s3_storage_disabled`. |
| `I-MED-02` | HP | Con `S3_ENABLED=true`: subir PNG real (`upload`) y leerlo (`/object`) | Guarda ruta relativa `avatars/<userId>/<uuid>.png`, retorna `Cache-Control: private, max-age=3600` y (`[REG-SEC-04]`) `X-Content-Type-Options: nosniff`. |
| `I-MED-03` | HP | `generate-image` con `costAcknowledged: true` y OpenRouter mockeado | Persiste en S3 y retorna `objectPath`, `url`, `providerModelId`, `estimatedCostUsd` e `imageGenerationMeta`. |
| `I-MED-04` | BP | `costAcknowledged: false`, MIME inválido/spoofeado, archivo > `MEDIA_MAX_UPLOAD_MB` | `400 cost_acknowledgement_required`, `415 unsupported_media_type`, `413 file_too_large` (bloqueado desde Multer). |
| `I-MED-05` | BP | Path traversal en `GET /api/media/object?path=...` | `../secret`, `avatars/../x`, `/etc/passwd`, `other/a.png` → `403 invalid_object_path`. |
| `I-MED-06` | BP | `[REG-SEC-01]` IDOR entre Usuario A y Usuario B en `/object` y `referenceImageReference` | Usuario B recibe `403` al pedir `references/<userA>/...` o avatar de personaje `private` de A; sí puede leer avatar de personaje `public` de A. |

### 4.7 `chats-messages-usage.int-spec.ts` — Persistencia transaccional, concurrencia y uso
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-CHT-01` | HP | `GET /api/chats`, `GET/PATCH/DELETE /api/chats/:chatId`, `chat_characters` | Cambio de modelo en caliente, `ON DELETE SET NULL` al desvincular personaje conservando historial, `409 character_already_in_chat` al duplicar. |
| `I-CHT-02` | BP | IDOR en todos los endpoints de `/api/chats/:chatId/*` | Usuario B recibe `404 chat_not_found` al leer/editar/borrar/listar mensajes/uso/resúmenes o vincular personajes en chat de A. |
| `I-CHT-03` | CB | Inserción concurrente de mensajes (`MessageRepository.insertNextMessage`) | `Promise.all` de 20 inserciones sobre el mismo `chatId`: 0 errores `23505`, secuencias exactamente `1..20` sin huecos ni duplicados. |
| `I-CHT-04` | CB | `[REG-LOG-04]` Paginación por cursor `afterSequence` y `beforeSequence` | Chat con 30 mensajes: `beforeSequence=25&limit=5` devuelve secuencias `[20, 21, 22, 23, 24]` con `hasMore: true`. |
| `I-CHT-05` | HP | `GET /api/chats/:chatId/usage` con costos decimales `numeric(12,8)` | Suma exacta de `0.00010000 + 0.00025000 = "0.00035000"` (sin concatenación de strings); `[REG-LOG-14]` orden `byModel` sin `NULL` primero. |
| `I-CHT-06` | HP | `POST /api/chats/:chatId/summaries/compact` y `[REG-LOG-07]` / `[REG-LOG-08]` | `204` con `<= 12` mensajes; `201` con `16` mensajes marcando los 4 antiguos como `is_summarized = true` dentro de transacción; siguiente turno no reenvía los 4 mensajes resumidos al proveedor mockeado. |

### 4.8 `character-chat-stream.int-spec.ts` — Flujo SSE `standard_chat`
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-CC-01` | HP | Crear chat + `messages/stream` con mock SSE partido en chunks + keep-alive | Recibe `status`, `token`, `usage`, `done(valid)`; guarda `provider_model_id`, tokens y `estimated_cost_usd` en BD; **el payload recibido por el mock IA no contiene `Character.introduction`**, sí incluye `personaSnapshot` y excluye personajes con `isActiveInScene = false`. |
| `I-CC-02` | BP | Concurrencia de 2 streams simultáneos en el mismo `chatId` | El segundo recibe `409 generation_in_progress`; tras finalizar el primero, el tercero procede normalmente. |
| `I-CC-03` | BP | Fallo OpenRouter (`402` / `401` / `429`) + `retry/stream` | Evento SSE `error` con `code` correcto en español y `failedMessageId`; el mensaje `user` sigue único e intacto; `/retry/stream` no duplica el turno `user` y completa la respuesta. |
| `I-CC-04` | HP | `regenerate/stream` y `PATCH last-user` + `retry/stream` | Mensajes desplazados quedan `status = 'invalidated'` (conservando `sequence` original); nuevos mensajes entran con `sequence` superior y `status = 'valid'`. |
| `I-CC-05` | HP | `continue/stream` tras `finish_reason: 'length'` | Primera respuesta queda `incomplete`; `/continue/stream` la extiende y actualiza `status` y acumulados de tokens/costo. |
| `I-CC-06` | CB | Cancelación real desde cliente (`AbortController`) mid-stream y pre-fetch | Mid-stream: guarda texto parcial como `incomplete` y libera lock. `[REG-LOG-05]` Pre-fetch: no crea respuesta `failed` y libera lock. |
| `I-CC-07` | BP | Invocar endpoints `character-chat` sobre chat `roleplay_game` | `400 chat_mode_mismatch` antes de abrir stream SSE. |

### 4.9 `roleplay-stream.int-spec.ts` — Flujo SSE `roleplay_game`, dados y `GameState`
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-RP-01` | HP | Crear partida + `dice-rolls` + `turns/stream` con `rollToken` | Persiste transaccionalmente chat + participantes + `game_states`; recibe `status`, `token`, `usage`, `status(updating_game_state)`, `game_state_updated` y `done(valid)`; verifica que el prompt enviado al mock contiene `GameState` compacto y resultado interpretado de la tirada; Fase 2 llama a `nvidia/nemotron-3.5-lightning`. |
| `I-RP-02` | BP | `rollToken` alterado, expirado, de otro chat/usuario o `[REG-SEC-02]` reutilizado | `400 invalid_roll_token` antes de abrir stream SSE. |
| `I-RP-03` | CB | `[REG-LOG-01]` Fase 2 devuelve JSON inválido, tipos incorrectos (`attributeDeltas: "x"`) o `location` de 250 chars | Narración ya transmitida se persiste como `valid`, no se pierde ni se marca `failed`, y `game_states` no se corrompe. |
| `I-RP-04` | HP | `regenerate/stream` y `PATCH turns/last-user` | Mensajes desplazados pasan a `invalidated` y `game_states` vuelve exactamente a `previous_turn_snapshot` (sin anidamiento recursivo). |
| `I-RP-05` | CB | `[REG-LOG-02]` Turno 1 exitoso + Turno 2 `failed` → editar Turno 2 | No revierte los cambios de `GameState` del Turno 1; invalidación y rollback ocurren en transacción única. |
| `I-RP-06` | BP | `turns/retry/stream` sin duplicar + `chat_mode_mismatch` sobre chat `standard_chat` | Reutiliza el último mensaje usuario (y su `diceRoll`); rechaza chats `standard_chat` con `400`. |

### 4.10 `backup.int-spec.ts` — Exportación e importación JSON
| ID | Tipo | Escenario | Aserciones clave |
| :--- | :---: | :--- | :--- |
| `I-BCK-01` | HP | Exportar `character`, `chat` (`includeInvalidated=false/true`) y `full_backup` | Cabecera `Content-Disposition: attachment`; `assertNoSensitiveFields` pasa al 100 %; excluye `ai_credentials`, `sessions` y `password_hash`; `includeInvalidated=true` incluye `invalidated`/`failed`. |
| `I-BCK-02` | HP | Reimportar `full_backup` en cuenta limpia **y** repetir la importación | Ambas importaciones responden `201`; todos los UUIDs son nuevos (`oldId !== newId`), `messages.chat_character_id` apunta al nuevo `chat_characters.id`, `game_states`, `memory_summaries`, `persona_snapshot` y `rpg_event` se preservan, y los `tags` existentes se reutilizan por `slug` sin colisión. |
| `I-BCK-03` | BP | IDOR al exportar personaje `private` o chat ajeno | `403 character_private` / `404 chat_not_found`. |
| `I-BCK-04` | BP | Rollback atómico ante error a mitad de importación | Si falla la inserción de `messages` (p. ej. `sequence` duplicado en el mismo chat), **ninguna** persona, personaje ni chat del respaldo queda insertado en BD. |
| `I-BCK-05` | BP | `[REG-LOG-06]` Payload con `schemaVersion: "2.0"`, lorebook con `characterId` huérfano o `gameState` en chat `standard_chat` | Responde `400` (`unsupported_schema_version` / `invalid_backup_payload`) sin crear registros corruptos ni lorebooks globales. |

---

## 5. Matriz de trazabilidad (Requerimientos y hallazgos → Pruebas)

| Referencia | Pruebas unitarias | Pruebas de integración |
| :--- | :--- | :--- |
| **RF-01** Cuentas y hash | `U-AUT-01..02`, `U-AUT-05..06` | `I-AUT-01..02`, `I-MIG-01` |
| **RF-02** JWT + refresh revocable | `U-GRD-01..06`, `U-AUT-03..04`, `U-AUT-07..09` | `I-AUT-01`, `I-AUT-03..04` |
| **RF-03 / RF-04 / RNF-01 / RNF-02** BYOK AES-256-GCM y sanitización | `U-CRY-01..12`, `U-SET-01..06`, `U-OR-04..05`, `U-FLT-05` | `I-SET-01..03`, `I-BCK-01` |
| **RF-05 / RF-06 / RF-07** Proveedores IA y diccionarios | `U-AI-01..07`, `U-OR-01..08`, `U-OL-01..06` | `I-AI-01..03` |
| **RF-08 / RF-09 / RF-10** Personajes, `introduction` y archivado | `U-PR-02`, `U-CHR-01..07` | `I-CHR-01..03`, `I-CC-01`, `I-MIG-03` |
| **RF-11 / RF-12** Tags y Lorebooks | `U-TAG-01..03`, `U-LOR-01..02`, `U-LOM-01..02`, `U-PR-04` | `I-TAG-01..02`, `I-LOR-01` |
| **RF-13 / RNF-04** Avatares y `S3_ENABLED` | `U-STR-01..04`, `U-MED-01..06` | `I-MED-01..06`, `I-CHR-03`, `I-AUT-05` |
| **RF-14 / RF-15** `Persona` y `personaSnapshot` | `U-PER-01..02`, `U-CC-01`, `U-PR-01` | `I-PER-01..02`, `I-CC-01`, `I-MIG-03` |
| **RF-16 / RF-17 / RF-18** Chats y `ChatCharacter` | `U-CHB-04..05`, `U-PR-02`, `U-PR-07` | `I-CHT-01..02`, `I-MIG-03` |
| **RF-19 / RF-20 / RF-21 / RNF-05** SSE, cancelación y costos | `U-SSE-01..12`, `U-SSEW-01..04`, `U-LCK-01..02`, `U-CHB-01` | `I-CC-01..02`, `I-CC-06`, `I-CHT-03..05` |
| **RF-22 / RF-23 / RF-24** Último turno, retry e `incomplete` | `U-CC-03..06`, `U-CC-08..12`, `U-RP-08..09` | `I-CC-03..05`, `I-RP-04..06` |
| **RF-25 / RF-26** Contexto y compactación | `U-PR-01..06`, `U-CHB-02..03`, `U-CHB-06` | `I-CHT-06` |
| **RF-27..RF-31** Mecánicas RPG y rollback | `U-DIC-01..09`, `U-GS-01..07`, `U-RP-01..10` | `I-RP-01..06` |
| **RF-32..RF-34 / RNF-07** Respaldo JSON | `U-BCK-01..05` | `I-BCK-01..05` |
| **RNF-08** Errores y UI en español | `U-FLT-01..07` | `I-AUT-06` |
| **Regresiones de auditoría** | `[SEC-01]` `U-MED-05`, `[SEC-02]` `U-DIC-08`, `[SEC-03]` `U-GRD-06`/`U-AUT-09`, `[SEC-04]` `U-MED-06`, `[SEC-05]` `U-ENV-08`, `[SEC-07]` `U-AUT-06`, `[LOG-01]` `U-GS-06`/`U-RP-06`, `[LOG-02]` `U-GS-07`/`U-RP-09`, `[LOG-03]` `U-FLT-06`/`U-SSEW-03`, `[LOG-05]` `U-SSE-10`/`U-OR-07`/`U-CC-12`, `[LOG-06]` `U-BCK-05`, `[LOG-08]` `U-CHB-06`, `[LOG-09]` `U-AI-07`, `[LOG-11]` `U-STR-04`/`U-OR-08`/`U-OL-06`, `[LOG-12]` `U-TAG-03`/`U-CHR-07`/`U-RP-10`, `[LOG-13]` `U-DIC-09`, `[LOG-14]` `U-SSE-12`, `[REQ-01]` `U-FLT-04`/`U-FLT-07` | `[SEC-01]` `I-MED-06`, `[SEC-02]` `I-RP-02`, `[SEC-03]` `I-AUT-04`, `[SEC-04]` `I-MED-02`/`I-MED-04`, `[SEC-06]` `I-TAG-02`, `[LOG-01]` `I-RP-03`, `[LOG-02]` `I-RP-05`, `[LOG-04]` `I-CHT-04`, `[LOG-05]` `I-CC-06`, `[LOG-06]` `I-BCK-05`, `[LOG-07]` `I-CHT-06`, `[LOG-10]` `I-AUT-05`, `[LOG-14]` `I-CHT-05`, `[REQ-01]` `I-AUT-06` |

---

## 6. Diseño de helpers y fakes clave (`backend/test/helpers/`)

1. **`mock-ai-server.helper.ts`:** servidor `node:http` efímero en puerto `0` (`127.0.0.1`) que permite encolar respuestas programadas por test:
   - Streaming SSE con tokens arbitrarios, partición de chunks a mitad de línea/UTF-8, líneas `: ping`, `usage` separado y `finish_reason` (`stop`/`length`).
   - Respuestas JSON (`completeText` para Fase 2 y compactación) y respuestas de error HTTP (`401`, `402`, `403`, `429`, `500`, HTML con `200`).
   - Registro de todos los `request.body` recibidos para poder afirmar en integración que `Character.introduction` y mensajes `isSummarized = true` **no** fueron enviados.
   - Simulación de conexión colgada/lenta para probar abortos con `AbortController` y keep-alives.
2. **`sse-client.helper.ts`:** cliente basado en `fetch()` + `ReadableStream` + `AbortController` (igual al comportamiento del frontend) que recolecta eventos `{ event, data }` en orden, permite abortar tras `N` tokens recibidos y soporta validar cabeceras SSE (`Content-Type`, `Cache-Control`, `X-Accel-Buffering`).
3. **`mock-s3.helper.ts`:** almacén en `Map<key, { body: Buffer; contentType: string }>` para probar `StorageService`/`MediaService` de forma determinista sin requerir MinIO encendido, permitiendo simular fallos de red (`AccessDenied`, `NoSuchKey`, timeout).
4. **`test-app.factory.ts`:** instancia la app NestJS real sobrescribiendo únicamente `S3Client` y apuntando `OLLAMA_BASE_URL` (y/o el adaptador de OpenRouter en pruebas de integración HTTP) al `mock-ai-server.helper.ts`.

---

## 7. Plan de implementación incremental

1. **Fase 1 — Infraestructura base:** configurar `jest.config.ts`, `jest.integration.config.ts`, `.env.test`, scripts en `backend/package.json` y helpers en `backend/test/helpers/`.
2. **Fase 2 — Unitarios críticos de seguridad y núcleo IA:** `env.validation`, `AesGcmService`, `JwtAuthGuard`, `HttpExceptionFilter`, `openai-sse-stream.helper`, `OpenRouterAdapter`, `OllamaAdapter`, `PromptBuilderService`, `LorebookMatcherService`, `DiceService`, `StorageService`, `MediaService`.
3. **Fase 3 — Unitarios de servicios de negocio:** `AuthService`, `SettingsService`, `CharacterService`, `PersonaService`, `TagService`, `LorebookService`, `ChatBaseService`, `GameStateService`, `BackupService`, `CharacterChatTurnService`, `RoleplayTurnService`.
4. **Fase 4 — Integración contra PostgreSQL 16 real:** `migrations-schema`, `auth`, `settings`, `media`, `chats-messages-usage` (concurrencia + cursores), `character-chat-stream`, `roleplay-stream` y `backup`.

### Checklist de validación final de la suite
- `npm run typecheck` y `npm run test` pasan en limpio sin acceso a red externa.
- `npm run test:int` levanta sobre una BD PostgreSQL 16 vacía aplicando migraciones reales (`DB_SYNC=false`) y termina con código `0`.
- Ningún test introduce dependencias de Redis, API keys reales ni llamadas externas a OpenRouter/S3.
- Todos los casos `[REG-*]` quedan ejecutándose y pasan tras aplicar las correcciones de la auditoría.
