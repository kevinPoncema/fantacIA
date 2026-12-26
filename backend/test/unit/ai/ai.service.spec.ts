import type { AiAdapterFactory } from '../../../src/ai/adapters/ai-adapter.factory';
import type { AiProviderAdapter } from '../../../src/ai/adapters/ai-provider.interface';
import {
  InvalidModelForProviderException,
  InvalidProviderException,
  ProviderApiKeyMissingException,
  ProviderErrorException,
} from '../../../src/ai/exceptions/ai-provider.exceptions';
import { AiService } from '../../../src/ai/services/ai.service';

describe('AiService', () => {
  function createServiceWithAdapters(options?: {
    openrouter?: Partial<AiProviderAdapter>;
    ollama?: Partial<AiProviderAdapter>;
  }) {
    const openRouterAdapter = {
      provider: 'openrouter',
      streamChat: jest.fn(),
      completeText: jest.fn(),
      generateImage: jest.fn(),
      ...options?.openrouter,
    } as unknown as AiProviderAdapter;
    const ollamaAdapter = {
      provider: 'ollama',
      streamChat: jest.fn(),
      completeText: jest.fn(),
      checkHealth: jest.fn().mockResolvedValue({
        provider: 'ollama',
        isReachable: true,
        installedModelIds: ['qwen3.5:9b'],
        checkedAt: '2026-12-26T20:20:00.000Z',
      }),
      ...options?.ollama,
    } as unknown as AiProviderAdapter;

    const factory = {
      getAdapter: jest.fn((provider: string) => {
        if (provider === 'openrouter') {
          return openRouterAdapter;
        }
        if (provider === 'ollama') {
          return ollamaAdapter;
        }
        throw new InvalidProviderException();
      }),
    } as unknown as AiAdapterFactory;

    return {
      aiService: new AiService(factory),
      openRouterAdapter,
      ollamaAdapter,
      factory,
    };
  }

  it('U-AI-02: returns full catalog with imageStyles and filters models by includeInactive and structuredJsonOnly', () => {
    const { aiService } = createServiceWithAdapters();

    const catalog = aiService.getCatalog();
    expect(catalog.providers.map((p) => p.provider)).toEqual([
      'openrouter',
      'ollama',
    ]);
    expect(catalog.imageStyles.map((s) => s.styleKey)).toEqual([
      'classic_bw_manga',
      'flat_color_line_art',
      'vibrant_cartoon',
    ]);

    const openRouterAllChat = aiService.getModelsForProvider('openrouter');
    expect(
      openRouterAllChat.models.some((m) => m.modelKey === 'l3-lunaris-8b'),
    ).toBe(true);
    expect(
      openRouterAllChat.models.some(
        (m) => m.modelKey === 'nemotron-3-5-lightning-free',
      ),
    ).toBe(true);

    const structuredOnly = aiService.getModelsForProvider('openrouter', {
      structuredJsonOnly: true,
    });
    expect(
      structuredOnly.models.every((model) => model.supportsStructuredJson),
    ).toBe(true);
    expect(
      structuredOnly.models.some((m) => m.modelKey === 'l3-lunaris-8b'),
    ).toBe(false);
  });

  it('U-AI-03: resolves active model keys and internal task models declaratively', () => {
    const { aiService } = createServiceWithAdapters();

    const resolved = aiService.resolveActiveModel('openrouter', 'mimo-v2-6-flash');
    expect(resolved.providerModelId).toBe('xiaomi/mimo-v2.6-flash');
    expect(resolved.requiresApiKey).toBe(true);

    expect(
      aiService.resolveInternalTaskModel('openrouter', 'mimo-v2-6-flash').modelKey,
    ).toBe('nemotron-3-5-lightning');
    expect(
      aiService.resolveInternalTaskModel('ollama', 'qwen-9b-local').modelKey,
    ).toBe('qwen-9b-local');
  });

  it('U-AI-04: rejects unknown providers and unknown model keys with 400 domain exceptions', () => {
    const { aiService } = createServiceWithAdapters();

    expect(() => aiService.resolveActiveModel('openai', 'gpt-5')).toThrow(
      InvalidProviderException,
    );
    expect(() =>
      aiService.resolveActiveModel('openrouter', 'non-existent-model'),
    ).toThrow(InvalidModelForProviderException);
    expect(() => aiService.getModelsForProvider('unknown')).toThrow(
      InvalidProviderException,
    );
  });

  it('U-AI-05: rejects generateImage on providers without image generation capability (ollama)', async () => {
    const { aiService } = createServiceWithAdapters();

    await expect(
      aiService.generateImage('ollama', {
        providerModelId: 'qwen3.5:9b',
        prompt: 'Dragon',
        decryptedApiKey: '',
      }),
    ).rejects.toThrow(ProviderErrorException);
  });

  it('U-AI-06: throws ProviderApiKeyMissingException before calling adapter when openrouter key is missing', async () => {
    const { aiService, openRouterAdapter } = createServiceWithAdapters();

    await expect(
      aiService.completeText({
        provider: 'openrouter',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        messages: [{ role: 'user', content: 'Hola' }],
        maxOutputTokens: 100,
        decryptedApiKey: undefined,
      }),
    ).rejects.toThrow(ProviderApiKeyMissingException);

    const stream = aiService.streamChat({
      provider: 'openrouter',
      providerModelId: 'xiaomi/mimo-v2.6-flash',
      messages: [{ role: 'user', content: 'Hola' }],
      maxOutputTokens: 100,
      decryptedApiKey: '  ',
    });
    await expect(stream.next()).rejects.toThrow(ProviderApiKeyMissingException);

    expect(openRouterAdapter.completeText).not.toHaveBeenCalled();
    expect(openRouterAdapter.streamChat).not.toHaveBeenCalled();
  });

  it('U-AI-07 [REG-LOG-09]: enforces strict modality separation between chat models and image models', () => {
    const { aiService } = createServiceWithAdapters();

    expect(() =>
      aiService.resolveActiveModel('openrouter', 'image-gen-default'),
    ).toThrow(InvalidModelForProviderException);

    expect(() =>
      aiService.resolveActiveImageModel('openrouter', 'gemma-4-26b-a4b'),
    ).toThrow(InvalidModelForProviderException);

    const imageModel = aiService.resolveActiveImageModel(
      'openrouter',
      'image-gen-default',
    );
    expect(imageModel.modality).toBe('image');

    const listedChatModels = aiService.getModelsForProvider('openrouter').models;
    expect(
      listedChatModels.some((m) => m.modelKey === 'image-gen-default'),
    ).toBe(false);
  });
});
