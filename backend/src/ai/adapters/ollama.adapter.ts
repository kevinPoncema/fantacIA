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
import {
  buildOpenAiChatRequestBody,
  fetchWithConnectTimeout,
  mapOpenAiCompletionResult,
  parseJsonResponse,
  type OpenAiCompatibleCompletionResponse,
} from './openai-compatible.helper';
import { parseOpenAiSseStream } from './openai-sse-stream.helper';

const DEFAULT_OLLAMA_BASE_URL = 'http://host.docker.internal:11434/v1';
const OLLAMA_CONNECT_TIMEOUT_MS = 120_000;
const OLLAMA_CHUNK_TIMEOUT_MS = 120_000;
const OLLAMA_HEALTH_TIMEOUT_MS = 5_000;
const LOCAL_COST_USD = '0.00000000';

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
    if (request.abortSignal?.aborted) {
      yield { type: 'done', finishReason: 'aborted' };
      return;
    }

    const response = await this.sendChatRequestForStream(request);
    if (!response) {
      yield { type: 'done', finishReason: 'aborted' };
      return;
    }

    if (!response.body) {
      throw new ProviderErrorException('Ollama returned an empty stream body');
    }

    yield* parseOpenAiSseStream({
      bodyStream: response.body,
      defaultProviderModelId: request.providerModelId,
      defaultCostUsd: LOCAL_COST_USD,
      abortSignal: request.abortSignal,
      chunkTimeoutMs: OLLAMA_CHUNK_TIMEOUT_MS,
      createStreamError: () => new OllamaUnreachableException(),
    });
  }

  async completeText(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const response = await this.sendChatRequest(request, false);
    const parsedResponse =
      await parseJsonResponse<OpenAiCompatibleCompletionResponse>(
        response,
        'Ollama completion',
      );
    return mapOpenAiCompletionResult(
      parsedResponse,
      request.providerModelId,
      LOCAL_COST_USD,
    );
  }

  async checkHealth(): Promise<AiHealthStatus> {
    const checkedAt = new Date().toISOString();
    const response = await this.executeHealthRequest();

    if (!response || !response.ok) {
      return this.buildUnreachableHealthStatus(checkedAt);
    }

    try {
      const tagsPayload = (await response.json()) as OllamaTagsResponse;
      return {
        provider: this.provider,
        isReachable: true,
        installedModelIds: this.extractInstalledModelIds(tagsPayload),
        checkedAt,
      };
    } catch {
      return this.buildUnreachableHealthStatus(checkedAt);
    }
  }

  private async sendChatRequestForStream(
    request: AiCompletionRequest,
  ): Promise<Response | null> {
    try {
      return await this.sendChatRequest(request, true);
    } catch (caughtError: unknown) {
      if (request.abortSignal?.aborted) {
        return null;
      }
      throw caughtError;
    }
  }

  private async sendChatRequest(
    request: AiCompletionRequest,
    shouldStream: boolean,
  ): Promise<Response> {
    const requestBody = buildOpenAiChatRequestBody(request, shouldStream);
    const response = await this.executeChatHttpRequest(
      requestBody,
      request.abortSignal,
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
    callerAbortSignal?: AbortSignal,
  ): Promise<Response> {
    try {
      return await fetchWithConnectTimeout(
        `${this.normalizedBaseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        },
        OLLAMA_CONNECT_TIMEOUT_MS,
        callerAbortSignal,
      );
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
