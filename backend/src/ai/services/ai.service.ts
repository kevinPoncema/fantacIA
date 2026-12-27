import { Injectable } from '@nestjs/common';
import { AiAdapterFactory } from '../adapters/ai-adapter.factory';
import {
  OllamaAdapter,
  type OllamaInstalledModelsView,
  type OllamaPullProgressChunk,
} from '../adapters/ollama.adapter';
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
  AiModelModality,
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
  modality?: AiModelModality;
}

const OLLAMA_CATALOG_HEALTH_CACHE_TTL_MS = 15_000;

@Injectable()
export class AiService {
  private cachedCatalogOllamaHealth: {
    status: AiHealthStatus;
    expiresAtMs: number;
  } | null = null;

  constructor(
    private readonly adapterFactory: AiAdapterFactory,
    private readonly ollamaAdapter: OllamaAdapter,
  ) {}

  getSupportedProviders(): AiProvider[] {
    return Object.keys(MODEL_CATALOG_REGISTRY) as AiProvider[];
  }

  getProviderDefinition(rawProvider: string): AiProviderDefinition {
    return this.resolveProviderDefinition(rawProvider);
  }

  getCatalog(): AiCatalogResponseView {
    const providers = this.getSupportedProviders().map((provider) => {
      const definition = MODEL_CATALOG_REGISTRY[provider];
      return {
        provider: definition.provider,
        displayName: definition.displayName,
        requiresApiKey: definition.requiresApiKey,
        models: this.filterAndMapModels(definition, {
          includeInactive: false,
          structuredJsonOnly: false,
          modality: 'chat',
        }),
      };
    });

    return {
      providers,
      imageStyles: [...IMAGE_STYLES_CATALOG],
    };
  }

