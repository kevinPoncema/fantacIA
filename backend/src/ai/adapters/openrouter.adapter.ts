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
  AiUsageMetrics,
} from './ai-provider.interface';
import {
  formatCostUsd,
  parseOpenAiSseStream,
} from './openai-sse-stream.helper';

const OPENROUTER_COMPLETIONS_URL =
  'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_IMAGES_URL = 'https://openrouter.ai/api/v1/images';
const OPENROUTER_TIMEOUT_MS = 60_000;
const OPENROUTER_IMAGE_TIMEOUT_MS = 90_000;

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

  async generateImage(
    request: AiImageGenerationRequest,
  ): Promise<AiGeneratedImageResult> {
    const decryptedApiKey = this.assertDecryptedApiKey(request.decryptedApiKey);
    const requestSignal = this.buildRequestSignal(
      request.abortSignal,
      OPENROUTER_IMAGE_TIMEOUT_MS,
    );
    const requestHeaders = this.buildHeaders(decryptedApiKey);
    const requestBody = this.buildImageRequestBody(request);

    const response = await this.executeHttpRequest(
      OPENROUTER_IMAGES_URL,
      requestHeaders,
      requestBody,
      requestSignal,
    );

    if (!response.ok) {
      this.throwMappedHttpError(response.status);
    }

    const parsedResponse = (await response.json()) as OpenRouterImageResponse;
    return this.mapGeneratedImageResult(parsedResponse, request.providerModelId);
  }

  private async sendChatRequest(
    request: AiCompletionRequest,
    shouldStream: boolean,
  ): Promise<Response> {
    const decryptedApiKey = this.assertDecryptedApiKey(request.decryptedApiKey);
    const requestSignal = this.buildRequestSignal(
      request.abortSignal,
      OPENROUTER_TIMEOUT_MS,
    );
    const requestHeaders = this.buildHeaders(decryptedApiKey);
    const requestBody = this.buildRequestBody(request, shouldStream);

    const response = await this.executeHttpRequest(
      OPENROUTER_COMPLETIONS_URL,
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
    targetUrl: string,
    requestHeaders: Record<string, string>,
    requestBody: Record<string, unknown>,
    requestSignal: AbortSignal,
  ): Promise<Response> {
    try {
      return await fetch(targetUrl, {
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

  private buildRequestSignal(
    callerAbortSignal: AbortSignal | undefined,
    timeoutMs: number,
  ): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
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
