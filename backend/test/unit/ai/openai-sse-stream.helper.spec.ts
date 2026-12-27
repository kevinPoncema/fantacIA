import type { AiStreamChunk } from '../../../src/ai/adapters/ai-provider.interface';
import {
  formatCostUsd,
  parseOpenAiSseStream,
} from '../../../src/ai/adapters/openai-sse-stream.helper';
import { ProviderErrorException } from '../../../src/ai/exceptions/ai-provider.exceptions';
import {
  createByteReadableStream,
  encodeSseLines,
} from '../../fixtures/sse-payloads.fixture';

async function collectChunks(
  generator: AsyncGenerator<AiStreamChunk>,
): Promise<AiStreamChunk[]> {
  const chunks: AiStreamChunk[] = [];
  for await (const chunk of generator) {
    chunks.push(chunk);
  }
  return chunks;
}

describe('openai-sse-stream.helper', () => {
  it('U-SSE-01: parses standard SSE stream with tokens, usage, and finish_reason=stop', async () => {
    const stream = createByteReadableStream(
      encodeSseLines([
        'data: {"choices":[{"delta":{"content":"Hola "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"mundo"}}]}\n\n',
        'data: {"model":"xiaomi/mimo-v2.6-flash","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":42,"completion_tokens":10,"cost":0.00012}}\n\n',
        'data: [DONE]\n\n',
      ]),
    );

    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'fallback',
        defaultCostUsd: null,
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Hola ' },
      { type: 'token', content: 'mundo' },
      {
        type: 'usage',
        usage: {
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          promptTokens: 42,
          completionTokens: 10,
          estimatedCostUsd: '0.00012000',
        },
      },
      { type: 'done', finishReason: 'stop' },
    ]);
  });

  it('U-SSE-02: emits done with finishReason=length when truncated by token limit', async () => {
    const stream = createByteReadableStream(
      encodeSseLines([
        'data: {"choices":[{"delta":{"content":"Corte"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );

    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'fallback',
        defaultCostUsd: null,
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Corte' },
      { type: 'done', finishReason: 'length' },
    ]);
  });

  it('U-SSE-03 & U-SSE-12 [REG-LOG-14]: formats numbers, decimals, scientific notation, negatives, and invalid strings', () => {
    expect(formatCostUsd(0.00012)).toBe('0.00012000');
    expect(formatCostUsd('0.00034')).toBe('0.00034000');
    expect(formatCostUsd(undefined)).toBeNull();
    expect(formatCostUsd(undefined, '0.00000000')).toBe('0.00000000');
    expect(formatCostUsd('1.5e-5')).toBe('0.00001500');
    expect(formatCostUsd('2.5E-6')).toBe('0.00000250');
    expect(formatCostUsd(-0.01, '0.00000000')).toBe('0.00000000');
    expect(formatCostUsd('abc', null)).toBeNull();
  });

  it('U-SSE-04: reconstructs SSE lines split across multiple network chunks', async () => {
    const encoder = new TextEncoder();
    const stream = createByteReadableStream([
      encoder.encode('data: {"choices":['),
      encoder.encode('{"delta":{"content":"Ho'),
      encoder.encode('la"}}]}\n\n'),
      encoder.encode('data: [DONE]\n\n'),
    ]);

    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'test-model',
        defaultCostUsd: null,
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Hola' },
      { type: 'done', finishReason: 'stop' },
    ]);
  });

  it('U-SSE-05: decodes multibyte UTF-8 characters split across Uint8Array boundaries without corruption', async () => {
    const encoder = new TextEncoder();
    const fullBytes = encoder.encode(
      'data: {"choices":[{"delta":{"content":"Dragón 🐉 áéíóú"}}]}\n\n',
    );
    const emojiStart = fullBytes.indexOf(0xf0);

    const stream = createByteReadableStream([
      fullBytes.subarray(0, emojiStart + 2),
      fullBytes.subarray(emojiStart + 2),
    ]);

    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'test-model',
        defaultCostUsd: null,
      }),
    );

    expect(chunks[0]).toEqual({ type: 'token', content: 'Dragón 🐉 áéíóú' });
  });

  it('U-SSE-06: ignores keep-alive comments and empty lines between data frames', async () => {
    const stream = createByteReadableStream(
      encodeSseLines([
        ': OPENROUTER PROCESSING\n\n',
        '\n',
        'data: {"choices":[{"delta":{"content":"Vivo"}}]}\n',
        ': ping\n',
        'data: [DONE]\n',
      ]),
    );

    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'test-model',
        defaultCostUsd: null,
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Vivo' },
      { type: 'done', finishReason: 'stop' },
    ]);
  });

  it('U-SSE-07: flushes trailing line without final newline when stream closes', async () => {
    const encoder = new TextEncoder();
    const stream = createByteReadableStream([
      encoder.encode('data: {"choices":[{"delta":{"content":"Sin salto"}}]}'),
    ]);

    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'test-model',
        defaultCostUsd: null,
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Sin salto' },
      { type: 'done', finishReason: 'stop' },
    ]);
  });

  it('U-SSE-08: skips malformed JSON data lines defensively and continues reading', async () => {
    const stream = createByteReadableStream(
      encodeSseLines([
        'data: {broken json\n',
        'data: {"choices":[{"delta":{"content":"Recuperado"}}]}\n',
        'data: [DONE]\n',
      ]),
    );

    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'test-model',
        defaultCostUsd: null,
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Recuperado' },
      { type: 'done', finishReason: 'stop' },
    ]);
  });

  it('U-SSE-09: captures usage arriving in a separate chunk after finish_reason', async () => {
    const stream = createByteReadableStream(
      encodeSseLines([
        'data: {"choices":[{"delta":{"content":"Fin"}}]}\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n',
        'data: {"model":"google/gemma-4-31b-it","usage":{"prompt_tokens":200,"completion_tokens":80,"cost":"0.00009"}}\n',
        'data: [DONE]\n',
      ]),
    );

    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: stream,
        defaultProviderModelId: 'fallback',
        defaultCostUsd: null,
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Fin' },
      { type: 'done', finishReason: 'stop' },
      {
        type: 'usage',
        usage: {
          providerModelId: 'google/gemma-4-31b-it',
          promptTokens: 200,
          completionTokens: 80,
          estimatedCostUsd: '0.00009000',
        },
      },
    ]);
  });

  it('U-SSE-10 [REG-LOG-05]: handles AbortSignal before and during read, cancelling reader and releasing lock', async () => {
    const preAbortedController = new AbortController();
    preAbortedController.abort();
    const preCancelSpy = jest.fn().mockResolvedValue(undefined);
    const preStream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise(() => undefined);
      },
      cancel: preCancelSpy,
    });

    const preChunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: preStream,
        defaultProviderModelId: 'test-model',
        defaultCostUsd: null,
        abortSignal: preAbortedController.signal,
      }),
    );
    expect(preChunks).toEqual([{ type: 'done', finishReason: 'aborted' }]);
    expect(preCancelSpy).toHaveBeenCalledTimes(1);
    expect(preStream.locked).toBe(false);

    const midController = new AbortController();
    const midCancelSpy = jest.fn().mockResolvedValue(undefined);
    const encoder = new TextEncoder();
    let reads = 0;
    const midStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads += 1;
        if (reads === 1) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"Uno"}}]}\n'),
          );
          return;
        }
        controller.enqueue(
          encoder.encode('data: {"choices":[{"delta":{"content":"Dos"}}]}\n'),
        );
      },
      cancel: midCancelSpy,
    });

    const midChunks: AiStreamChunk[] = [];
    for await (const chunk of parseOpenAiSseStream({
      bodyStream: midStream,
      defaultProviderModelId: 'test-model',
      defaultCostUsd: null,
      abortSignal: midController.signal,
    })) {
      midChunks.push(chunk);
      if (chunk.type === 'token') {
        midController.abort();
      }
    }

    expect(midChunks).toEqual([
      { type: 'token', content: 'Uno' },
      { type: 'done', finishReason: 'aborted' },
    ]);
    expect(midCancelSpy).toHaveBeenCalled();
    expect(midStream.locked).toBe(false);
  });

  it('U-SSE-11: emits done with finishReason=stop on EOF without finish_reason or [DONE], and translates inactivity timeout', async () => {
    const eofStream = createByteReadableStream(
      encodeSseLines(['data: {"choices":[{"delta":{"content":"EOF"}}]}\n']),
    );
    const chunks = await collectChunks(
      parseOpenAiSseStream({
        bodyStream: eofStream,
        defaultProviderModelId: 'test-model',
        defaultCostUsd: null,
      }),
    );
    expect(chunks).toEqual([
      { type: 'token', content: 'EOF' },
      { type: 'done', finishReason: 'stop' },
    ]);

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

  it('U-SSE-13: enforces firstTokenTimeoutMs even when keep-alive comments or reasoning deltas arrive continuously', async () => {
    const encoder = new TextEncoder();
    let emitTimer: ReturnType<typeof setInterval> | undefined;
    const keepAliveOnlyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        emitTimer = setInterval(() => {
          controller.enqueue(encoder.encode(': OPENROUTER PROCESSING\n\n'));
        }, 15);
      },
      cancel() {
        if (emitTimer) clearInterval(emitTimer);
      },
    });

    await expect(
      collectChunks(
        parseOpenAiSseStream({
          bodyStream: keepAliveOnlyStream,
          defaultProviderModelId: 'test-model',
          defaultCostUsd: null,
          firstTokenTimeoutMs: 60,
          chunkTimeoutMs: 500,
        }),
      ),
    ).rejects.toThrow(ProviderErrorException);

    if (emitTimer) clearInterval(emitTimer);
  });
});
