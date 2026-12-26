export type AiProvider = 'openrouter' | 'ollama';

export type AiModelModality = 'chat' | 'image';

export interface AiModelCatalogEntry {
  modelKey: string;
  displayName: string;
  providerModelId: string;
  modality: AiModelModality;
  requiresApiKey: boolean;
  supportsStructuredJson: boolean;
  contextWindowTokens: number;
  isActive: boolean;
}

export interface AiProviderDefinition {
  provider: AiProvider;
  displayName: string;
  requiresApiKey: boolean;
  internalTaskModelKey?: string;
  models: Record<string, AiModelCatalogEntry>;
}

export interface ImageStyleCatalogEntry {
  styleKey: 'classic_bw_manga' | 'flat_color_line_art' | 'vibrant_cartoon';
  displayName: string;
}
