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
  AiGeneratedImageResult,
  AiImageGenerationRequest,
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
import { OPENROUTER_MODELS_CATALOG } from '../catalogs/openrouter-models.catalog';
import type { AiModelCatalogEntry } from '../catalogs/ai-provider.types';
import {
  buildFreeOpenRouterCatalogEntries,
  type OpenRouterRawModelEntry,
} from './openrouter-free-models.helper';
import {
  formatCostUsd,
  parseOpenAiSseStream,
} from './openai-sse-stream.helper';

const OPENROUTER_COMPLETIONS_URL =
  'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const OPENROUTER_IMAGES_URL = 'https://openrouter.ai/api/v1/images';
const OPENROUTER_CONNECT_TIMEOUT_MS = 40_000;
const OPENROUTER_FIRST_TOKEN_TIMEOUT_MS = 40_000;
const OPENROUTER_CHUNK_TIMEOUT_MS = 30_000;
const OPENROUTER_MODELS_TIMEOUT_MS = 8_000;
const OPENROUTER_IMAGE_TIMEOUT_MS = 90_000;

const HTTP_ERROR_FACTORIES: ReadonlyMap<number, () => DomainException> =
  new Map([
    [401, () => new ProviderAuthFailedException()],
    [403, () => new ProviderAuthFailedException()],
    [402, () => new InsufficientCreditsException()],
    [429, () => new RateLimitedException()],
  ]);

interface OpenRouterModelsListResponse {
  data?: OpenRouterRawModelEntry[];
}

interface OpenRouterImageResponse {
  model?: string;
  data?: Array<{
    b64_json?: string;
    mime_type?: string;
  }>;
  usage?: {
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
      throw new ProviderErrorException('OpenRouter returned an empty stream body');
    }

    yield* parseOpenAiSseStream({
      bodyStream: response.body,
      defaultProviderModelId: request.providerModelId,
      defaultCostUsd: null,
      abortSignal: request.abortSignal,
      firstTokenTimeoutMs: OPENROUTER_FIRST_TOKEN_TIMEOUT_MS,
      chunkTimeoutMs: OPENROUTER_CHUNK_TIMEOUT_MS,
      createStreamError: () =>
        new ProviderErrorException('OpenRouter stream interrupted or timed out'),
    });
  }

  async completeText(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const response = await this.sendChatRequest(request, false);
    const parsedResponse =
      await parseJsonResponse<OpenAiCompatibleCompletionResponse>(
        response,
        'OpenRouter completion',
      );
    return mapOpenAiCompletionResult(
      parsedResponse,
      request.providerModelId,
      null,
    );
  }

  async generateImage(
    request: AiImageGenerationRequest,
  ): Promise<AiGeneratedImageResult> {
    const decryptedApiKey = this.assertDecryptedApiKey(request.decryptedApiKey);
    const requestHeaders = this.buildHeaders(decryptedApiKey);
    const requestBody = this.buildImageRequestBody(request);

    const response = await this.executeHttpRequest(
      OPENROUTER_IMAGES_URL,
      requestHeaders,
      requestBody,
      OPENROUTER_IMAGE_TIMEOUT_MS,
      request.abortSignal,
    );

    if (!response.ok) {
      this.throwMappedHttpError(response.status);
    }

    const parsedResponse = await parseJsonResponse<OpenRouterImageResponse>(
      response,
      'OpenRouter image generation',
    );
    return this.mapGeneratedImageResult(parsedResponse, request.providerModelId);
  }

  async fetchFreeChatModels(
    abortSignal?: AbortSignal,
  ): Promise<AiModelCatalogEntry[]> {
    const response = await this.executeGetModelsRequest(abortSignal);
    if (!response.ok) {
      this.throwMappedHttpError(response.status);
    }

    const parsedResponse = await parseJsonResponse<OpenRouterModelsListResponse>(
      response,
      'OpenRouter models catalog',
    );
    const rawModels = Array.isArray(parsedResponse.data)
      ? parsedResponse.data
      : [];
    return buildFreeOpenRouterCatalogEntries(
      rawModels,
      OPENROUTER_MODELS_CATALOG,
    );
  }

  private async executeGetModelsRequest(
    callerAbortSignal?: AbortSignal,
  ): Promise<Response> {
    try {
      return await fetchWithConnectTimeout(
        OPENROUTER_MODELS_URL,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
        },
        OPENROUTER_MODELS_TIMEOUT_MS,
        callerAbortSignal,
      );
    } catch {
      throw new ProviderErrorException(
        'OpenRouter models catalog request failed',
      );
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
    const decryptedApiKey = this.assertDecryptedApiKey(request.decryptedApiKey);
    const requestHeaders = this.buildHeaders(decryptedApiKey);
    const requestBody = buildOpenAiChatRequestBody(request, shouldStream, {
      reasoning: { enabled: false },
    });

    const response = await this.executeHttpRequest(
      OPENROUTER_COMPLETIONS_URL,
      requestHeaders,
      requestBody,
      OPENROUTER_CONNECT_TIMEOUT_MS,
      request.abortSignal,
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
    targetUrl: string,
    requestHeaders: Record<string, string>,
    requestBody: Record<string, unknown>,
    connectTimeoutMs: number,
    callerAbortSignal?: AbortSignal,
  ): Promise<Response> {
    try {
      return await fetchWithConnectTimeout(
        targetUrl,
        {
          method: 'POST',
          headers: requestHeaders,
          body: JSON.stringify(requestBody),
        },
        connectTimeoutMs,
        callerAbortSignal,
      );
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

  private buildImageRequestBody(
    request: AiImageGenerationRequest,
  ): Record<string, unknown> {
    return {
      model: request.providerModelId,
      prompt: request.prompt,
      response_format: 'b64_json',
      ...(request.referenceImageBase64
        ? { input_references: [request.referenceImageBase64] }
        : {}),
    };
  }

  private mapGeneratedImageResult(
    parsedResponse: OpenRouterImageResponse,
    defaultProviderModelId: string,
  ): AiGeneratedImageResult {
    const primaryImage = parsedResponse.data?.[0];
    const encodedImage = primaryImage?.b64_json?.trim() ?? '';
    if (encodedImage.length === 0) {
      throw new ProviderErrorException(
        'OpenRouter image response did not include base64 image data',
      );
    }

    const decodedImage = this.decodeImagePayload(
      encodedImage,
      primaryImage?.mime_type,
    );

    return {
      imageBytes: decodedImage.imageBytes,
      mimeType: decodedImage.mimeType,
      providerModelId: parsedResponse.model ?? defaultProviderModelId,
      estimatedCostUsd: formatCostUsd(parsedResponse.usage?.cost),
    };
  }

  private decodeImagePayload(
    encodedImage: string,
    declaredMimeType: string | undefined,
  ): { imageBytes: Buffer; mimeType: string } {
    const dataUrlMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(
      encodedImage,
    );
    if (dataUrlMatch) {
      return {
        mimeType: dataUrlMatch[1],
        imageBytes: Buffer.from(dataUrlMatch[2], 'base64'),
      };
    }

    return {
      mimeType: declaredMimeType ?? 'image/png',
      imageBytes: Buffer.from(encodedImage, 'base64'),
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
