# AGENTS.md — Reglas de Arquitectura y Codificación

Este archivo define las reglas obligatorias para cualquier agente o colaborador que genere, edite o revise código en este repositorio.

---

## 1. Lectura obligatoria antes de escribir código

Antes de proponer cambios, crear archivos o implementar una funcionalidad, **lee en este orden** la documentación dentro de `docs/`:

1. `docs/requerimientos.md` — Alcance funcional, modos de uso, reglas de negocio y requerimientos no funcionales.
2. `docs/arquitectura.md` — Estructura modular, fronteras de dependencia, patrones obligatorios, seguridad BYOK, proveedores IA y despliegue.
3. `docs/modelo-de-datos.md` — Diagrama ER, entidades, tablas, columnas, `JSONB`, índices e invariantes de persistencia.
4. `docs/diseño-api.md` — Endpoints REST, autenticación JWT, payloads JSON, eventos SSE y códigos de error.
5. `docs/catalogo-modelos.md` — Selección curada de modelos de OpenRouter, variantes `:free` y asignación por rol.
6. `docs/excepciones-dominio.md` — Catálogo vivo de excepciones de dominio personalizadas (obligatorio mantenerlo actualizado al agregar o modificar excepciones).

Reglas de cumplimiento documental:
- Si existe un conflicto entre la instrucción actual y `docs/`, **detente y señálalo** antes de escribir código.
- No inventes tablas, columnas, variables de entorno, endpoints ni proveedores que no estén definidos en `docs/`.
- Si una decisión no está cubierta en `docs/`, propón la opción más simple alineada con la arquitectura antes de introducir nuevas abstracciones.

---

## 2. Límites de arquitectura del proyecto

Respeta las fronteras entre módulos y las decisiones técnicas vigentes:

- **Stack:** NestJS + TypeORM + PostgreSQL en backend; Vue 3 + Vite + Pinia + TypeScript en frontend; Docker Compose + Nginx. **No introducir Redis** ni dependencias pesadas no aprobadas.
- **Dependencias entre módulos (unidireccionales):**
  - `AiModule` es **stateless**: no conoce TypeORM, base de datos ni módulos de dominio.
  - `CharacterChatModule` y `RoleplayModule` **no se importan entre sí**; ambos consumen `SharedModule` y `AiModule`.
  - `SharedModule` encapsula entidades y repositorios transversales (`users`, `sessions`, `ai_credentials`, `personas`, `tags`, `characters`, `character_tags`, `lorebook_entries`, `chats`, `chat_characters`, `messages`, `memory_summaries`), almacenamiento S3-compatible y respaldo JSON. `game_states` pertenece exclusivamente a `RoleplayModule`.
- **Seguridad BYOK, autenticación y configuración:**
  - Autenticación con **Access JWT** de vida corta en `Authorization: Bearer <accessToken>` + **Refresh Token** rotativo en cookie `HttpOnly` (`rp_refresh_token`), cuyo hash se guarda en `sessions.token_hash` para revocación inmediata.
  - El JWT **nunca** incluye `apiKey`, `encryptedApiKey`, `email` ni `passwordHash`.
  - Las contraseñas de usuario se almacenan con hash unidireccional robusto (Argon2id o bcrypt), nunca cifrado reversible.
  - Las API keys se cifran en reposo con **AES-256-GCM** usando `node:crypto` (IV aleatorio de 12 bytes por cifrado, `authTagLength: 16`, formato versionado con ID de clave, p. ej. `v1:k1:<iv>:<tag>:<ciphertext>` en base64). `APP_MASTER_KEY` es independiente de los secretos de JWT y de firma de dados.
  - Nunca exponer API keys ni cabeceras `Authorization` al frontend, en logs, en errores ni en exportaciones JSON.
  - El almacenamiento de objetos compatible con S3 (MinIO, R2, S3) se gobierna por `S3_ENABLED`. Si está en `false`, se deshabilitan y rechazan tanto la subida de archivos como la generación de imágenes con IA.
