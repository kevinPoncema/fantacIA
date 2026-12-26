import { ProviderErrorException } from '../exceptions/ai-provider.exceptions';
import type {
  AiCompletionRequest,
  AiCompletionResult,
  AiUsageMetrics,
} from './ai-provider.interface';
import { formatCostUsd } from './openai-sse-stream.helper';

export interface OpenAiCompatibleCompletionChoice {
  message?: {
    content?: string | null;
  };
  finish_reason?: string | null;
}

export interface OpenAiCompatibleCompletionResponse {
  model?: string;
  choices?: OpenAiCompatibleCompletionChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number | string;
  } | null;
}

export function buildOpenAiChatRequestBody(
  request: AiCompletionRequest,
  shouldStream: boolean,
  extraFields: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    model: request.providerModelId,
    messages: request.messages,
    max_tokens: request.maxOutputTokens,
    stream: shouldStream,
    ...extraFields,
    ...(shouldStream ? { stream_options: { include_usage: true } } : {}),
    ...(request.temperature !== undefined
      ? { temperature: request.temperature }
      : {}),
    ...(request.responseFormatJson
      ? { response_format: { type: 'json_object' } }
      : {}),
  };
}

export function extractOpenAiUsageMetrics(
  parsedResponse: OpenAiCompatibleCompletionResponse,
  defaultProviderModelId: string,
  defaultCostUsd: string | null,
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
    estimatedCostUsd: formatCostUsd(rawUsage?.cost, defaultCostUsd),
  };
}

export function mapOpenAiCompletionResult(
  parsedResponse: OpenAiCompatibleCompletionResponse,
  defaultProviderModelId: string,
  defaultCostUsd: string | null,
): AiCompletionResult {
  const primaryChoice = parsedResponse.choices?.[0];

  return {
    content: primaryChoice?.message?.content ?? '',
    usage: extractOpenAiUsageMetrics(
      parsedResponse,
      defaultProviderModelId,
      defaultCostUsd,
    ),
    finishReason:
      primaryChoice?.finish_reason === 'length' ? 'length' : 'stop',
  };
}

export async function parseJsonResponse<T>(
  response: Response,
  errorContext: string,
): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ProviderErrorException(`${errorContext} returned invalid JSON`);
  }
}

export async function fetchWithConnectTimeout(
  targetUrl: string,
  init: Omit<RequestInit, 'signal'>,
  connectTimeoutMs: number,
  callerAbortSignal?: AbortSignal,
): Promise<Response> {
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => {
    timeoutController.abort();
  }, connectTimeoutMs);

  const combinedSignal = callerAbortSignal
    ? AbortSignal.any([callerAbortSignal, timeoutController.signal])
    : timeoutController.signal;

  try {
    return await fetch(targetUrl, {
      ...init,
      signal: combinedSignal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}
