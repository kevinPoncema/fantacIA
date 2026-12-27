import { Injectable, Logger } from '@nestjs/common';
import { AiAdapterFactory } from '../adapters/ai-adapter.factory';
import {
  OllamaAdapter,
  type OllamaInstalledModelsView,
  type OllamaPullProgressChunk,
} from '../adapters/ollama.adapter';
import { OpenRouterAdapter } from '../adapters/openrouter.adapter';
import {
  OPENROUTER_FREE_ROUTER_ID,
  buildDynamicOpenRouterFreeEntry,
  isSafeDynamicOpenRouterFreeModelId,
  isStaticFreeOpenRouterEntry,
} from '../adapters/openrouter-free-models.helper';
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

export type DynamicOpenRouterFreeModelsSource = 'live' | 'fallback_catalog';

export interface DynamicOpenRouterFreeModelsView {
  provider: 'openrouter';
  source: DynamicOpenRouterFreeModelsSource;
  fetchedAt: string;
  expiresAt: string;
  models: CatalogModelView[];
}

export interface ListModelsOptions {
  includeInactive?: boolean;
  structuredJsonOnly?: boolean;
  modality?: AiModelModality;
}

const OLLAMA_CATALOG_HEALTH_CACHE_TTL_MS = 15_000;
const OPENROUTER_FREE_MODELS_CACHE_TTL_MS = 60 * 60 * 1000;
const OPENROUTER_FREE_MODELS_ERROR_BACKOFF_MS = 60_000;

interface CachedOpenRouterFreeModels {
  source: DynamicOpenRouterFreeModelsSource;
  models: AiModelCatalogEntry[];
  fetchedAt: string;
  expiresAtMs: number;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  private cachedCatalogOllamaHealth: {
    status: AiHealthStatus;
    expiresAtMs: number;
  } | null = null;

  private cachedFreeOpenRouterModels: CachedOpenRouterFreeModels | null = null;
  private inFlightFreeOpenRouterFetch: Promise<DynamicOpenRouterFreeModelsView> | null =
    null;

