import { ConfigService } from '@nestjs/config';
import {
  InvalidModelForProviderException,
  OllamaUnreachableException,
  ProviderErrorException,
} from '../exceptions/ai-provider.exceptions';
import { AiService } from '../services/ai.service';
import type { AiAdapterFactory } from './ai-adapter.factory';
import type { AiStreamChunk } from './ai-provider.interface';
import { OllamaAdapter } from './ollama.adapter';
import {
  formatCostUsd,
  parseOpenAiSseStream,
} from './openai-sse-stream.helper';
import { OpenRouterAdapter } from './openrouter.adapter';

function createByteStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
        return;
      }
      controller.close();
    },
  });
}

async function collectChunks(
  generator: AsyncGenerator<AiStreamChunk>,
): Promise<AiStreamChunk[]> {
  const chunks: AiStreamChunk[] = [];
  for await (const chunk of generator) {
    chunks.push(chunk);
  }
  return chunks;
}

describe('openai-sse-stream.helper, adapters, and AiService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('formatCostUsd', () => {
    it('formats numbers, decimal strings, and scientific notation strings', () => {
      expect(formatCostUsd(0.00012)).toBe('0.00012000');
      expect(formatCostUsd('0.0025')).toBe('0.00250000');
      expect(formatCostUsd('1.25e-5')).toBe('0.00001250');
      expect(formatCostUsd('1.5E-6')).toBe('0.00000150');
      expect(formatCostUsd('-0.1', '0.00000000')).toBe('0.00000000');
      expect(formatCostUsd('invalid', null)).toBeNull();
    });
  });

  describe('parseOpenAiSseStream', () => {
    it('buffers split chunks, decodes multibyte UTF-8 across boundaries, ignores keep-alives, and captures usage after finish_reason', async () => {
      const encoder = new TextEncoder();
      const emojiPayload = 'data: {"choices":[{"delta":{"content":"¡Hola 🐉!"}}]}\n\n';
      const emojiBytes = encoder.encode(emojiPayload);
      const splitPoint = emojiBytes.indexOf(0xf0) + 2; // Split inside 4-byte UTF-8 dragon emoji

      const stream = createByteStream([
        encoder.encode(': OPENROUTER PROCESSING\n\n'),
        emojiBytes.subarray(0, splitPoint),
        emojiBytes.subarray(splitPoint),
        encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n'),
        encoder.encode(
          'data: {"model":"xiaomi/mimo-v2.6-flash","usage":{"prompt_tokens":100,"completion_tokens":50,"cost":"1.2e-5"}}\n',
        ),
        encoder.encode('data: [DONE]\n\n'),
      ]);

      const chunks = await collectChunks(
        parseOpenAiSseStream({
          bodyStream: stream,
          defaultProviderModelId: 'fallback-model',
          defaultCostUsd: null,
        }),
      );

      expect(chunks).toEqual([
        { type: 'token', content: '¡Hola 🐉!' },
        { type: 'done', finishReason: 'length' },
        {
          type: 'usage',
          usage: {
            providerModelId: 'xiaomi/mimo-v2.6-flash',
            promptTokens: 100,
            completionTokens: 50,
            estimatedCostUsd: '0.00001200',
          },
        },
      ]);
    });

    it('cancels the reader and emits aborted done chunk on mid-stream abort', async () => {
      const abortController = new AbortController();
      const cancelSpy = jest.fn().mockResolvedValue(undefined);
      const encoder = new TextEncoder();
      let pulls = 0;

      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls++;
          if (pulls === 1) {
            controller.enqueue(
              encoder.encode('data: {"choices":[{"delta":{"content":"Parte 1"}}]}\n\n'),
            );
            return;
          }
          abortController.abort();
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"Parte 2"}}]}\n\n'),
          );
        },
        cancel: cancelSpy,
      });

      const chunks: AiStreamChunk[] = [];
      for await (const chunk of parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'test-model',
        defaultCostUsd: null,
        abortSignal: abortController.signal,
      })) {
        chunks.push(chunk);
        if (chunk.type === 'token') {
          abortController.abort();
        }
      }

      expect(chunks).toEqual([
        { type: 'token', content: 'Parte 1' },
        { type: 'done', finishReason: 'aborted' },
      ]);
      expect(cancelSpy).toHaveBeenCalled();
    });

    it('translates inactivity timeout to a sanitized DomainException instead of raw DOMException', async () => {
      const hangingStream = new ReadableStream<Uint8Array>({
        pull() {
          return new Promise(() => undefined);
        },
      });

      await expect(
        collectChunks(
          parseOpenAiSseStream({
            bodyStream: hangingStream,
            defaultProviderModelId: 'test-model',
            defaultCostUsd: null,
            chunkTimeoutMs: 25,
          }),
        ),
      ).rejects.toThrow(ProviderErrorException);
    });
  });

  describe('OpenRouterAdapter and OllamaAdapter', () => {
    const emptyConfig = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;

    it('yields aborted cleanly when OpenRouter fetch is aborted pre-fetch or during request', async () => {
      const adapter = new OpenRouterAdapter(emptyConfig);
      const abortController = new AbortController();
      abortController.abort();

      const preAbortedChunks = await collectChunks(
        adapter.streamChat({
          provider: 'openrouter',
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          messages: [{ role: 'user', content: 'Hola' }],
          maxOutputTokens: 100,
          decryptedApiKey: 'sk-or-test',
          abortSignal: abortController.signal,
        }),
      );
      expect(preAbortedChunks).toEqual([{ type: 'done', finishReason: 'aborted' }]);

      const midFetchController = new AbortController();
      jest.spyOn(global, 'fetch').mockImplementation(async () => {
        midFetchController.abort();
        throw new DOMException('Aborted', 'AbortError');
      });

      const midFetchChunks = await collectChunks(
        adapter.streamChat({
          provider: 'openrouter',
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          messages: [{ role: 'user', content: 'Hola' }],
          maxOutputTokens: 100,
          decryptedApiKey: 'sk-or-test',
          abortSignal: midFetchController.signal,
        }),
      );
      expect(midFetchChunks).toEqual([{ type: 'done', finishReason: 'aborted' }]);
    });

    it('throws sanitized ProviderErrorException on invalid JSON in OpenRouter completeText', async () => {
      const adapter = new OpenRouterAdapter(emptyConfig);
      jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token <')),
      } as unknown as Response);

      await expect(
        adapter.completeText({
          provider: 'openrouter',
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          messages: [{ role: 'user', content: 'Hola' }],
          maxOutputTokens: 100,
          decryptedApiKey: 'sk-or-test',
        }),
      ).rejects.toThrow(ProviderErrorException);
    });

    it('returns unreachable health status on invalid JSON from Ollama and maps stream failure to OllamaUnreachableException', async () => {
      const adapter = new OllamaAdapter(emptyConfig);
      jest.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockRejectedValue(new SyntaxError('Bad JSON')),
      } as unknown as Response);

      const health = await adapter.checkHealth();
      expect(health.isReachable).toBe(false);
      expect(health.installedModelIds).toEqual([]);

      jest
        .spyOn(global, 'fetch')
        .mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

      await expect(
        collectChunks(
          adapter.streamChat({
            provider: 'ollama',
            providerModelId: 'qwen3.5:9b',
            messages: [{ role: 'user', content: 'Hola' }],
            maxOutputTokens: 100,
          }),
        ),
      ).rejects.toThrow(OllamaUnreachableException);
    });
  });

  describe('AiService catalog separation and internal model resolution', () => {
    it('separates chat models from image models and resolves internal task models declaratively', () => {
      const adapterFactory = {} as AiAdapterFactory;
      const aiService = new AiService(adapterFactory);

      expect(() =>
        aiService.resolveActiveModel('openrouter', 'image-gen-default'),
      ).toThrow(InvalidModelForProviderException);
      expect(() =>
        aiService.resolveActiveImageModel('openrouter', 'mimo-v2-6-flash'),
      ).toThrow(InvalidModelForProviderException);

      expect(
        aiService.resolveActiveImageModel('openrouter', 'image-gen-default')
          .modality,
      ).toBe('image');

      const openRouterCatalog = aiService.getModelsForProvider('openrouter');
      expect(
        openRouterCatalog.models.some((m) => m.modelKey === 'image-gen-default'),
      ).toBe(false);
      expect(
        openRouterCatalog.models.some(
          (m) => m.modelKey === 'nemotron-3-5-lightning-free',
        ),
      ).toBe(true);

      expect(
        aiService.resolveInternalTaskModel('openrouter', 'mimo-v2-6-flash')
          .modelKey,
      ).toBe('nemotron-3-5-lightning');
      expect(
        aiService.resolveInternalTaskModel('ollama', 'qwen-9b-local').modelKey,
      ).toBe('qwen-9b-local');
    });
  });
});
