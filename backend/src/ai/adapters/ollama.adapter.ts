import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InvalidOllamaModelNameException,
  OllamaModelNotFoundException,
  OllamaUnreachableException,
  ProviderErrorException,
} from '../exceptions/ai-provider.exceptions';
import { OLLAMA_MODEL_NAME_PATTERN } from '../dto/ollama-model.dto';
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
const OLLAMA_MANAGE_TIMEOUT_MS = 30_000;
const LOCAL_COST_USD = '0.00000000';

interface OllamaTagDetails {
  parameter_size?: string;
  quantization_level?: string;
  family?: string;
}

interface OllamaTagEntry {
  name?: string;
  size?: number;
  modified_at?: string;
  details?: OllamaTagDetails;
}

interface OllamaTagsResponse {
  models?: OllamaTagEntry[];
}

interface OllamaPsEntry {
  name?: string;
  size_vram?: number;
}

interface OllamaPsResponse {
  models?: OllamaPsEntry[];
}

interface OllamaPullLine {
  status?: string;
  digest?: string;
  total?: number;
  completed?: number;
  error?: string;
}

export interface OllamaInstalledModelDetails {
  modelName: string;
  sizeBytes: number;
  parameterSize: string | null;
  quantizationLevel: string | null;
  family: string | null;
  modifiedAt: string | null;
  isLoaded: boolean;
  sizeVramBytes: number;
}

export interface OllamaInstalledModelsView {
  provider: 'ollama';
  isReachable: boolean;
  checkedAt: string;
  models: OllamaInstalledModelDetails[];
}

export interface OllamaPullProgressChunk {
  status: string;
  digest: string | null;
  totalBytes: number | null;
  completedBytes: number | null;
  percent: number | null;
  isDone: boolean;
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

  async listInstalledModelsDetails(): Promise<OllamaInstalledModelsView> {
    const checkedAt = new Date().toISOString();
    const [tagsResponse, psResponse] = await Promise.all([
      this.executeHealthRequest(),
      this.executePsRequest(),
    ]);

    if (!tagsResponse || !tagsResponse.ok) {
      return {
        provider: this.provider,
        isReachable: false,
        checkedAt,
        models: [],
      };
    }

    try {
      const tagsPayload = (await tagsResponse.json()) as OllamaTagsResponse;
      const loadedModelsMap = await this.parseLoadedModelsMap(psResponse);
      const models = this.mapInstalledModelEntries(tagsPayload, loadedModelsMap);

      return {
        provider: this.provider,
        isReachable: true,
        checkedAt,
        models,
      };
    } catch {
      return {
        provider: this.provider,
        isReachable: false,
        checkedAt,
        models: [],
      };
    }
  }

  async *pullModelStream(
    rawModelName: string,
    abortSignal?: AbortSignal,
  ): AsyncGenerator<OllamaPullProgressChunk> {
    const modelName = this.assertValidModelName(rawModelName);
    const response = await this.executePullRequest(modelName, abortSignal);

    if (!response.body) {
      throw new ProviderErrorException('Ollama pull returned an empty body');
    }

    yield* this.readOllamaPullNdjson(response.body, abortSignal);
  }

