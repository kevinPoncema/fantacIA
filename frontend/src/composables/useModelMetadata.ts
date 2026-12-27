import type { AiModelEntry, AiProvider } from '@/types/api.types';

export type ModelSortMode = 'intelligence' | 'cost';

export interface ModelGuidanceMetadata {
  intelligenceRank: number;
  intelligenceLabel: string;
  intelligenceTier: 'peak' | 'high' | 'medium' | 'light';
  costRank: number;
  inputCostPerM: number;
  outputCostPerM: number;
  cacheReadCostPerM: number | null;
  isFree: boolean;
  isLocal: boolean;
  recommendedRole: string;
}

export interface EnrichedAiModel extends AiModelEntry {
  guidance: ModelGuidanceMetadata;
  formattedPriceLabel: string;
  formattedContextLabel: string;
}

const DEFAULT_REMOTE_GUIDANCE: ModelGuidanceMetadata = {
  intelligenceRank: 50,
  intelligenceLabel: 'Estándar',
  intelligenceTier: 'medium',
  costRank: 50,
  inputCostPerM: 0,
  outputCostPerM: 0,
  cacheReadCostPerM: null,
  isFree: false,
  isLocal: false,
  recommendedRole: 'Uso general',
};

const DEFAULT_LOCAL_GUIDANCE: ModelGuidanceMetadata = {
  intelligenceRank: 4,
  intelligenceLabel: 'Local',
  intelligenceTier: 'medium',
  costRank: 0,
  inputCostPerM: 0,
  outputCostPerM: 0,
  cacheReadCostPerM: null,
  isFree: true,
  isLocal: true,
  recommendedRole: 'Inferencia local privada sin costo',
};