- **Proveedores IA y modelos:**
  - El patrón **Adapter** vive únicamente dentro de `AiModule` (`openrouter`, `ollama` y futuros proveedores).
  - Los modelos se definen mediante **diccionarios tipados por proveedor** (`modelKey`, `displayName`, `providerModelId`, `requiresApiKey`, `supportsStructuredJson`, `contextWindowTokens`, `isActive`), no enums rígidos.
  - En `chats` se guarda la referencia simplificada (`activeProvider`, `activeModelKey`); en cada `messages` persistido se registra el `providerModelId` exacto usado para trazabilidad de costos.
  - Para tareas internas (parche JSON de `GameState` y `MemorySummary`), priorizar `nemotron-3-5-lightning` conforme a `docs/catalogo-modelos.md`.
- **Reglas de dominio críticas:**
  - `Character.introduction` solo se muestra en tarjetas y búsqueda; **nunca** se incluye en el prompt enviado a la IA.
  - La identidad del usuario en la ficción (`Persona`) se inyecta como texto en contexto (`personaSnapshot`), **no** mediante *tool calling*.
  - Edición y regeneración se limitan al **último turno** marcando los mensajes desplazados como `status = "invalidated"` (sin borrado físico destructivo). En `roleplay_game`, se restaura `GameState` desde `previousTurnSnapshot`.
  - Las tiradas de dado se calculan en el servidor con azar real (`crypto.randomInt`), modo configurable (`fair`, `favorable`, `epic`), resultado interpretado (`success`, `partial_success`, `failure`) y `rollToken` firmado con HMAC-SHA256.
  - El borrado de personajes es **lógico** (`status = "archived"`), nunca físico en cascada sobre chats existentes.
  - Ante fallos del proveedor o falta de saldo, el mensaje del usuario se conserva intacto y se permite reintentar sin duplicarlo. Las respuestas cortadas por tokens o canceladas con texto parcial se guardan como `incomplete`.
  - La exportación/importación JSON incluye `schemaVersion` y `exportedAt`, regenera todos los UUIDs al importar (`oldId -> newId`) y excluye siempre `ai_credentials`, `sessions` y `password_hash`.

---

## 3. Convención de idiomas y nombres semánticos

El código debe leerse con claridad sin necesidad de comentarios para adivinar qué hace una variable o función.

- **Idioma obligatorio por capa:**
  - **Inglés:** entidades, tablas (`snake_case`), columnas (`snake_case`), clases, métodos, variables, rutas REST, query params, claves JSON, eventos SSE y valores enumerados internos (`camelCase` en código/JSON).
  - **Español:** todos los textos visibles en la UI (etiquetas, placeholders, botones, popups, estados SSE mostrados al usuario y mensajes amigables de validación/error).
- **Variables y propiedades:**
  - Nombres descriptivos del dominio: `activeGameState`, `previousTurnSnapshot`, `decryptedApiKey`, `providerModelId`.
  - **Evita nombres genéricos o abreviaturas ambiguas:** prohibido `data`, `info`, `item`, `temp`, `res`, `val`, `obj`, `mgr`, `util`, `aux`. Solo se admiten índices cortos (`i`) en bucles triviales o nombres estándar de framework (`dto`, `id`).
  - **Booleanos** con prefijo explícito: `is`, `has`, `can`, `should` (ej.: `isS3StorageEnabled`, `hasValidApiKey`, `canRegenerateLastTurn`).
  - **Colecciones** en plural (ej.: `validMessages`, `activeLorebookEntries`).
  - **Unidades o formato** cuando haya ambigüedad (ej.: `maxOutputTokens`, `estimatedCostUsd`, `timeoutMs`, `encryptedApiKeyPayload`).
- **Métodos y funciones:**
  - Empiezan con un **verbo preciso** que refleje su efecto real: `find...` (puede devolver vacío/`null`), `get...` (falla si no existe), `create...`, `update...`, `archive...`, `invalidate...`, `restore...`, `build...`, `decrypt...`, `stream...`, `validate...`, `resolve...`, `parse...`.
  - Evita verbos vagos como `handle`, `process`, `doWork` o `manage` si existe un nombre más específico del dominio.
- **Clases y archivos:** reflejan exactamente su capa y responsabilidad (`RoleplayTurnService`, `GameStateRepository`, `OpenRouterAdapter`, `CharacterChatController`).