  async unloadModel(rawModelName: string): Promise<void> {
    const modelName = this.assertValidModelName(rawModelName);
    let response: Response;
    try {
      response = await fetch(`${this.rootServerUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName, keep_alive: 0 }),
        signal: AbortSignal.timeout(OLLAMA_MANAGE_TIMEOUT_MS),
      });
    } catch {
      throw new OllamaUnreachableException();
    }

    if (response.status === 404) {
      throw new OllamaModelNotFoundException();
    }
    if (!response.ok) {
      throw new ProviderErrorException(
        `Ollama unload responded with HTTP ${response.status}`,
      );
    }
  }

  async deleteModel(rawModelName: string): Promise<void> {
    const modelName = this.assertValidModelName(rawModelName);
    let response: Response;
    try {
      response = await fetch(`${this.rootServerUrl}/api/delete`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modelName }),
        signal: AbortSignal.timeout(OLLAMA_MANAGE_TIMEOUT_MS),
      });
    } catch {
      throw new OllamaUnreachableException();
    }

    if (response.status === 404) {
      throw new OllamaModelNotFoundException();
    }
    if (!response.ok) {
      throw new ProviderErrorException(
        `Ollama delete responded with HTTP ${response.status}`,
      );
    }
  }

  private assertValidModelName(rawModelName: string): string {
    const trimmed = rawModelName.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > 120 ||
      !OLLAMA_MODEL_NAME_PATTERN.test(trimmed)
    ) {
      throw new InvalidOllamaModelNameException();
    }
    return trimmed;
  }

  private async executePsRequest(): Promise<Response | null> {
    try {
      return await fetch(`${this.rootServerUrl}/api/ps`, {
        method: 'GET',
        signal: AbortSignal.timeout(OLLAMA_HEALTH_TIMEOUT_MS),
      });
    } catch {
      return null;
    }
  }

  private async parseLoadedModelsMap(
    psResponse: Response | null,
  ): Promise<Map<string, number>> {
    const loadedMap = new Map<string, number>();
    if (!psResponse || !psResponse.ok) {
      return loadedMap;
    }
    try {
      const psPayload = (await psResponse.json()) as OllamaPsResponse;
      for (const entry of psPayload.models ?? []) {
        if (typeof entry.name === 'string') {
          loadedMap.set(entry.name, entry.size_vram ?? 0);
        }
      }
    } catch {
      return loadedMap;
    }
    return loadedMap;
  }

  private mapInstalledModelEntries(
    tagsPayload: OllamaTagsResponse,
    loadedModelsMap: Map<string, number>,
  ): OllamaInstalledModelDetails[] {
    return (tagsPayload.models ?? [])
      .filter((entry): entry is OllamaTagEntry & { name: string } =>
        typeof entry.name === 'string',
      )
      .map((entry) => ({
        modelName: entry.name,
        sizeBytes: typeof entry.size === 'number' ? entry.size : 0,
        parameterSize: entry.details?.parameter_size ?? null,
        quantizationLevel: entry.details?.quantization_level ?? null,
        family: entry.details?.family ?? null,
        modifiedAt: entry.modified_at ?? null,
        isLoaded: loadedModelsMap.has(entry.name),
        sizeVramBytes: loadedModelsMap.get(entry.name) ?? 0,
      }))
      .sort((left, right) => left.modelName.localeCompare(right.modelName));
  }

  private async executePullRequest(
    modelName: string,
    abortSignal?: AbortSignal,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${this.rootServerUrl}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modelName, stream: true }),
        signal: abortSignal,
      });
    } catch {
      if (abortSignal?.aborted) {
        throw new ProviderErrorException('Ollama pull cancelled');
      }
      throw new OllamaUnreachableException();
    }

    if (response.status === 404) {
      throw new OllamaModelNotFoundException();
    }
    if (!response.ok) {
      throw new ProviderErrorException(
        `Ollama pull responded with HTTP ${response.status}`,
      );
    }
    return response;
  }

  private async *readOllamaPullNdjson(
    bodyStream: ReadableStream<Uint8Array>,
    abortSignal?: AbortSignal,
  ): AsyncGenerator<OllamaPullProgressChunk> {
    const reader = bodyStream.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (!abortSignal?.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIndex = buffer.indexOf('\n');
        while (newlineIndex !== -1) {
          const line = buffer.slice(0, newlineIndex).trim();
          buffer = buffer.slice(newlineIndex + 1);
          const parsedChunk = this.parseOllamaPullLine(line);
          if (parsedChunk) {
            yield parsedChunk;
          }
          newlineIndex = buffer.indexOf('\n');
        }
      }

      const trailingLine = buffer.trim();
      const trailingChunk = this.parseOllamaPullLine(trailingLine);
      if (trailingChunk) {
        yield trailingChunk;
      }
    } finally {
      reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  private parseOllamaPullLine(line: string): OllamaPullProgressChunk | null {
    if (!line) return null;
    let payload: OllamaPullLine;
    try {
      payload = JSON.parse(line) as OllamaPullLine;
    } catch {
      return null;
    }

    if (payload.error) {
      throw new ProviderErrorException(`Ollama pull error: ${payload.error}`);
    }

    const totalBytes =
      typeof payload.total === 'number' && payload.total > 0
        ? payload.total
        : null;
    const completedBytes =
      typeof payload.completed === 'number' ? payload.completed : null;
    const percent =
      totalBytes !== null && completedBytes !== null
        ? Math.min(100, Math.round((completedBytes / totalBytes) * 100))
        : null;
    const statusText = payload.status ?? 'downloading';

    return {
      status: statusText,
      digest: payload.digest ?? null,
      totalBytes,
      completedBytes,
      percent,
      isDone: statusText === 'success',
    };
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
    // Desactiva el pensamiento oculto en modelos locales (p. ej. qwen3.5) para evitar TTFT largo sin tokens visibles.
    const requestBody = buildOpenAiChatRequestBody(request, shouldStream, {
      think: false,
    });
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
