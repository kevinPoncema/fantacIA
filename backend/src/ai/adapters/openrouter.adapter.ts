import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DomainException } from '../../common/exceptions/domain.exception';
import {
  InsufficientCreditsException,
  ProviderApiKeyMissingException,
  ProviderAuthFailedException,
  ProviderErrorException,
  RateLimitedException,
} from '../exceptions/ai-provider.exceptions';
import type {
  AiCompletionRequest,
  AiCompletionResult,
  AiProviderAdapter,
  AiStreamChunk,
  AiUsageMetrics,
} from './ai-provider.interface';
import {
  formatCostUsd,
  parseOpenAiSseStream,
} from './openai-sse-stream.helper';

const OPENROUTER_COMPLETIONS_URL =
  'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_TIMEOUT_MS = 60_000;

const HTTP_ERROR_FACTORIES: ReadonlyMap<number, () => DomainException> =
  new Map([
    [401, () => new ProviderAuthFailedException()],
    [403, () => new ProviderAuthFailedException()],
    [402, () => new InsufficientCreditsException()],
    [429, () => new RateLimitedException()],
  ]);

interface OpenRouterCompletionChoice {
  message?: {
    content?: string | null;
  };
  finish_reason?: string | null;
}

interface OpenRouterCompletionResponse {
  model?: string;
  choices?: OpenRouterCompletionChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number | string;
  } | null;
}

@Injectable()
export class OpenRouterAdapter implements AiProviderAdapter {
  readonly provider = 'openrouter' as const;

  private readonly appUrl: string | undefined;
  private readonly appName: string | undefined;

  constructor(private readonly configService: ConfigService) {
    this.appUrl = this.configService.get<string>('OPENROUTER_APP_URL');
    this.appName = this.configService.get<string>('OPENROUTER_APP_NAME');
  }

  async *streamChat(request: AiCompletionRequest): AsyncGenerator<AiStreamChunk> {
    const response = await this.sendChatRequest(request, true);
    if (!response.body) {
      throw new ProviderErrorException('OpenRouter returned an empty stream body');
    }

    yield* parseOpenAiSseStream({
      bodyStream: response.body,
      defaultProviderModelId: request.providerModelId,
      defaultCostUsd: null,
      abortSignal: request.abortSignal,
    });
  }

  async completeText(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const response = await this.sendChatRequest(request, false);
    const parsedResponse = (await response.json()) as OpenRouterCompletionResponse;
    return this.mapCompletionResult(parsedResponse, request.providerModelId);
  }

  private async sendChatRequest(
    request: AiCompletionRequest,
    shouldStream: boolean,
  ): Promise<Response> {
    const decryptedApiKey = this.assertDecryptedApiKey(request.decryptedApiKey);
    const requestSignal = this.buildRequestSignal(request.abortSignal);
    const requestHeaders = this.buildHeaders(decryptedApiKey);
    const requestBody = this.buildRequestBody(request, shouldStream);

    const response = await this.executeHttpRequest(
      requestHeaders,
      requestBody,
      requestSignal,
    );

    if (!response.ok) {
      this.throwMappedHttpError(response.status);
    }

    return response;
  }

  private assertDecryptedApiKey(rawApiKey: string | undefined): string {
    const trimmedApiKey = rawApiKey?.trim() ?? '';
    if (trimmedApiKey.length === 0) {
      throw new ProviderApiKeyMissingException();
    }
    return trimmedApiKey;
  }

  private async executeHttpRequest(
    requestHeaders: Record<string, string>,
    requestBody: Record<string, unknown>,
    requestSignal: AbortSignal,
  ): Promise<Response> {
    try {
      return await fetch(OPENROUTER_COMPLETIONS_URL, {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify(requestBody),
        signal: requestSignal,
      });
    } catch {
      throw new ProviderErrorException('OpenRouter network request failed');
    }
  }

  private buildHeaders(decryptedApiKey: string): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${decryptedApiKey}`,
      ...(this.appUrl ? { 'HTTP-Referer': this.appUrl } : {}),
      ...(this.appName ? { 'X-Title': this.appName } : {}),
    };
  }

  private buildRequestBody(
    request: AiCompletionRequest,
    shouldStream: boolean,
  ): Record<string, unknown> {
    return {
      model: request.providerModelId,
      messages: request.messages,
      max_tokens: request.maxOutputTokens,
      stream: shouldStream,
      provider: { sort: 'price' },
      ...(shouldStream ? { stream_options: { include_usage: true } } : {}),
      ...(request.temperature !== undefined
        ? { temperature: request.temperature }
        : {}),
      ...(request.responseFormatJson
        ? { response_format: { type: 'json_object' } }
        : {}),
    };
  }

  private buildRequestSignal(callerAbortSignal?: AbortSignal): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(OPENROUTER_TIMEOUT_MS);
    if (!callerAbortSignal) {
      return timeoutSignal;
    }
    return AbortSignal.any([callerAbortSignal, timeoutSignal]);
  }

  private mapCompletionResult(
    parsedResponse: OpenRouterCompletionResponse,
    defaultProviderModelId: string,
  ): AiCompletionResult {
    const primaryChoice = parsedResponse.choices?.[0];

    return {
      content: primaryChoice?.message?.content ?? '',
      usage: this.extractUsageMetrics(parsedResponse, defaultProviderModelId),
      finishReason:
        primaryChoice?.finish_reason === 'length' ? 'length' : 'stop',
    };
  }

  private extractUsageMetrics(
    parsedResponse: OpenRouterCompletionResponse,
    defaultProviderModelId: string,
  ): AiUsageMetrics {
    const rawUsage = parsedResponse.usage;

    return {
      providerModelId: parsedResponse.model ?? defaultProviderModelId,
      promptTokens:
        typeof rawUsage?.prompt_tokens === 'number'
          ? rawUsage.prompt_tokens
          : null,
      completionTokens:
        typeof rawUsage?.completion_tokens === 'number'
          ? rawUsage.completion_tokens
          : null,
      estimatedCostUsd: formatCostUsd(rawUsage?.cost),
    };
  }

  private throwMappedHttpError(statusCode: number): never {
    const createDomainError = HTTP_ERROR_FACTORIES.get(statusCode);
    if (createDomainError) {
      throw createDomainError();
    }
    throw new ProviderErrorException(
      `OpenRouter responded with HTTP ${statusCode}`,
    );
  }
}
