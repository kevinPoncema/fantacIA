# Catálogo Curado de Modelos (OpenRouter)

**Proyecto:** Plataforma web de chat y juego de rol con personajes de fantasía (BYOK)  
**Archivo:** `docs/catalogo-modelos.md`  
**Última revisión:** Diciembre de 2026  
**Nota de variabilidad:** Las tarifas en OpenRouter varían según la ruta/proveedor que atienda la petición (por ejemplo, modo `Floor` vs. `Balanced`) y las promociones activas. Los precios mostrados son tasas base orientativas por **1 millón de tokens (USD)**. Las variantes `:free` rotan periódicamente y deben verificarse antes de fijarlas como valor por defecto.

---

## 1. Tabla comparativa (ordenada por potencia: mayor → menor)

| # | `modelKey` | Modelo (`providerModelId`) | Arquitectura / Contexto | Precio pago aprox. (In / Out / Cache Read) | Variante `:free` (dic. 2026) | Rol recomendado en la app |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | `minimax-m3-1-flash` | **MiniMax M3.1 Flash**<br>`minimax/minimax-m3.1-flash` | MoE (428B total / 23B activos)<br>**1.0M** tokens · Multimodal | Desde ~$0.09 / $0.45 / $0.0075<br>*(rutas estándar ~$0.15 / $0.60 / $0.015)* | No disponible | **GM principal (`roleplay_game`)** y escenas complejas que exijan seguimiento multipaso |
| **2** | `mimo-v2-6-flash` | **Xiaomi MiMo-V2.6-Flash**<br>`xiaomi/mimo-v2.6-flash` | MoE (309B total / 15B activos)<br>**1.0M** tokens | Desde ~$0.126 / $0.252 / $0.0027<br>*(rutas estándar ~$0.14 / $0.28 / $0.0028)* | No disponible | **Caballo de batalla** para campañas largas (la lectura de caché más baja del grupo) |
| **3** | `gemma-4-31b` | **Google Gemma 4 31B**<br>`google/gemma-4-31b-it` | 31B (denso)<br>**262K** tokens | Desde ~$0.069 / $0.116 / $0.034<br>*(otras rutas ~$0.10–$0.20 / $0.32–$0.40)* | **Sí:**<br>`google/gemma-4-31b-it:free` | **Diálogo y narrativa equilibrada** en `standard_chat` o GM intermedio |
| **4** | `gemma-4-26b-a4b` | **Google Gemma 4 26B A4B**<br>`google/gemma-4-26b-a4b-it` | MoE (25.2B total / 3.8B activos)<br>**262K** tokens · Multimodal | Desde ~$0.033 / $0.121 / $0.009<br>*(varía según proveedor)* | **Sí:**<br>`google/gemma-4-26b-a4b-it:free` | **Alternativa ligera y rápida** para `standard_chat` con calidad cercana al 31B |
| **5** | `nemotron-3-5-lightning` | **NVIDIA Nemotron 3.5 Lightning**<br>`nvidia/nemotron-3.5-lightning` | MoE (30B total / 3B activos)<br>**262K** pago / **1.0M** `:free` | Desde ~$0.02 / $0.096 / $0.01<br>*(varía según ruta/fecha)* | **Sí:**<br>`nvidia/nemotron-3.5-lightning:free` | **Tareas internas** (parche JSON de `GameState` y compactación `MemorySummary`) |
| **6** | `l3-lunaris-8b` | **Llama 3 8B Lunaris**<br>`sao10k/l3-lunaris-8b` | 8B (merge RP sobre Llama 3)<br>**8K** tokens | ~$0.04 / $0.05 / sin caché listada | No disponible | **Roleplay clásico corto** (`standard_chat`); no apto para campañas largas por su límite de 8K |
| **7** | `deepseek-flash-latest` | **DeepSeek Flash Latest**<br>`~deepseek/deepseek-flash-latest` | MoE (alias dinámico)<br>**1.0M** tokens | ~$0.02 / $0.10 | No disponible | **Tareas internas (`GameState` / `MemorySummary`)** y chat económico de alto contexto |
| **8** | `deepseek-v4-flash-latest` | **DeepSeek V4 Flash Latest**<br>`~deepseek/deepseek-v4-flash-latest` | MoE (alias dinámico)<br>**1.0M** tokens | ~$0.06 / $0.18 | No disponible | **Alternativa rápida de DeepSeek** para chat o GM económico |
| **9** | `deepseek-pro-latest` | **DeepSeek Pro Latest**<br>`~deepseek/deepseek-pro-latest` | MoE (alias dinámico)<br>**1.0M** tokens | ~$1.32 / $3.96 | No disponible | **Tramas complejas y deducción profunda** (GM avanzado) |
| **10** | `deepseek-v3-2` | **DeepSeek V3.2**<br>`deepseek/deepseek-v3.2` | 671B MoE<br>**163K** tokens | ~$0.26 / $0.38 / ~$0.07 | Retirado en OpenRouter | **Narrativa rica y diálogo expresivo** en chat o rol |
| **11** | `glm-5-3-free` | **Z.ai GLM 5.3 (Gratis)**<br>`z-ai/glm-5.3:free` | **1.0M** tokens | $0 / $0 | **Sí** | **Alternativa gratuita** de contexto largo (sujeta a cuota) |
| **12** | `nemotron-3-5-super-vl-free` | **NVIDIA Nemotron 3.5 Super VL (Gratis)**<br>`nvidia/nemotron-3.5-super-vl:free` | **1.0M** tokens | $0 / $0 | **Sí** | **Alternativa gratuita** multimodal de contexto largo |
| **13** | `openrouter-free` | **OpenRouter Free (Auto)**<br>`openrouter/free` | **200K** tokens | $0 / $0 | **Sí** | **Router automático gratuito** de respaldo |
| *(inactivo)* | `deepseek-r1` / `deepseek-r1-free` / `deepseek-chat-v3-free` | Slugs históricos retirados en OpenRouter | — | — | Retirados | Mantenidos con `isActive: false` para compatibilidad histórica |

