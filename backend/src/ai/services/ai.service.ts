import { Injectable } from '@nestjs/common';
import { AiAdapterFactory } from '../adapters/ai-adapter.factory';
import type {
  AiCompletionRequest,
  AiCompletionResult,
  AiGeneratedImageResult,
  AiHealthStatus,
  AiImageGenerationRequest,
  AiStreamChunk,
} from '../adapters/ai-provider.interface';
import type {
  AiModelCatalogEntry,
  AiProvider,
  AiProviderDefinition,
  ImageStyleCatalogEntry,
} from '../catalogs/ai-provider.types';
import { IMAGE_STYLES_CATALOG } from '../catalogs/image-styles.catalog';
import { MODEL_CATALOG_REGISTRY } from '../catalogs/model-catalog.registry';
import {
  InvalidModelForProviderException,
  InvalidProviderException,
  ProviderApiKeyMissingException,
  ProviderErrorException,
} from '../exceptions/ai-provider.exceptions';

const SUPPORTED_PROVIDERS: readonly AiProvider[] = ['openrouter', 'ollama'];

export interface CatalogModelView {
  modelKey: string;
  displayName: string;
  providerModelId: string;
  supportsStructuredJson: boolean;
  contextWindowTokens: number;
  isActive: boolean;
}

export interface CatalogProviderView {
  provider: AiProvider;
  displayName: string;
  requiresApiKey: boolean;
  models: CatalogModelView[];
}

export interface AiCatalogResponseView {
  providers: CatalogProviderView[];
  imageStyles: ImageStyleCatalogEntry[];
}

export interface ProviderModelsResponseView {
  provider: AiProvider;
  models: CatalogModelView[];
}

export interface ListModelsOptions {
  includeInactive?: boolean;
  structuredJsonOnly?: boolean;
}

@Injectable()
export class AiService {
  constructor(private readonly adapterFactory: AiAdapterFactory) {}

  getCatalog(): AiCatalogResponseView {
    const providers = SUPPORTED_PROVIDERS.map((provider) => {
      const definition = MODEL_CATALOG_REGISTRY[provider];
      return {
        provider: definition.provider,
        displayName: definition.displayName,
        requiresApiKey: definition.requiresApiKey,
        models: this.filterAndMapModels(definition, {
          includeInactive: false,
          structuredJsonOnly: false,
        }),
      };
    });

    return {
      providers,
      imageStyles: [...IMAGE_STYLES_CATALOG],
    };
  }

  getModelsForProvider(
    rawProvider: string,
    options: ListModelsOptions = {},
  ): ProviderModelsResponseView {
    const providerDefinition = this.resolveProviderDefinition(rawProvider);
    return {
      provider: providerDefinition.provider,
      models: this.filterAndMapModels(providerDefinition, options),
    };
  }

  resolveActiveModel(
    rawProvider: string,
    rawModelKey: string,
  ): AiModelCatalogEntry {
    const providerDefinition = this.resolveProviderDefinition(rawProvider);
    const modelEntry = providerDefinition.models[rawModelKey];

    if (!modelEntry || !modelEntry.isActive) {
      throw new InvalidModelForProviderException();
    }

    return modelEntry;
  }

  async checkOllamaHealth(): Promise<AiHealthStatus> {
    const ollamaAdapter = this.adapterFactory.getAdapter('ollama');
    if (!ollamaAdapter.checkHealth) {
      return {
        provider: 'ollama',
        isReachable: false,
        installedModelIds: [],
        checkedAt: new Date().toISOString(),
      };
    }

    return ollamaAdapter.checkHealth();
  }

  async *streamChat(request: AiCompletionRequest): AsyncGenerator<AiStreamChunk> {
    const providerDefinition = this.resolveProviderDefinition(request.provider);
    this.assertApiKeyIfRequired(providerDefinition, request.decryptedApiKey);

    const adapter = this.adapterFactory.getAdapter(providerDefinition.provider);
    yield* adapter.streamChat(request);
  }

  async completeText(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const providerDefinition = this.resolveProviderDefinition(request.provider);
    this.assertApiKeyIfRequired(providerDefinition, request.decryptedApiKey);

    const adapter = this.adapterFactory.getAdapter(providerDefinition.provider);
    return adapter.completeText(request);
  }

  async generateImage(
    rawProvider: string,
    request: AiImageGenerationRequest,
  ): Promise<AiGeneratedImageResult> {
    const providerDefinition = this.resolveProviderDefinition(rawProvider);
    this.assertApiKeyIfRequired(providerDefinition, request.decryptedApiKey);

    const adapter = this.adapterFactory.getAdapter(providerDefinition.provider);
    if (!adapter.generateImage) {
      throw new ProviderErrorException(
        `Provider ${providerDefinition.provider} does not support image generation`,
      );
    }

    return adapter.generateImage(request);
  }

  private resolveProviderDefinition(rawProvider: string): AiProviderDefinition {
    if (!SUPPORTED_PROVIDERS.includes(rawProvider as AiProvider)) {
      throw new InvalidProviderException();
    }
    return MODEL_CATALOG_REGISTRY[rawProvider as AiProvider];
  }

  private assertApiKeyIfRequired(
    providerDefinition: AiProviderDefinition,
    decryptedApiKey: string | undefined,
  ): void {
    if (
      providerDefinition.requiresApiKey &&
      (!decryptedApiKey || decryptedApiKey.trim().length === 0)
    ) {
      throw new ProviderApiKeyMissingException();
    }
  }

  private filterAndMapModels(
    providerDefinition: AiProviderDefinition,
    options: ListModelsOptions,
  ): CatalogModelView[] {
    const includeInactive = options.includeInactive ?? false;
    const structuredJsonOnly = options.structuredJsonOnly ?? false;

    return Object.values(providerDefinition.models)
      .filter((modelEntry) => includeInactive || modelEntry.isActive)
      .filter(
        (modelEntry) => !structuredJsonOnly || modelEntry.supportsStructuredJson,
      )
      .map((modelEntry) => ({
        modelKey: modelEntry.modelKey,
        displayName: modelEntry.displayName,
        providerModelId: modelEntry.providerModelId,
        supportsStructuredJson: modelEntry.supportsStructuredJson,
        contextWindowTokens: modelEntry.contextWindowTokens,
        isActive: modelEntry.isActive,
      }));
  }
}