---

## 4. Principios SOLID (aplicación concreta)

- **S — Responsabilidad única (SRP):** cada clase, método y componente tiene una única razón para cambiar. Un servicio de rol no cifra API keys; un adaptador IA no consulta la base de datos; un controlador no arma prompts.
- **O — Abierto/Cerrado (OCP):** añadir un nuevo proveedor IA o modelo debe lograrse agregando un nuevo adapter/entrada en el diccionario y registrándolo en la fábrica, sin modificar `CharacterChatModule` ni `RoleplayModule`.
- **L — Sustitución de Liskov (LSP):** todos los adapters que implementen `AiProviderAdapter` respetan el mismo contrato de streaming, metadatos de uso, motivo de finalización y errores sanitizados, sin exigir casos especiales en el consumidor.
- **I — Segregación de interfaces (ISP):** prefiere interfaces pequeñas y métodos opcionales cuando aplique (p. ej. `generateImage?` o `checkHealth?`) para no obligar a proveedores locales o servicios de solo lectura a implementar capacidades ajenas.
- **D — Inversión de dependencias (DIP):** los servicios dependen de contratos claros (interfaces de adapter y repositorios propios del proyecto), no de `fetch` crudo hacia terceros ni de `Repository<Entity>` de TypeORM dispersos por la lógica de negocio.

---

## 5. Patrón estricto Controlador → Servicio → Repositorio (cuando aplique)

### Backend (NestJS)

| Capa | Responsabilidad permitida | Prohibido en esta capa |
| :--- | :--- | :--- |
| **Controller** | Declarar rutas HTTP/SSE, aplicar guards/pipes, validar DTOs, gestionar transporte HTTP/SSE (cabeceras, `AbortSignal`, escritura de eventos), invocar **un método de servicio** y mapear respuesta/estado HTTP. | Lógica de negocio, condicionales de dominio, transacciones, llamadas a repositorios, llamadas a adapters o cifrado directo. |
| **Service** | Aplicar reglas de negocio, validar invariantes, coordinar servicios colaboradores y repositorios, gestionar transacciones y flujos de orquestación. | Usar `@InjectRepository(...)`, escribir consultas SQL/QueryBuilder directamente o manipular `req`/`res` HTTP. |
| **Repository** | Encapsular **todo** el acceso a TypeORM (`Repository`, `EntityManager`, `DataSource`, QueryBuilder, filtros `valid`/`active`, secuencia transaccional y snapshots). Exponer métodos con nombres de dominio. | Reglas de negocio complejas, llamadas a `AiModule`, cifrado de API keys o envío de respuestas HTTP. |

### Cuándo NO aplica el repositorio
No crear repositorios artificiales o vacíos donde no exista persistencia:
- **`AiModule`:** sigue **Controller (solo catálogo/health) → Service → Factory / Adapter**.
- **Servicios de infraestructura o cálculo puro:** `AesGcmService`, `StorageService`, `DiceService`, `PromptBuilderService` y `LorebookMatcherService`.
- **Frontend (Vue 3):** sigue separación equivalente **`View / Component → Store (Pinia) o Composable → API Client`**. No ejecutar `fetch` ni lógica de parseo SSE directamente dentro de archivos `.vue`.

---

## 6. Patrón Orquestador (flujos públicos y auxiliares privados)

En cualquier servicio donde una operación involucre **dos o más pasos lógicos** (ejecutar turno de chat o rol, editar/regenerar último turno, guardar/rotar API key, importar respaldo JSON), aplica el patrón **Orquestador**:

1. **Un método público orquestador por caso de uso:**
   - Actúa como un "índice legible" del flujo de principio a fin.
   - Mantiene un **nivel uniforme de abstracción**: encadena pasos claros en orden lógico sin mezclar alto nivel con bucles, parseos o manipulaciones de strings.
   - Gestiona en este nivel el flujo transversal (límites transaccionales, bloqueos de generación, emisión de estados SSE `status`, rollback y manejo de errores).