---

## 2. Ordenamiento por precio (más barato → más caro)

*Las variantes `:free` tienen costo $0/M en tokens, sujetas a cuotas y disponibilidad rotativa.*

1. **`nemotron-3-5-lightning`** — desde ~$0.02 / $0.096 por 1M *(tiene `:free`)* → mejor costo para tareas internas.
2. **`l3-lunaris-8b`** — ~$0.04 / $0.05 por 1M → el más barato en tokens de salida, pero limitado a 8K de contexto.
3. **`gemma-4-26b-a4b`** — desde ~$0.033 / $0.121 por 1M *(tiene `:free`)* → mejor relación costo/contexto para chat ligero.
4. **`gemma-4-31b`** — desde ~$0.069 / $0.116 por 1M en ruta mínima *(~$0.10–$0.20 / $0.32–$0.40 en rutas típicas; tiene `:free`)*.
5. **`mimo-v2-6-flash`** — desde ~$0.126 / $0.252 por 1M *(caché ~$0.0027/M)* → suele resultar **más económico por turno largo** que MiniMax gracias al precio de salida y lectura de caché.
6. **`minimax-m3-1-flash`** — desde ~$0.09 / $0.45 por 1M *(caché ~$0.0075–$0.015/M)* → entrada mínima más baja que MiMo, pero salida casi el doble de cara en las rutas económicas.

---

## 3. Reglas operativas para las variantes `:free`

Como la disponibilidad de modelos gratuitos en OpenRouter cambia cada pocas semanas, el backend **descubre dinámicamente** los modelos `:free` aptos para chat desde la API pública `GET https://openrouter.ai/api/v1/models` (sin requerir API key), mediante `GET /api/ai/providers/openrouter/models/free` y fusionándolos automáticamente en `GET /api/ai/catalog`. Las entradas `:free` de `openrouter-models.catalog.ts` actúan como **respaldo local** y preservan compatibilidad de `modelKey` para chats existentes:

- **Variantes `:free` vigentes para esta selección:**
  - `nvidia/nemotron-3.5-lightning:free` *(ideal para probar tareas internas a $0)*
  - `google/gemma-4-26b-a4b-it:free` *(pruebas de streaming en `standard_chat`)*
  - `google/gemma-4-31b-it:free` *(pruebas de mayor calidad narrativa)*
- **Router automático de respaldo (opcional):** `openrouter/free` selecciona dinámicamente un modelo gratuito disponible compatible con los requisitos de la petición (hasta ~200K de contexto según el modelo asignado). Útil únicamente para pruebas rápidas, ya que el estilo narrativo varía entre turnos.
- **Límites y restricciones de uso gratuito:**
  - Con menos de $10 comprados históricamente en OpenRouter, el límite diario de modelos `:free` es de **50 solicitudes/día**; al alcanzar $10 acumulados sube a **1,000 solicitudes/día**.
  - Un saldo negativo puede bloquear también las llamadas `:free` (error `402`).
  - Algunos proveedores gratuitos pueden registrar o usar los prompts para entrenamiento según la configuración de privacidad de la cuenta; no conviene enviar datos privados a rutas `:free`.

---

## 4. Asignación sugerida por flujo en la plataforma

- **Streaming `standard_chat`:** `gemma-4-26b-a4b` (default económico), `gemma-4-31b` (más expresivo) o `l3-lunaris-8b` (roleplay corto clásico).
- **Streaming `roleplay_game` (GM):** `mimo-v2-6-flash` (sesiones largas cuidando presupuesto con caché) o `minimax-m3-1-flash` (máxima potencia de la lista).
- **Fase 2 de GM (parche JSON `GameState`) y `MemorySummary`:** `nemotron-3-5-lightning` (usando su variante `:free` mientras haya cuota disponible o la ruta de pago mínima para producción).
- **Ahorro extra en `OpenRouterAdapter`:** aprovechar el enrutamiento más barato (`:floor` o `provider.sort: "price"` / `provider.max_price`) cuando el presupuesto sea ajustado.