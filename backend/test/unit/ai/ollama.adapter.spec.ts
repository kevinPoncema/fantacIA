import { ConfigService } from '@nestjs/config';
import type { AiStreamChunk } from '../../../src/ai/adapters/ai-provider.interface';
import { OllamaAdapter } from '../../../src/ai/adapters/ollama.adapter';
import {
  OllamaUnreachableException,
  ProviderErrorException,
} from '../../../src/ai/exceptions/ai-provider.exceptions';
import {
  createByteReadableStream,
  encodeSseLines,
} from '../../fixtures/sse-payloads.fixture';

function createConfig(baseUrl?: string): ConfigService {
  return {
    get: jest.fn((key: string) =>
      key === 'OLLAMA_BASE_URL' ? baseUrl : undefined,
    ),
  } as unknown as ConfigService;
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

describe('OllamaAdapter', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('U-OL-01: runs streamChat and completeText without Authorization header and with fixed zero cost', async () => {
    const adapter = new OllamaAdapter(createConfig('http://127.0.0.1:11434/v1'));

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: createByteReadableStream(
        encodeSseLines([
          'data: {"choices":[{"delta":{"content":"Local"}}]}\n\n',
          'data: {"model":"qwen3.5:9b","usage":{"prompt_tokens":30,"completion_tokens":5}}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        ]),
      ),
    } as unknown as Response);

    const chunks = await collectChunks(
      adapter.streamChat({
        provider: 'ollama',
        providerModelId: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hola local' }],
        maxOutputTokens: 200,
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Local' },
      {
        type: 'usage',
        usage: {
          providerModelId: 'qwen3.5:9b',
          promptTokens: 30,
          completionTokens: 5,
          estimatedCostUsd: '0.00000000',
        },
      },
      { type: 'done', finishReason: 'stop' },
    ]);
    expect(fetchSpy.mock.calls[0][1]?.headers).toEqual({
      'Content-Type': 'application/json',
    });
    const parsedStreamBody = JSON.parse(
      fetchSpy.mock.calls[0][1]?.body as string,
    ) as Record<string, unknown>;
    expect(parsedStreamBody.think).toBe(false);

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        model: 'qwen3.5:9b',
        choices: [{ message: { content: 'Completado' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 15, completion_tokens: 8 },
      }),
    } as unknown as Response);

    const completion = await adapter.completeText({
      provider: 'ollama',
      providerModelId: 'qwen3.5:9b',
      messages: [{ role: 'user', content: 'Resume' }],
      maxOutputTokens: 200,
    });
    expect(completion.content).toBe('Completado');
    expect(completion.usage.estimatedCostUsd).toBe('0.00000000');
  });

  it('U-OL-02: returns reachable health status with installedModelIds from /api/tags', async () => {
    const adapter = new OllamaAdapter(createConfig('http://127.0.0.1:11434/v1'));
    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        models: [{ name: 'qwen3.5:9b' }, { name: 'dolphin3:8b' }, {}],
      }),
    } as unknown as Response);

    const health = await adapter.checkHealth();
    expect(health.provider).toBe('ollama');
    expect(health.isReachable).toBe(true);
    expect(health.installedModelIds).toEqual(['qwen3.5:9b', 'dolphin3:8b']);
  });

  it('U-OL-03: maps network failure on chat invocation to OllamaUnreachableException (503)', async () => {
    const adapter = new OllamaAdapter(createConfig('http://127.0.0.1:11434/v1'));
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

  it('U-OL-04: returns unreachable health status without throwing when Ollama is down or responds 500', async () => {
    const adapter = new OllamaAdapter(createConfig('http://127.0.0.1:11434/v1'));

    jest.spyOn(global, 'fetch').mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const downHealth = await adapter.checkHealth();
    expect(downHealth.isReachable).toBe(false);
    expect(downHealth.installedModelIds).toEqual([]);

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 500,
    } as Response);
    const errorHealth = await adapter.checkHealth();
    expect(errorHealth.isReachable).toBe(false);
    expect(errorHealth.installedModelIds).toEqual([]);
  });

  it('U-OL-05: normalizes trailing slashes on OLLAMA_BASE_URL for /chat/completions and /api/tags', async () => {
    const adapter = new OllamaAdapter(
      createConfig('http://host.docker.internal:11434/v1///'),
    );
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ models: [] }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({
          choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        }),
      } as unknown as Response);

    await adapter.checkHealth();
    await adapter.completeText({
      provider: 'ollama',
      providerModelId: 'qwen3.5:9b',
      messages: [{ role: 'user', content: 'Hola' }],
      maxOutputTokens: 100,
    });

    expect(fetchSpy.mock.calls[0][0]).toBe(
      'http://host.docker.internal:11434/api/tags',
    );
    expect(fetchSpy.mock.calls[1][0]).toBe(
      'http://host.docker.internal:11434/v1/chat/completions',
    );
  });

  it('U-OL-06 [REG-LOG-11]: handles HTML HTTP 200 cleanly in checkHealth and throws ProviderErrorException in completeText', async () => {
    const adapter = new OllamaAdapter(createConfig('http://127.0.0.1:11434/v1'));

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token <')),
    } as unknown as Response);
    const health = await adapter.checkHealth();
    expect(health.isReachable).toBe(false);

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token <')),
    } as unknown as Response);
    await expect(
      adapter.completeText({
        provider: 'ollama',
        providerModelId: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hola' }],
        maxOutputTokens: 100,
      }),
    ).rejects.toThrow(ProviderErrorException);
  });
});