  async getCatalogWithDynamicOllama(): Promise<AiCatalogResponseView> {
    const openrouterDefinition = MODEL_CATALOG_REGISTRY.openrouter;
    const providers: CatalogProviderView[] = [
      {
        provider: openrouterDefinition.provider,
        displayName: openrouterDefinition.displayName,
        requiresApiKey: openrouterDefinition.requiresApiKey,
        models: this.filterAndMapModels(openrouterDefinition, {
          includeInactive: false,
          structuredJsonOnly: false,
          modality: 'chat',
        }),
      },
    ];

    const ollamaHealth = await this.getCachedCatalogOllamaHealth();
    if (ollamaHealth.isReachable && ollamaHealth.installedModelIds.length > 0) {
      const ollamaDefinition = MODEL_CATALOG_REGISTRY.ollama;
      providers.push({
        provider: ollamaDefinition.provider,
        displayName: ollamaDefinition.displayName,
        requiresApiKey: ollamaDefinition.requiresApiKey,
        models: this.mapInstalledOllamaModels(
          ollamaDefinition,
          ollamaHealth.installedModelIds,
        ),
      });
    }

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
      models: this.filterAndMapModels(providerDefinition, {
        ...options,
        modality: options.modality ?? 'chat',
      }),
    };
  }

  resolveActiveModel(
    rawProvider: string,
    rawModelKey: string,
  ): AiModelCatalogEntry {
    return this.resolveActiveModelByModality(rawProvider, rawModelKey, 'chat');
  }

  resolveActiveImageModel(
    rawProvider: string,
    rawModelKey: string,
  ): AiModelCatalogEntry {
    return this.resolveActiveModelByModality(rawProvider, rawModelKey, 'image');
  }

  resolveInternalTaskModel(
    provider: AiProvider,
    fallbackModelKey: string,
  ): AiModelCatalogEntry {
    const providerDefinition = this.resolveProviderDefinition(provider);
    const preferredKey = providerDefinition.internalTaskModelKey;

    if (preferredKey) {
      const preferredEntry = providerDefinition.models[preferredKey];
      if (
        preferredEntry &&
        preferredEntry.isActive &&
        preferredEntry.modality === 'chat'
      ) {
        return preferredEntry;
      }
    }

    return this.resolveActiveModel(provider, fallbackModelKey);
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

  listInstalledOllamaModels(): Promise<OllamaInstalledModelsView> {
    return this.ollamaAdapter.listInstalledModelsDetails();
  }

  async *pullOllamaModelStream(
    modelName: string,
    abortSignal?: AbortSignal,
  ): AsyncGenerator<OllamaPullProgressChunk> {
    try {
      yield* this.ollamaAdapter.pullModelStream(modelName, abortSignal);
    } finally {
      this.cachedCatalogOllamaHealth = null;
    }
  }

  unloadOllamaModel(modelName: string): Promise<void> {
    return this.ollamaAdapter.unloadModel(modelName);
  }

  async deleteOllamaModel(modelName: string): Promise<void> {
    await this.ollamaAdapter.deleteModel(modelName);
    this.cachedCatalogOllamaHealth = null;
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

  private async getCachedCatalogOllamaHealth(): Promise<AiHealthStatus> {
    const nowMs = Date.now();
    if (
      this.cachedCatalogOllamaHealth &&
      nowMs < this.cachedCatalogOllamaHealth.expiresAtMs
    ) {
      return this.cachedCatalogOllamaHealth.status;
    }

    const freshStatus = await this.checkOllamaHealth();
    this.cachedCatalogOllamaHealth = {
      status: freshStatus,
      expiresAtMs: nowMs + OLLAMA_CATALOG_HEALTH_CACHE_TTL_MS,
    };
    return freshStatus;
  }

  private resolveActiveModelByModality(
    rawProvider: string,
    rawModelKey: string,
    expectedModality: AiModelModality,
  ): AiModelCatalogEntry {
    const providerDefinition = this.resolveProviderDefinition(rawProvider);
    const modelEntry = providerDefinition.models[rawModelKey];

    if (
      modelEntry &&
      modelEntry.isActive &&
      modelEntry.modality === expectedModality
    ) {
      return modelEntry;
    }

    if (
      providerDefinition.provider === 'ollama' &&
      expectedModality === 'chat' &&
      this.isSafeDynamicOllamaModelId(rawModelKey)
    ) {
      return this.buildDynamicOllamaCatalogEntry(rawModelKey);
    }

    throw new InvalidModelForProviderException();
  }

  private mapInstalledOllamaModels(
    ollamaDefinition: AiProviderDefinition,
    installedModelIds: string[],
  ): CatalogModelView[] {
    const knownByProviderId = new Map(
      Object.values(ollamaDefinition.models).map((entry) => [
        entry.providerModelId,
        entry,
      ]),
    );

    return installedModelIds.map((installedId) => {
      const known = knownByProviderId.get(installedId);
      if (known) {
        return {
          modelKey: known.modelKey,
          displayName: known.displayName,
          providerModelId: known.providerModelId,
          supportsStructuredJson: known.supportsStructuredJson,
          contextWindowTokens: known.contextWindowTokens,
          isActive: true,
        };
      }
      return {
        modelKey: installedId,
        displayName: installedId,
        providerModelId: installedId,
        supportsStructuredJson: true,
        contextWindowTokens: 32_000,
        isActive: true,
      };
    });
  }

  private isSafeDynamicOllamaModelId(rawModelKey: string): boolean {
    const trimmed = rawModelKey.trim();
    return (
      trimmed.length > 0 &&
      trimmed.length <= 120 &&
      /^[a-zA-Z0-9._:/-]+$/.test(trimmed)
    );
  }

  private buildDynamicOllamaCatalogEntry(modelId: string): AiModelCatalogEntry {
    return {
      modelKey: modelId,
      displayName: modelId,
      providerModelId: modelId,
      modality: 'chat',
      requiresApiKey: false,
      supportsStructuredJson: true,
      contextWindowTokens: 32_000,
      isActive: true,
    };
  }

  private resolveProviderDefinition(rawProvider: string): AiProviderDefinition {
    const supportedProviders = this.getSupportedProviders();
    if (!supportedProviders.includes(rawProvider as AiProvider)) {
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
    const modality = options.modality;

    return Object.values(providerDefinition.models)
      .filter((modelEntry) => !modality || modelEntry.modality === modality)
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
