import { AiAdapterFactory } from '../../../src/ai/adapters/ai-adapter.factory';
import type { OllamaAdapter } from '../../../src/ai/adapters/ollama.adapter';
import type { OpenRouterAdapter } from '../../../src/ai/adapters/openrouter.adapter';
import type { AiProvider } from '../../../src/ai/catalogs/ai-provider.types';
import { InvalidProviderException } from '../../../src/ai/exceptions/ai-provider.exceptions';

describe('AiAdapterFactory', () => {
  it('U-AI-01: returns the matching provider adapter and rejects unsupported providers', () => {
    const openRouterAdapter = { provider: 'openrouter' } as OpenRouterAdapter;
    const ollamaAdapter = { provider: 'ollama' } as OllamaAdapter;
    const factory = new AiAdapterFactory(openRouterAdapter, ollamaAdapter);

    expect(factory.getAdapter('openrouter')).toBe(openRouterAdapter);
    expect(factory.getAdapter('ollama')).toBe(ollamaAdapter);
    expect(() => factory.getAdapter('openai' as AiProvider)).toThrow(
      InvalidProviderException,
    );
  });
});
