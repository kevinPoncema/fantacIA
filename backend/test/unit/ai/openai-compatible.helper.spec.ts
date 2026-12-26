import { ProviderErrorException } from '../../../src/ai/exceptions/ai-provider.exceptions';
import {
  buildOpenAiChatRequestBody,
  extractOpenAiUsageMetrics,
  fetchWithConnectTimeout,
  mapOpenAiCompletionResult,
  parseJsonResponse,
} from '../../../src/ai/adapters/openai-compatible.helper';

describe('openai-compatible.helper', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('builds chat request bodies with optional stream_options, temperature, response_format, and extra fields', () => {
    const streamBody = buildOpenAiChatRequestBody(
      {
        provider: 'openrouter',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        messages: [{ role: 'user', content: 'Hola' }],
        maxOutputTokens: 500,
        temperature: 0.7,
        responseFormatJson: true,
      },
      true,
      { provider: { sort: 'price' } },
    );

    expect(streamBody).toEqual({
      model: 'xiaomi/mimo-v2.6-flash',
      messages: [{ role: 'user', content: 'Hola' }],
      max_tokens: 500,
      stream: true,
      provider: { sort: 'price' },
      stream_options: { include_usage: true },
      temperature: 0.7,
      response_format: { type: 'json_object' },
    });

    const nonStreamBody = buildOpenAiChatRequestBody(
      {
        provider: 'ollama',
        providerModelId: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hola' }],
        maxOutputTokens: 200,
      },
      false,
    );
    expect(nonStreamBody).not.toHaveProperty('stream_options');
    expect(nonStreamBody).not.toHaveProperty('temperature');
    expect(nonStreamBody).not.toHaveProperty('response_format');
  });

  it('maps usage metrics and completion result with length and stop finish reasons', () => {
    const usage = extractOpenAiUsageMetrics(
      {
        model: 'xiaomi/mimo-v2.6-flash',
        usage: { prompt_tokens: 120, completion_tokens: 45, cost: '0.00015' },
      },
      'fallback-model',
      null,
    );
    expect(usage).toEqual({
      providerModelId: 'xiaomi/mimo-v2.6-flash',
      promptTokens: 120,
      completionTokens: 45,
      estimatedCostUsd: '0.00015000',
    });

    const completion = mapOpenAiCompletionResult(
      {
        choices: [{ message: { content: 'Texto truncado' }, finish_reason: 'length' }],
        usage: null,
      },
      'qwen3.5:9b',
      '0.00000000',
    );
    expect(completion).toEqual({
      content: 'Texto truncado',
      finishReason: 'length',
      usage: {
        providerModelId: 'qwen3.5:9b',
        promptTokens: null,
        completionTokens: null,
        estimatedCostUsd: '0.00000000',
      },
    });
  });

  it('throws sanitized ProviderErrorException when parseJsonResponse receives non-JSON', async () => {
    const htmlResponse = {
      json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token <')),
    } as unknown as Response;

    await expect(
      parseJsonResponse(htmlResponse, 'OpenRouter test'),
    ).rejects.toThrow(ProviderErrorException);
  });

  it('combines caller abort signal with connect timeout in fetchWithConnectTimeout', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: true, status: 200 } as Response);
    const callerController = new AbortController();

    await fetchWithConnectTimeout(
      'http://127.0.0.1:9999/test',
      { method: 'POST', body: '{}' },
      5_000,
      callerController.signal,
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:9999/test',
      expect.objectContaining({
        method: 'POST',
        signal: expect.any(AbortSignal),
      }),
    );
  });
});