// Orientative pricing per 1M tokens (USD) aligned with docs/catalogo-modelos.md
const MODEL_GUIDANCE_MAP: Readonly<Record<string, ModelGuidanceMetadata>> = {
  'minimax-m3-1-flash': {
    intelligenceRank: 1,
    intelligenceLabel: 'Máxima',
    intelligenceTier: 'peak',
    costRank: 6,
    inputCostPerM: 0.09,
    outputCostPerM: 0.45,
    cacheReadCostPerM: 0.0075,
    isFree: false,
    isLocal: false,
    recommendedRole: 'GM principal y escenas complejas multipaso',
  },
  'mimo-v2-6-flash': {
    intelligenceRank: 2,
    intelligenceLabel: 'Muy alta',
    intelligenceTier: 'peak',
    costRank: 5,
    inputCostPerM: 0.126,
    outputCostPerM: 0.252,
    cacheReadCostPerM: 0.0027,
    isFree: false,
    isLocal: false,
    recommendedRole: 'Campañas largas (caché más económico)',
  },
  'gemma-4-31b': {
    intelligenceRank: 3,
    intelligenceLabel: 'Alta',
    intelligenceTier: 'high',
    costRank: 4,
    inputCostPerM: 0.069,
    outputCostPerM: 0.116,
    cacheReadCostPerM: 0.034,
    isFree: false,
    isLocal: false,
    recommendedRole: 'Diálogo y narrativa equilibrada',
  },
  'gemma-4-31b-free': {
    intelligenceRank: 3,
    intelligenceLabel: 'Alta',
    intelligenceTier: 'high',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: false,
    recommendedRole: 'Pruebas de mayor calidad narrativa',
  },
  'gemma-4-26b-a4b': {
    intelligenceRank: 4,
    intelligenceLabel: 'Media-alta',
    intelligenceTier: 'high',
    costRank: 3,
    inputCostPerM: 0.033,
    outputCostPerM: 0.121,
    cacheReadCostPerM: 0.009,
    isFree: false,
    isLocal: false,
    recommendedRole: 'Chat convencional ligero y rápido',
  },
  'gemma-4-26b-a4b-free': {
    intelligenceRank: 4,
    intelligenceLabel: 'Media-alta',
    intelligenceTier: 'high',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: false,
    recommendedRole: 'Pruebas rápidas de streaming',
  },
  'nemotron-3-5-lightning': {
    intelligenceRank: 5,
    intelligenceLabel: 'Eficiente',
    intelligenceTier: 'medium',
    costRank: 1,
    inputCostPerM: 0.02,
    outputCostPerM: 0.096,
    cacheReadCostPerM: 0.01,
    isFree: false,
    isLocal: false,
    recommendedRole: 'Tareas internas (JSON y resúmenes)',
  },
  'nemotron-3-5-lightning-free': {
    intelligenceRank: 5,
    intelligenceLabel: 'Eficiente',
    intelligenceTier: 'medium',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: false,
    recommendedRole: 'Tareas internas y pruebas sin costo',
  },
  'l3-lunaris-8b': {
    intelligenceRank: 6,
    intelligenceLabel: 'Ligera',
    intelligenceTier: 'light',
    costRank: 2,
    inputCostPerM: 0.04,
    outputCostPerM: 0.05,
    cacheReadCostPerM: null,
    isFree: false,
    isLocal: false,
    recommendedRole: 'Roleplay clásico corto (contexto 8K)',
  },
  'deepseek-flash-latest': {
    intelligenceRank: 2,
    intelligenceLabel: 'Muy alta',
    intelligenceTier: 'peak',
    costRank: 1,
    inputCostPerM: 0.02,
    outputCostPerM: 0.1,
    cacheReadCostPerM: null,
    isFree: false,
    isLocal: false,
    recommendedRole: 'DeepSeek Flash más reciente (económico y rápido · 1M ctx)',
  },
  'deepseek-v4-flash-latest': {
    intelligenceRank: 2,
    intelligenceLabel: 'Muy alta',
    intelligenceTier: 'peak',
    costRank: 3,
    inputCostPerM: 0.06,
    outputCostPerM: 0.18,
    cacheReadCostPerM: null,
    isFree: false,
    isLocal: false,
    recommendedRole: 'DeepSeek V4 Flash más reciente (1M ctx)',
  },
  'deepseek-pro-latest': {
    intelligenceRank: 1,
    intelligenceLabel: 'Máxima',
    intelligenceTier: 'peak',
    costRank: 8,
    inputCostPerM: 1.32,
    outputCostPerM: 3.96,
    cacheReadCostPerM: null,
    isFree: false,
    isLocal: false,
    recommendedRole: 'Tramas complejas y deducción avanzada (GM pro)',
  },
  'glm-5-3-free': {
    intelligenceRank: 2,
    intelligenceLabel: 'Muy alta',
    intelligenceTier: 'peak',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: false,
    recommendedRole: 'Narrativa y diálogo sin costo (1M ctx)',
  },
  'nemotron-3-5-super-vl-free': {
    intelligenceRank: 3,
    intelligenceLabel: 'Alta',
    intelligenceTier: 'high',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: false,
    recommendedRole: 'Alternativa gratuita de gran contexto (1M ctx)',
  },
  'openrouter-free': {
    intelligenceRank: 5,
    intelligenceLabel: 'Auto',
    intelligenceTier: 'medium',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: false,
    recommendedRole: 'Router automático gratuito de respaldo',
  },
  'deepseek-r1': {
    intelligenceRank: 1,
    intelligenceLabel: 'Razonamiento',
    intelligenceTier: 'peak',
    costRank: 8,
    inputCostPerM: 0.55,
    outputCostPerM: 2.19,
    cacheReadCostPerM: 0.14,
    isFree: false,
    isLocal: false,
    recommendedRole: 'Tramas complejas y deducción profunda (GM avanzado)',
  },
  'deepseek-r1-free': {
    intelligenceRank: 1,
    intelligenceLabel: 'Razonamiento',
    intelligenceTier: 'peak',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: false,
    recommendedRole: 'Razonamiento profundo sin costo (sujeto a cuota)',
  },
  'deepseek-v3-2': {
    intelligenceRank: 2,
    intelligenceLabel: 'Muy alta',
    intelligenceTier: 'peak',
    costRank: 7,
    inputCostPerM: 0.25,
    outputCostPerM: 0.38,
    cacheReadCostPerM: 0.07,
    isFree: false,
    isLocal: false,
    recommendedRole: 'Narrativa rica y diálogo expresivo',
  },
  'deepseek-chat-v3-free': {
    intelligenceRank: 2,
    intelligenceLabel: 'Muy alta',
    intelligenceTier: 'peak',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: false,
    recommendedRole: 'Narrativa y chat expresivo sin costo',
  },
  'qwen-9b-local': {
    intelligenceRank: 4,
    intelligenceLabel: 'Local 9B',
    intelligenceTier: 'medium',
    costRank: 0,
    inputCostPerM: 0,
    outputCostPerM: 0,
    cacheReadCostPerM: null,
    isFree: true,
    isLocal: true,
    recommendedRole: 'Inferencia privada local sin API key',
  },
};

