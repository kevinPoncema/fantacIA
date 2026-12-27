import { ConfigService } from '@nestjs/config';
import type { AiStreamChunk } from '../../../src/ai/adapters/ai-provider.interface';
import { OpenRouterAdapter } from '../../../src/ai/adapters/openrouter.adapter';
import {
  InsufficientCreditsException,
  ProviderApiKeyMissingException,
  ProviderAuthFailedException,
  ProviderErrorException,
  RateLimitedException,
} from '../../../src/ai/exceptions/ai-provider.exceptions';
import {
  createByteReadableStream,
  encodeSseLines,
  VALID_PNG_BYTES,
  VALID_WEBP_BYTES,
} from '../../fixtures/sse-payloads.fixture';

function createConfig(values: Record<string, unknown> = {}): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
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

describe('OpenRouterAdapter', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('U-OR-01: sends Authorization, HTTP-Referer, X-Title, stream_options, and price routing in streamChat', async () => {
    const adapter = new OpenRouterAdapter(
      createConfig({
        OPENROUTER_APP_URL: 'http://localhost:8080',
        OPENROUTER_APP_NAME: 'fantacIA',
      }),
    );

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      body: createByteReadableStream(
        encodeSseLines([
          'data: {"choices":[{"delta":{"content":"Saludos"}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
      ),
    } as unknown as Response);

    const chunks = await collectChunks(
      adapter.streamChat({
        provider: 'openrouter',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        messages: [{ role: 'user', content: 'Hola' }],
        maxOutputTokens: 300,
        decryptedApiKey: 'sk-or-v1-test-key',
      }),
    );

    expect(chunks).toEqual([
      { type: 'token', content: 'Saludos' },
      { type: 'done', finishReason: 'stop' },
    ]);

    const [calledUrl, init] = fetchSpy.mock.calls[0];
    expect(calledUrl).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init?.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-or-v1-test-key',
      'HTTP-Referer': 'http://localhost:8080',
      'X-Title': 'fantacIA',
    });
    const parsedBody = JSON.parse(init?.body as string) as Record<string, unknown>;
    expect(parsedBody).toMatchObject({
      model: 'xiaomi/mimo-v2.6-flash',
      stream: true,
      stream_options: { include_usage: true },
      provider: { sort: 'price' },
    });
  });

  it('U-OR-02: sends response_format json_object in completeText and maps usage/cost', async () => {
    const adapter = new OpenRouterAdapter(createConfig());
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        model: 'nvidia/nemotron-3.5-lightning',
        choices: [{ message: { content: '{"location":"Torre"}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 80, completion_tokens: 20, cost: 0.000012 },
      }),
    } as unknown as Response);

    const result = await adapter.completeText({
      provider: 'openrouter',
      providerModelId: 'nvidia/nemotron-3.5-lightning',
      messages: [{ role: 'user', content: 'Extrae JSON' }],
      maxOutputTokens: 250,
      decryptedApiKey: 'sk-or-v1-test-key',
      responseFormatJson: true,
    });

    const parsedBody = JSON.parse(
      fetchSpy.mock.calls[0][1]?.body as string,
    ) as Record<string, unknown>;
    expect(parsedBody.response_format).toEqual({ type: 'json_object' });
    expect(result).toEqual({
      content: '{"location":"Torre"}',
      finishReason: 'stop',
      usage: {
        providerModelId: 'nvidia/nemotron-3.5-lightning',
        promptTokens: 80,
        completionTokens: 20,
        estimatedCostUsd: '0.00001200',
      },
    });
  });

  it('U-OR-03: decodes raw b64_json and data URL prefixed images in generateImage', async () => {
    const adapter = new OpenRouterAdapter(createConfig());

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        model: 'black-forest-labs/flux.2-pro',
        data: [
          {
            b64_json: VALID_PNG_BYTES.toString('base64'),
            mime_type: 'image/png',
          },
        ],
        usage: { cost: '0.02' },
      }),
    } as unknown as Response);

    const rawResult = await adapter.generateImage({
      providerModelId: 'black-forest-labs/flux.2-pro',
      prompt: 'Guerrera élfica',
      decryptedApiKey: 'sk-or-v1-test-key',
    });
    expect(rawResult.imageBytes.equals(VALID_PNG_BYTES)).toBe(true);
    expect(rawResult.mimeType).toBe('image/png');
    expect(rawResult.estimatedCostUsd).toBe('0.02000000');

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        data: [
          {
            b64_json: `data:image/webp;base64,${VALID_WEBP_BYTES.toString('base64')}`,
          },
        ],
      }),
    } as unknown as Response);

    const dataUrlResult = await adapter.generateImage({
      providerModelId: 'black-forest-labs/flux.2-pro',
      prompt: 'Mago',
      decryptedApiKey: 'sk-or-v1-test-key',
      referenceImageBase64: 'data:image/png;base64,AAAA',
    });
    expect(dataUrlResult.imageBytes.equals(VALID_WEBP_BYTES)).toBe(true);
    expect(dataUrlResult.mimeType).toBe('image/webp');
  });

  it('U-OR-04: throws ProviderApiKeyMissingException when decryptedApiKey is blank without calling fetch', async () => {
    const adapter = new OpenRouterAdapter(createConfig());
    const fetchSpy = jest.spyOn(global, 'fetch');

    await expect(
      adapter.completeText({
        provider: 'openrouter',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        messages: [{ role: 'user', content: 'Hola' }],
        maxOutputTokens: 100,
        decryptedApiKey: '   ',
      }),
    ).rejects.toThrow(ProviderApiKeyMissingException);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('U-OR-05: maps HTTP 401/403, 402, 429, and 500 to sanitized domain exceptions without exposing API key', async () => {
    const adapter = new OpenRouterAdapter(createConfig());
    const secretKey = 'sk-or-v1-must-never-leak-in-errors';
    const cases: Array<[number, new () => Error]> = [
      [401, ProviderAuthFailedException],
      [403, ProviderAuthFailedException],
      [402, InsufficientCreditsException],
      [429, RateLimitedException],
      [500, ProviderErrorException],
    ];

    for (const [statusCode, ExpectedClass] of cases) {
      jest.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: statusCode,
      } as Response);

      let caughtError: unknown;
      try {
        await adapter.completeText({
          provider: 'openrouter',
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          messages: [{ role: 'user', content: 'Hola' }],
          maxOutputTokens: 100,
          decryptedApiKey: secretKey,
        });
      } catch (error: unknown) {
        caughtError = error;
      }

      expect(caughtError).toBeInstanceOf(ExpectedClass);
      expect(JSON.stringify(caughtError)).not.toContain(secretKey);
      expect((caughtError as Error).message).not.toContain(secretKey);
    }
  });

  it('U-OR-06: throws ProviderErrorException on empty stream body or image response without b64_json', async () => {
    const adapter = new OpenRouterAdapter(createConfig());

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: null,
    } as unknown as Response);

    await expect(
      collectChunks(
        adapter.streamChat({
          provider: 'openrouter',
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          messages: [{ role: 'user', content: 'Hola' }],
          maxOutputTokens: 100,
          decryptedApiKey: 'sk-or-test',
        }),
      ),
    ).rejects.toThrow(ProviderErrorException);

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({ data: [{}] }),
    } as unknown as Response);

    await expect(
      adapter.generateImage({
        providerModelId: 'black-forest-labs/flux.2-pro',
        prompt: 'Sin datos',
        decryptedApiKey: 'sk-or-test',
      }),
    ).rejects.toThrow(ProviderErrorException);
  });

  it('U-OR-07 [REG-LOG-05]: yields aborted cleanly on caller abort and throws ProviderErrorException on timeout/network failure', async () => {
    const adapter = new OpenRouterAdapter(createConfig());

    const abortController = new AbortController();
    jest.spyOn(global, 'fetch').mockImplementationOnce(async () => {
      abortController.abort();
      throw new DOMException('Aborted', 'AbortError');
    });

    const abortedChunks = await collectChunks(
      adapter.streamChat({
        provider: 'openrouter',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        messages: [{ role: 'user', content: 'Hola' }],
        maxOutputTokens: 100,
        decryptedApiKey: 'sk-or-test',
        abortSignal: abortController.signal,
      }),
    );
    expect(abortedChunks).toEqual([{ type: 'done', finishReason: 'aborted' }]);

    jest
      .spyOn(global, 'fetch')
      .mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError'));

    await expect(
      collectChunks(
        adapter.streamChat({
          provider: 'openrouter',
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          messages: [{ role: 'user', content: 'Hola' }],
          maxOutputTokens: 100,
          decryptedApiKey: 'sk-or-test',
        }),
      ),
    ).rejects.toThrow(ProviderErrorException);
  });

  it('U-OR-08 [REG-LOG-11]: throws sanitized ProviderErrorException when proxy returns HTML with HTTP 200', async () => {
    const adapter = new OpenRouterAdapter(createConfig());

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

    await expect(
      adapter.generateImage({
        providerModelId: 'black-forest-labs/flux.2-pro',
        prompt: 'Guerrero',
        decryptedApiKey: 'sk-or-test',
      }),
    ).rejects.toThrow(ProviderErrorException);
  });

  it('U-OR-09: fetches public OpenRouter models without API key and returns ranked free chat entries', async () => {
    const adapter = new OpenRouterAdapter(createConfig());
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'google/lyria-4',
            name: 'Google: Lyria 4',
            context_length: 1_000_000,
            architecture: { output_modalities: ['text', 'audio'] },
            pricing: { prompt: '0', completion: '0' },
          },
          {
            id: 'acme/storyteller-12b:free',
            name: 'Acme: Storyteller 12B (free)',
            context_length: 262_144,
            architecture: { output_modalities: ['text'] },
            supported_parameters: ['max_tokens', 'response_format', 'temperature'],
            pricing: { prompt: '0', completion: '0' },
          },
          {
            id: 'openrouter/free',
            name: 'Free Models Router',
            context_length: 200_000,
            architecture: { output_modalities: ['text'] },
            supported_parameters: ['max_tokens', 'temperature'],
            pricing: { prompt: '0', completion: '0' },
          },
        ],
      }),
    } as unknown as Response);

    const freeModels = await adapter.fetchFreeChatModels();
    const [calledUrl, init] = fetchSpy.mock.calls[0];
    expect(calledUrl).toBe('https://openrouter.ai/api/v1/models');
    expect(init?.method).toBe('GET');
    expect(freeModels.map((entry) => entry.providerModelId)).toEqual([
      'acme/storyteller-12b:free',
      'openrouter/free',
    ]);
  });
});
