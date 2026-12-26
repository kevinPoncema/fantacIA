import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OllamaUnreachableException,
  ProviderErrorException,
} from '../exceptions/ai-provider.exceptions';
import type {
  AiCompletionRequest,
  AiCompletionResult,
  AiHealthStatus,
  AiProviderAdapter,
  AiStreamChunk,
  AiUsageMetrics,
} from './ai-provider.interface';
import { parseOpenAiSseStream } from './openai-sse-stream.helper';

const DEFAULT_OLLAMA_BASE_URL = 'http://host.docker.internal:11434/v1';
const OLLAMA_CHAT_TIMEOUT_MS = 120_000;
const OLLAMA_HEALTH_TIMEOUT_MS = 5_000;
const LOCAL_COST_USD = '0.00000000';

interface OllamaCompletionChoice {
  message?: {
    content?: string | null;
  };
  finish_reason?: string | null;
}

interface OllamaCompletionResponse {
  model?: string;
  choices?: OllamaCompletionChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  } | null;
}

interface OllamaTagsResponse {
  models?: Array<{
    name?: string;
  }>;
}

@Injectable()
export class OllamaAdapter implements AiProviderAdapter {
  readonly provider = 'ollama' as const;

  private readonly normalizedBaseUrl: string;
  private readonly rootServerUrl: string;

  constructor(private readonly configService: ConfigService) {
    const rawBaseUrl =
      this.configService.get<string>('OLLAMA_BASE_URL') ??
      DEFAULT_OLLAMA_BASE_URL;
    this.normalizedBaseUrl = rawBaseUrl.replace(/\/+$/, '');
    this.rootServerUrl = this.normalizedBaseUrl.replace(/\/v1$/i, '');
  }

  async *streamChat(request: AiCompletionRequest): AsyncGenerator<AiStreamChunk> {
    const response = await this.sendChatRequest(request, true);
    if (!response.body) {
      throw new ProviderErrorException('Ollama returned an empty stream body');
    }

    yield* parseOpenAiSseStream({
      bodyStream: response.body,
      defaultProviderModelId: request.providerModelId,
      defaultCostUsd: LOCAL_COST_USD,
      abortSignal: request.abortSignal,
    });
  }

  async completeText(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const response = await this.sendChatRequest(request, false);
    const parsedResponse = (await response.json()) as OllamaCompletionResponse;
    return this.mapCompletionResult(parsedResponse, request.providerModelId);
  }

  async checkHealth(): Promise<AiHealthStatus> {
    const checkedAt = new Date().toISOString();
    const response = await this.executeHealthRequest();

    if (!response || !response.ok) {
      return this.buildUnreachableHealthStatus(checkedAt);
    }

    const tagsPayload = (await response.json()) as OllamaTagsResponse;
    return {
      provider: this.provider,
      isReachable: true,
      installedModelIds: this.extractInstalledModelIds(tagsPayload),
      checkedAt,
    };
  }

  private async sendChatRequest(
    request: AiCompletionRequest,
    shouldStream: boolean,
  ): Promise<Response> {
    const requestSignal = this.buildRequestSignal(request.abortSignal);
    const requestBody = this.buildRequestBody(request, shouldStream);
    const response = await this.executeChatHttpRequest(
      requestBody,
      requestSignal,
    );

    if (!response.ok) {
      throw new ProviderErrorException(
        `Ollama responded with HTTP ${response.status}`,
      );
    }

    return response;
  }

  private async executeChatHttpRequest(
    requestBody: Record<string, unknown>,
    requestSignal: AbortSignal,
  ): Promise<Response> {
    try {
      return await fetch(`${this.normalizedBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: requestSignal,
      });
    } catch {
      throw new OllamaUnreachableException();
    }
  }

  private async executeHealthRequest(): Promise<Response | null> {
    try {
      return await fetch(`${this.rootServerUrl}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(OLLAMA_HEALTH_TIMEOUT_MS),
      });
    } catch {
      return null;
    }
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
    const timeoutSignal = AbortSignal.timeout(OLLAMA_CHAT_TIMEOUT_MS);
    if (!callerAbortSignal) {
      return timeoutSignal;
    }
    return AbortSignal.any([callerAbortSignal, timeoutSignal]);
  }

  private mapCompletionResult(
    parsedResponse: OllamaCompletionResponse,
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
    parsedResponse: OllamaCompletionResponse,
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
      estimatedCostUsd: LOCAL_COST_USD,
    };
  }

  private extractInstalledModelIds(tagsPayload: OllamaTagsResponse): string[] {
    return (tagsPayload.models ?? [])
      .map((modelEntry) => modelEntry.name)
      .filter((modelName): modelName is string => typeof modelName === 'string');
  }

  private buildUnreachableHealthStatus(checkedAt: string): AiHealthStatus {
    return {
      provider: this.provider,
      isReachable: false,
      installedModelIds: [],
      checkedAt,
    };
  }
}
