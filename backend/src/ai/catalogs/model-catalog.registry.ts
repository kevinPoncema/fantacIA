import type { AiProvider, AiProviderDefinition } from './ai-provider.types';
import { OLLAMA_MODELS_CATALOG } from './ollama-models.catalog';
import { OPENROUTER_MODELS_CATALOG } from './openrouter-models.catalog';

export const MODEL_CATALOG_REGISTRY: Readonly<Record<AiProvider, AiProviderDefinition>> = {
  openrouter: {
    provider: 'openrouter',
    displayName: 'OpenRouter',
    requiresApiKey: true,
    internalTaskModelKey: 'nemotron-3-5-lightning',
    models: OPENROUTER_MODELS_CATALOG,
  },
  ollama: {
    provider: 'ollama',
    displayName: 'Ollama (Local)',
    requiresApiKey: false,
    models: OLLAMA_MODELS_CATALOG,
  },
};
