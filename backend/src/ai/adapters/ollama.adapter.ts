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
} from './ai-provider.interface';
import { parseOpenAiSseStream } from './openai-sse-stream.helper';

const DEFAULT_OLLAMA_BASE_URL = 'http://host.docker.internal:11434/v1';
const OLLAMA_CHAT_TIMEOUT_MS = 120_000;
const OLLAMA_HEALTH_TIMEOUT_MS = 5_000;
const LOCAL_COST_USD = '0.00000000';

interface OllamaCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
    };
    finish_reason?: string | null;
  }>;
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
    const primaryChoice = parsedResponse.choices?.[0];

    return {
      content: primaryChoice?.message?.content ?? '',
      usage: {
        providerModelId: parsedResponse.model ?? request.providerModelId,
        promptTokens:
          typeof parsedResponse.usage?.prompt_tokens === 'number'
            ? parsedResponse.usage.prompt_tokens
            : null,
        completionTokens:
          typeof parsedResponse.usage?.completion_tokens === 'number'
            ? parsedResponse.usage.completion_tokens
            : null,
        estimatedCostUsd: LOCAL_COST_USD,
      },
      finishReason: primaryChoice?.finish_reason === 'length' ? 'length' : 'stop',
    };
  }

  async checkHealth(): Promise<AiHealthStatus> {
    const checkedAt = new Date().toISOString();

    try {
      const response = await fetch(`${this.rootServerUrl}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(OLLAMA_HEALTH_TIMEOUT_MS),
      });

      if (!response.ok) {
        return {
          provider: this.provider,
          isReachable: false,
          installedModelIds: [],
          checkedAt,
        };
      }

      const tagsPayload = (await response.json()) as OllamaTagsResponse;
      const installedModelIds = (tagsPayload.models ?? [])
        .map((modelEntry) => modelEntry.name)
        .filter((modelName): modelName is string => typeof modelName === 'string');

      return {
        provider: this.provider,
        isReachable: true,
        installedModelIds,
        checkedAt,
      };
    } catch {
      return {
        provider: this.provider,
        isReachable: false,
        installedModelIds: [],
        checkedAt,
      };
    }
  }

  private async sendChatRequest(
    request: AiCompletionRequest,
    shouldStream: boolean,
  ): Promise<Response> {
    const requestSignal = this.buildRequestSignal(request.abortSignal);
    const requestBody = this.buildRequestBody(request, shouldStream);

    let response: Response;
    try {
      response = await fetch(`${this.normalizedBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal: requestSignal,
      });
    } catch {
      throw new OllamaUnreachableException();
    }

    if (!response.ok) {
      throw new ProviderErrorException(`Ollama responded with HTTP ${response.status}`);
    }

    return response;
  }

  private buildRequestBody(
    request: AiCompletionRequest,
    shouldStream: boolean,
  ): Record<string, unknown> {
    const requestBody: Record<string, unknown> = {
      model: request.providerModelId,
      messages: request.messages,
      max_tokens: request.maxOutputTokens,
      stream: shouldStream,
    };

    if (shouldStream) {
      requestBody.stream_options = { include_usage: true };
    }
    if (request.temperature !== undefined) {
      requestBody.temperature = request.temperature;
    }
    if (request.responseFormatJson) {
      requestBody.response_format = { type: 'json_object' };
    }

    return requestBody;
  }

  private buildRequestSignal(callerAbortSignal?: AbortSignal): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(OLLAMA_CHAT_TIMEOUT_MS);
    if (!callerAbortSignal) {
      return timeoutSignal;
    }
    return AbortSignal.any([callerAbortSignal, timeoutSignal]);
  }
}