  constructor(
    private readonly adapterFactory: AiAdapterFactory,
    private readonly ollamaAdapter: OllamaAdapter,
    private readonly openRouterAdapter: OpenRouterAdapter,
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
    const [dynamicFreeModels, ollamaHealth] = await Promise.all([
      this.getDynamicFreeOpenRouterModels(),
      this.getCachedCatalogOllamaHealth(),
    ]);

    const providers: CatalogProviderView[] = [
      {
        provider: openrouterDefinition.provider,
        displayName: openrouterDefinition.displayName,
        requiresApiKey: openrouterDefinition.requiresApiKey,
        models: this.mergeOpenRouterCatalogModels(
          openrouterDefinition,
          dynamicFreeModels.models,
        ),
      },
    ];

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

  async getDynamicFreeOpenRouterModels(
    forceRefresh = false,
  ): Promise<DynamicOpenRouterFreeModelsView> {
    const nowMs = Date.now();
    if (
      !forceRefresh &&
      this.cachedFreeOpenRouterModels &&
      nowMs < this.cachedFreeOpenRouterModels.expiresAtMs
    ) {
      return this.mapCachedFreeModelsView(this.cachedFreeOpenRouterModels);
    }

    if (!this.inFlightFreeOpenRouterFetch) {
      this.inFlightFreeOpenRouterFetch = this.refreshFreeOpenRouterModelsCache()
        .finally(() => {
          this.inFlightFreeOpenRouterFetch = null;
        });
    }

    return this.inFlightFreeOpenRouterFetch;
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

  private async refreshFreeOpenRouterModelsCache(): Promise<DynamicOpenRouterFreeModelsView> {
    const nowMs = Date.now();
    const fetchedAt = new Date(nowMs).toISOString();

    try {
      const liveModels = await this.openRouterAdapter.fetchFreeChatModels();
      if (liveModels.length === 0) {
        return this.cacheFallbackFreeOpenRouterModels(nowMs, fetchedAt);
      }

      const freshCache: CachedOpenRouterFreeModels = {
        source: 'live',
        models: liveModels,
        fetchedAt,
        expiresAtMs: nowMs + OPENROUTER_FREE_MODELS_CACHE_TTL_MS,
      };
      this.cachedFreeOpenRouterModels = freshCache;
      return this.mapCachedFreeModelsView(freshCache);
    } catch (caughtError: unknown) {
      const errorLabel =
        caughtError instanceof Error ? caughtError.name : 'unknown_error';
      this.logger.warn(
        `No se pudo actualizar el catálogo gratuito de OpenRouter (${errorLabel}); usando respaldo local.`,
      );
      return this.cacheFallbackFreeOpenRouterModels(nowMs, fetchedAt);
    }
  }

  private cacheFallbackFreeOpenRouterModels(
    nowMs: number,
    fetchedAt: string,
  ): DynamicOpenRouterFreeModelsView {
    const previousLiveModels =
      this.cachedFreeOpenRouterModels?.source === 'live'
        ? this.cachedFreeOpenRouterModels.models
        : null;
    const fallbackModels =
      previousLiveModels ?? this.buildStaticFallbackFreeOpenRouterEntries();

    const fallbackCache: CachedOpenRouterFreeModels = {
      source: previousLiveModels ? 'live' : 'fallback_catalog',
      models: fallbackModels,
      fetchedAt: previousLiveModels
        ? this.cachedFreeOpenRouterModels!.fetchedAt
        : fetchedAt,
      expiresAtMs: nowMs + OPENROUTER_FREE_MODELS_ERROR_BACKOFF_MS,
    };
    this.cachedFreeOpenRouterModels = fallbackCache;
    return this.mapCachedFreeModelsView(fallbackCache);
  }

  private buildStaticFallbackFreeOpenRouterEntries(): AiModelCatalogEntry[] {
    const openrouterDefinition = MODEL_CATALOG_REGISTRY.openrouter;
    const activeFreeEntries = Object.values(openrouterDefinition.models).filter(
      (entry) => entry.isActive && isStaticFreeOpenRouterEntry(entry),
    );
    const nonRouter = activeFreeEntries.filter(
      (entry) => entry.providerModelId !== OPENROUTER_FREE_ROUTER_ID,
    );
    const autoRouter = activeFreeEntries.find(
      (entry) => entry.providerModelId === OPENROUTER_FREE_ROUTER_ID,
    );
    return autoRouter ? [...nonRouter, autoRouter] : nonRouter;
  }

  private mapCachedFreeModelsView(
    cache: CachedOpenRouterFreeModels,
  ): DynamicOpenRouterFreeModelsView {
    return {
      provider: 'openrouter',
      source: cache.source,
      fetchedAt: cache.fetchedAt,
      expiresAt: new Date(cache.expiresAtMs).toISOString(),
      models: cache.models.map((entry) => this.mapCatalogModelView(entry)),
    };
  }

  private mergeOpenRouterCatalogModels(
    openrouterDefinition: AiProviderDefinition,
    freeModels: readonly CatalogModelView[],
  ): CatalogModelView[] {
    const paidChatModels = Object.values(openrouterDefinition.models)
      .filter(
        (entry) =>
          entry.modality === 'chat' &&
          entry.isActive &&
          !isStaticFreeOpenRouterEntry(entry),
      )
      .map((entry) => this.mapCatalogModelView(entry));

    const seenKeys = new Set<string>();
    const mergedModels: CatalogModelView[] = [];
    for (const model of [...paidChatModels, ...freeModels]) {
      if (seenKeys.has(model.modelKey)) continue;
      seenKeys.add(model.modelKey);
      mergedModels.push(model);
    }
    return mergedModels;
  }

  private mapCatalogModelView(entry: AiModelCatalogEntry): CatalogModelView {
    return {
      modelKey: entry.modelKey,
      displayName: entry.displayName,
      providerModelId: entry.providerModelId,
      supportsStructuredJson: entry.supportsStructuredJson,
      contextWindowTokens: entry.contextWindowTokens,
      isActive: entry.isActive,
    };
  }

  private findCachedFreeOpenRouterEntry(
    rawModelKey: string,
  ): AiModelCatalogEntry | null {
    const cachedModels = this.cachedFreeOpenRouterModels?.models;
    if (!cachedModels) return null;
    return (
      cachedModels.find(
        (entry) =>
          entry.modelKey === rawModelKey || entry.providerModelId === rawModelKey,
      ) ?? null
    );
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

    if (providerDefinition.provider === 'openrouter' && expectedModality === 'chat') {
      const cachedFreeEntry = this.findCachedFreeOpenRouterEntry(rawModelKey);
      if (cachedFreeEntry) return cachedFreeEntry;
      if (isSafeDynamicOpenRouterFreeModelId(rawModelKey)) {
        return buildDynamicOpenRouterFreeEntry(rawModelKey.trim());
      }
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