2. **Métodos auxiliares estrictamente `private`:**
   - Cada paso concreto del flujo vive en un método `private` con nombre semántico y una única responsabilidad.
   - No convertir un auxiliar en `public` solo para reutilizarlo o probarlo: **si otra clase necesita esa lógica, extráela** a un servicio o helper dedicado.
   - Si una clase acumula demasiados auxiliares de un tema ajeno, divide esa responsabilidad en un colaborador específico.
3. **Estructura de referencia (ejemplo conceptual):**
   - Público: `executeTurn(...)`
     - `private validateRoleplayTurnAndLock(...)`
     - `private persistUserMessage(...)`
     - `private capturePreviousStateSnapshot(...)`
     - `private loadRoleplayContext(...)`
     - `private buildGameMasterMessages(...)`
     - `private streamGameMasterNarration(...)`
     - `private extractAndApplyStateUpdates(...)`
     - `private persistRoleplayOutcome(...)`

---

## 7. Higiene de código y verificación para el agente

- **Cambios acotados:** modifica únicamente los archivos necesarios para la tarea solicitada. No refactorices módulos ajenos ni cambies firmas públicas existentes sin indicarlo.
- **Tipado estricto:** evita `any`; usa tipos explícitos, DTOs validados (`class-validator`) y retornos claros en métodos públicos.
- **Comentarios:** no comentes lo evidente que ya expresan los nombres semánticos; comenta únicamente el *porqué* (invariantes, decisiones de seguridad, compensaciones técnicas).
- **Manejo de errores y excepciones de dominio:** no silencies excepciones (`catch` vacíos). **Prohibido** lanzar `new Error(...)` genérico o excepciones HTTP de NestJS dentro de servicios, helpers o adaptadores: crea y usa **excepciones de dominio personalizadas** que extiendan `DomainException` (`backend/src/common/exceptions/domain.exception.ts`). **Organízalas en un archivo por entidad o función lógica** dentro del `exceptions/` del módulo correspondiente (o `common/exceptions/` si es transversal), con nombre semántico `<entidad-o-funcion>.exceptions.ts` sin incluir `domain` en el nombre (ej.: `crypto.exceptions.ts`, `session.exceptions.ts`, `character.exceptions.ts`, `dice-roll.exceptions.ts`). Regístralas y mantén actualizado `docs/excepciones-dominio.md`, y deja que `HttpExceptionFilter` las mapee al contrato JSON de `docs/diseño-api.md`. Sanitiza siempre errores de terceros.
- **Validaciones, parseos y mapeos planos:** cuando una función acumule varias validaciones, pasos de parseo o mapeo, **no** uses `if/else` ni bucles anidados; divídela en **métodos auxiliares `private`** (o funciones puras privadas en helpers) pequeños, con una sola responsabilidad y retornos tempranos (*early throws* / *early returns*). Prefiere **mapas declarativos** (`Map`/`Record`) frente a cadenas largas de `if` (ej.: mapeo de errores HTTP en adaptadores) y *object spreads* condicionales frente a mutaciones dispersas. Si dos archivos comparten un mismo formateo o validación pura (ej.: `formatCostUsd`), extráelo a un helper común.
- **Verificación antes de finalizar:** comprueba que el cambio cumpla:
  1. Alineación con los seis archivos de `docs/` y fronteras entre módulos.
  2. Idioma inglés en código/JSON/rutas y español en textos visibles de UI/errores.
  3. Nombres semánticos consistentes y sin abreviaturas crípticas.
  4. Separación estricta `Controller -> Service -> Repository` (donde aplique) y ausencia de TypeORM fuera de `repositories/`.
  5. Flujos compuestos implementados con orquestador público y auxiliares `private`.
  6. Validaciones, parseos y mapeos divididos en auxiliares pequeños y planos (sin `if/else` ni bucles anidados).
  7. Excepciones de dominio personalizadas que extiendan `DomainException` y estén documentadas en `docs/excepciones-dominio.md`.
  8. Ausencia de fugas de API keys, cabeceras `Authorization`, tokens de sesión o `passwordHash` en respuestas, JWT, logs y exportaciones.
  9. Compilación de tipos y pruebas relevantes en verde (o indicar con claridad si no pudieron ejecutarse).