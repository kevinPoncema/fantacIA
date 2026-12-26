import type { AiModelCatalogEntry } from './ai-provider.types';

export const OLLAMA_MODELS_CATALOG: Readonly<Record<string, AiModelCatalogEntry>> = {
  'qwen-9b-local': {
    modelKey: 'qwen-9b-local',
    displayName: 'Qwen 3.5 9B Local',
    providerModelId: 'qwen3.5:9b',
    modality: 'chat',
    requiresApiKey: false,
    supportsStructuredJson: true,
    contextWindowTokens: 256_000,
    isActive: true,
  },
};
