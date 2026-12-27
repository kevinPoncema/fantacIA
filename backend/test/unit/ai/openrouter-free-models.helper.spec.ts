import type { AiAdapterFactory } from '../../../src/ai/adapters/ai-adapter.factory';
import type { OllamaAdapter } from '../../../src/ai/adapters/ollama.adapter';
import type { OpenRouterAdapter } from '../../../src/ai/adapters/openrouter.adapter';
import {
  buildFreeOpenRouterCatalogEntries,
  isSafeDynamicOpenRouterFreeModelId,
  type OpenRouterRawModelEntry,
} from '../../../src/ai/adapters/openrouter-free-models.helper';
import { OPENROUTER_MODELS_CATALOG } from '../../../src/ai/catalogs/openrouter-models.catalog';
import {
  InvalidModelForProviderException,
  ProviderErrorException,
} from '../../../src/ai/exceptions/ai-provider.exceptions';
import { AiService } from '../../../src/ai/services/ai.service';

const SAMPLE_LIVE_MODELS: OpenRouterRawModelEntry[] = [
  {
    id: 'google/lyria-4',
    name: 'Google: Lyria 4',
    context_length: 1_048_576,
    architecture: { output_modalities: ['text', 'audio'] },
    supported_parameters: ['max_tokens', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_797_376_078,
  },
  {
    id: 'scaledown/toolcall:free',
    name: 'ScaleDown: Toolcall (free)',
    context_length: 1_000_000,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['tool_choice', 'tools'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_796_133_865,
  },
  {
    id: 'liquid/lfm-3-1.7b:free',
    name: 'LiquidAI: LFM3-1.7B (free)',
    context_length: 262_144,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_794_009_477,
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    name: 'NVIDIA: Nemotron 3 Nano Omni (free)',
    context_length: 256_000,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_777_393_095,
  },
  {
    id: '~z-ai/glm-latest:free',
    name: 'Z.ai: GLM Latest (free)',
    context_length: 1_048_576,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_787_151_053,
  },
  {
    id: 'acme/paid-model',
    name: 'Acme Paid',
    context_length: 1_000_000,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'temperature'],
    pricing: { prompt: '0.000001', completion: '0.000002' },
    created: 1_798_000_000,
  },
  {
    id: 'z-ai/glm-5.3:free',
    name: 'Z.ai: GLM 5.3 (free)',
    context_length: 1_048_576,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'structured_outputs', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_787_086_655,
  },
  {
    id: 'prime-intellect/intellect-4:free',
    name: 'Prime Intellect: INTELLECT-4 (free)',
    context_length: 1_048_576,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_797_646_072,
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Google: Gemma 4 31B (free)',
    context_length: 262_144,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_775_148_486,
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    name: 'NVIDIA: Nemotron 3.5 Lightning (free)',
    context_length: 1_000_000,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_786_452_751,
  },
  {
    id: 'openrouter/free',
    name: 'Free Models Router',
    context_length: 200_000,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format', 'temperature'],
    pricing: { prompt: '0', completion: '0' },
    created: 1_769_917_427,
  },
];

describe('openrouter-free-models.helper', () => {
  it('filters out non-chat, tiny, reasoning, alias, and paid models while keeping openrouter/free last', () => {
    const entries = buildFreeOpenRouterCatalogEntries(
      SAMPLE_LIVE_MODELS,
      OPENROUTER_MODELS_CATALOG,
    );

    const providerIds = entries.map((entry) => entry.providerModelId);
    expect(providerIds).not.toContain('google/lyria-4');
    expect(providerIds).not.toContain('scaledown/toolcall:free');
    expect(providerIds).not.toContain('liquid/lfm-3-1.7b:free');
    expect(providerIds).not.toContain(
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    );
    expect(providerIds).not.toContain('~z-ai/glm-latest:free');
    expect(providerIds).not.toContain('acme/paid-model');

    expect(providerIds[0]).toBe('z-ai/glm-5.3:free');
    expect(providerIds[providerIds.length - 1]).toBe('openrouter/free');

    const dynamicEntry = entries.find(
      (entry) => entry.providerModelId === 'prime-intellect/intellect-4:free',
    );
    expect(dynamicEntry).toMatchObject({
      modelKey: 'intellect-4-free',
      displayName: 'Prime Intellect INTELLECT-4 (Gratis)',
      supportsStructuredJson: true,
      contextWindowTokens: 1_048_576,
      isActive: true,
    });

    const staticReuse = entries.find(
      (entry) => entry.providerModelId === 'google/gemma-4-31b-it:free',
    );
    expect(staticReuse?.modelKey).toBe('gemma-4-31b-free');
  });

  it('disambiguates colliding derived model keys by prefixing vendor slug', () => {
    const collidingModels: OpenRouterRawModelEntry[] = [
      {
        id: 'vendor-a/nova:free',
        name: 'Vendor A: Nova (free)',
        context_length: 128_000,
        pricing: { prompt: '0', completion: '0' },
        architecture: { output_modalities: ['text'] },
        supported_parameters: ['max_tokens', 'temperature'],
      },
      {
        id: 'vendor-b/nova:free',
        name: 'Vendor B: Nova (free)',
        context_length: 128_000,
        pricing: { prompt: '0', completion: '0' },
        architecture: { output_modalities: ['text'] },
        supported_parameters: ['max_tokens', 'temperature'],
      },
    ];

    const entries = buildFreeOpenRouterCatalogEntries(
      collidingModels,
      OPENROUTER_MODELS_CATALOG,
    );
    expect(entries.map((entry) => entry.modelKey).sort()).toEqual([
      'vendor-a-nova-free',
      'vendor-b-nova-free',
    ]);
  });

  it('validates safe dynamic OpenRouter free model IDs strictly', () => {
    expect(isSafeDynamicOpenRouterFreeModelId('openrouter/free')).toBe(true);
    expect(isSafeDynamicOpenRouterFreeModelId('acme/cool-model-9b:free')).toBe(true);
    expect(isSafeDynamicOpenRouterFreeModelId('acme/paid-model')).toBe(false);
    expect(isSafeDynamicOpenRouterFreeModelId('invalid model id:free')).toBe(false);
    expect(isSafeDynamicOpenRouterFreeModelId('non-existent-model')).toBe(false);
  });
});

describe('AiService dynamic OpenRouter free models', () => {
  function createAiService(fetchFreeChatModels: jest.Mock) {
    const openRouterAdapter = {
      fetchFreeChatModels,
    } as unknown as OpenRouterAdapter;
    const ollamaAdapter = {
      listInstalledModelsDetails: jest.fn(),
    } as unknown as OllamaAdapter;
    const adapterFactory = {
      getAdapter: jest.fn(() => ({
        provider: 'ollama',
        checkHealth: jest.fn().mockResolvedValue({
          provider: 'ollama',
          isReachable: false,
          installedModelIds: [],
          checkedAt: '2026-12-27T20:00:00.000Z',
        }),
      })),
    } as unknown as AiAdapterFactory;

    return new AiService(adapterFactory, ollamaAdapter, openRouterAdapter);
  }

  it('caches live free models, deduplicates concurrent calls, merges into catalog, and resolves dynamic keys', async () => {
    const liveEntries = buildFreeOpenRouterCatalogEntries(
      SAMPLE_LIVE_MODELS,
      OPENROUTER_MODELS_CATALOG,
    );
    const fetchSpy = jest.fn().mockResolvedValue(liveEntries);
    const aiService = createAiService(fetchSpy);

    const [firstCall, secondCall] = await Promise.all([
      aiService.getDynamicFreeOpenRouterModels(),
      aiService.getDynamicFreeOpenRouterModels(),
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(firstCall.source).toBe('live');
    expect(secondCall.source).toBe('live');
    expect(firstCall.models.some((m) => m.modelKey === 'intellect-4-free')).toBe(
      true,
    );

    const catalog = await aiService.getCatalogWithDynamicOllama();
    const openrouterProvider = catalog.providers.find(
      (provider) => provider.provider === 'openrouter',
    );
    expect(openrouterProvider?.models.some((m) => m.modelKey === 'mimo-v2-6-flash')).toBe(true);
    expect(openrouterProvider?.models.some((m) => m.modelKey === 'intellect-4-free')).toBe(true);
    expect(
      openrouterProvider?.models.some(
        (m) => m.modelKey === 'nemotron-3-5-super-vl-free',
      ),
    ).toBe(false);

    const resolvedDynamic = aiService.resolveActiveModel(
      'openrouter',
      'intellect-4-free',
    );
    expect(resolvedDynamic.providerModelId).toBe(
      'prime-intellect/intellect-4:free',
    );

    expect(() =>
      aiService.resolveActiveModel('openrouter', 'non-existent-model'),
    ).toThrow(InvalidModelForProviderException);

    await aiService.getDynamicFreeOpenRouterModels(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('falls back to static active free catalog entries when OpenRouter API fails', async () => {
    const fetchSpy = jest
      .fn()
      .mockRejectedValue(new ProviderErrorException('OpenRouter down'));
    const aiService = createAiService(fetchSpy);

    const fallback = await aiService.getDynamicFreeOpenRouterModels();
    expect(fallback.source).toBe('fallback_catalog');
    expect(fallback.models.length).toBeGreaterThan(0);
    expect(fallback.models[fallback.models.length - 1]?.modelKey).toBe(
      'openrouter-free',
    );
  });
});
