import { Injectable } from '@nestjs/common';
import type { AiProvider } from '../catalogs/ai-provider.types';
import { InvalidProviderException } from '../exceptions/ai-provider.exceptions';
import type { AiProviderAdapter } from './ai-provider.interface';
import { OllamaAdapter } from './ollama.adapter';
import { OpenRouterAdapter } from './openrouter.adapter';

@Injectable()
export class AiAdapterFactory {
  private readonly adaptersByProvider: Readonly<
    Record<AiProvider, AiProviderAdapter>
  >;

  constructor(
    openRouterAdapter: OpenRouterAdapter,
    ollamaAdapter: OllamaAdapter,
  ) {
    this.adaptersByProvider = {
      openrouter: openRouterAdapter,
      ollama: ollamaAdapter,
    };
  }

  getAdapter(provider: AiProvider): AiProviderAdapter {
    const adapter = this.adaptersByProvider[provider];
    if (!adapter) {
      throw new InvalidProviderException();
    }
    return adapter;
  }
}
