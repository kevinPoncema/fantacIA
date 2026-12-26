export type AiProvider = 'openrouter' | 'ollama';

export interface AiModelCatalogEntry {
  modelKey: string;
  displayName: string;
  providerModelId: string;
  requiresApiKey: boolean;
  supportsStructuredJson: boolean;
  contextWindowTokens: number;
  isActive: boolean;
}

export interface AiProviderDefinition {
  provider: AiProvider;
  displayName: string;
  requiresApiKey: boolean;
  models: Record<string, AiModelCatalogEntry>;
}

export interface ImageStyleCatalogEntry {
  styleKey: 'classic_bw_manga' | 'flat_color_line_art' | 'vibrant_cartoon';
  displayName: string;
}