export function isChatModelEntry(model: AiModelEntry): boolean {
  const lowerKey = model.modelKey.toLowerCase();
  const lowerId = model.providerModelId.toLowerCase();
  return !lowerKey.includes('image') && !lowerId.includes('flux');
}

export function formatContextWindowLabel(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  return `${Math.round(tokens / 1_000)}K`;
}

function formatPriceRate(rate: number): string {
  return rate < 0.01 ? `$${rate.toFixed(4)}` : `$${rate.toFixed(rate < 0.1 ? 3 : 2)}`;
}

function resolveGuidance(provider: AiProvider, model: AiModelEntry): ModelGuidanceMetadata {
  const known = MODEL_GUIDANCE_MAP[model.modelKey];
  if (known) return known;

  const isFreeVariant =
    model.modelKey.endsWith('-free') || model.providerModelId.endsWith(':free');
  if (provider === 'ollama') return DEFAULT_LOCAL_GUIDANCE;
  if (isFreeVariant) {
    const hasLargeContext = model.contextWindowTokens >= 900_000;
    const intelligenceLabel = hasLargeContext
      ? 'Alta'
      : model.supportsStructuredJson
        ? 'Buena'
        : 'Media';
    const intelligenceTier = hasLargeContext ? 'high' : 'medium';
    const intelligenceRank = hasLargeContext
      ? 3
      : model.supportsStructuredJson
        ? 4
        : 5;
    const contextSuffix = ` (${formatContextWindowLabel(model.contextWindowTokens)} ctx)`;
    return {
      ...DEFAULT_REMOTE_GUIDANCE,
      intelligenceRank,
      intelligenceLabel,
      intelligenceTier,
      isFree: true,
      costRank: 0,
      recommendedRole: `Modelo gratuito dinámico de OpenRouter${contextSuffix}`,
    };
  }
  return DEFAULT_REMOTE_GUIDANCE;
}

export function enrichModelsForProvider(
  provider: AiProvider,
  models: AiModelEntry[],
): EnrichedAiModel[] {
  return models.filter(isChatModelEntry).map((model) => {
    const guidance = resolveGuidance(provider, model);
    const formattedPriceLabel = guidance.isLocal
      ? 'Local · $0'
      : guidance.isFree
        ? 'Gratis · $0/1M'
        : `~${formatPriceRate(guidance.inputCostPerM)} / ${formatPriceRate(guidance.outputCostPerM)} /1M`;

    return {
      ...model,
      guidance,
      formattedPriceLabel,
      formattedContextLabel: formatContextWindowLabel(model.contextWindowTokens),
    };
  });
}

export function sortEnrichedModels(
  models: EnrichedAiModel[],
  sortMode: ModelSortMode,
): EnrichedAiModel[] {
  return [...models].sort((first, second) => {
    if (sortMode === 'cost') {
      const costDiff = first.guidance.costRank - second.guidance.costRank;
      if (costDiff !== 0) return costDiff;
      return first.guidance.intelligenceRank - second.guidance.intelligenceRank;
    }
    const intelligenceDiff = first.guidance.intelligenceRank - second.guidance.intelligenceRank;
    if (intelligenceDiff !== 0) return intelligenceDiff;
    return first.guidance.costRank - second.guidance.costRank;
  });
}
