import { DomainException } from '../../common/exceptions/domain.exception';
import { ProviderErrorException } from '../exceptions/ai-provider.exceptions';
import type { AiStreamChunk } from './ai-provider.interface';

interface OpenAiSseDeltaChoice {
  delta?: {
    content?: string | null;
  };
  finish_reason?: string | null;
}

interface OpenAiSseUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number | string;
}

interface OpenAiSsePayload {
  model?: string;
  choices?: OpenAiSseDeltaChoice[];
  usage?: OpenAiSseUsage | null;
}

interface ParseChunkContext {
  defaultProviderModelId: string;
  defaultCostUsd: string | null;
}

export interface ParseOpenAiSseOptions {
  bodyStream: ReadableStream<Uint8Array>;
  defaultProviderModelId: string;
  defaultCostUsd: string | null;
  abortSignal?: AbortSignal;
  chunkTimeoutMs?: number;
  firstTokenTimeoutMs?: number;
  createStreamError?: (caughtError: unknown) => DomainException;
}

export function formatCostUsd(
  rawCost: number | string | undefined,
  defaultCostUsd: string | null = null,
): string | null {
  if (typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost >= 0) {
    return rawCost.toFixed(8);
  }
  if (typeof rawCost === 'string') {
    const trimmed = rawCost.trim();
    if (trimmed.length > 0) {
      const parsedCost = Number(trimmed);
      if (Number.isFinite(parsedCost) && parsedCost >= 0) {
        return parsedCost.toFixed(8);
      }
    }
  }
  return defaultCostUsd;
}

function extractJsonPayload(trimmedLine: string): OpenAiSsePayload | null {
  if (trimmedLine.length === 0 || trimmedLine.startsWith(':')) {
    return null;
  }
  if (!trimmedLine.startsWith('data:')) {
    return null;
  }

  const rawPayload = trimmedLine.slice(5).trim();
  if (rawPayload.length === 0 || rawPayload === '[DONE]') {
    return null;
  }

  try {
    return JSON.parse(rawPayload) as OpenAiSsePayload;
  } catch {
    return null;
  }
}

function extractTokenChunk(payload: OpenAiSsePayload): AiStreamChunk | null {
  const tokenContent = payload.choices?.[0]?.delta?.content;
  if (typeof tokenContent !== 'string' || tokenContent.length === 0) {
    return null;
  }
  return { type: 'token', content: tokenContent };
}

function extractUsageChunk(
  payload: OpenAiSsePayload,
  context: ParseChunkContext,
): AiStreamChunk | null {
  if (!payload.usage) {
    return null;
  }

  return {
    type: 'usage',
    usage: {
      providerModelId: payload.model ?? context.defaultProviderModelId,
      promptTokens:
        typeof payload.usage.prompt_tokens === 'number'
          ? payload.usage.prompt_tokens
          : null,
      completionTokens:
        typeof payload.usage.completion_tokens === 'number'
          ? payload.usage.completion_tokens
          : null,
      estimatedCostUsd: formatCostUsd(
        payload.usage.cost,
        context.defaultCostUsd,
      ),
    },
  };
}

function extractDoneChunk(payload: OpenAiSsePayload): AiStreamChunk | null {
  const rawFinishReason = payload.choices?.[0]?.finish_reason;
  if (!rawFinishReason) {
    return null;
  }

  return {
    type: 'done',
    finishReason: rawFinishReason === 'stop' ? 'stop' : 'length',
  };
}

function parseSseLine(
  rawLine: string,
  context: ParseChunkContext,
): AiStreamChunk[] {
  const payload = extractJsonPayload(rawLine.trim());
  if (!payload) {
    return [];
  }

  const candidateChunks = [
    extractTokenChunk(payload),
    extractUsageChunk(payload, context),
    extractDoneChunk(payload),
  ];

  return candidateChunks.filter(
    (streamChunk): streamChunk is AiStreamChunk => streamChunk !== null,
  );
}

function splitBufferedLines(bufferedText: string): {
  completeLines: string[];
  remainingText: string;
} {
  const segments = bufferedText.split(/\r?\n/);
  const remainingText = segments.pop() ?? '';
  return { completeLines: segments, remainingText };
}

function parseLinesBatch(
  lines: string[],
  context: ParseChunkContext,
): AiStreamChunk[] {
  return lines.flatMap((rawLine) => parseSseLine(rawLine, context));
}

function buildFinalDoneChunk(abortSignal?: AbortSignal): AiStreamChunk {
  // Si el stream cerró sin finish_reason explícito, se marca como incompleto para ofrecer "Continuar".
  return {
    type: 'done',
    finishReason: abortSignal?.aborted ? 'aborted' : 'length',
  };
}

function resolveNextReadTimeoutMs(
  hasReceivedVisibleToken: boolean,
  firstTokenDeadlineMs: number | null,
  chunkTimeoutMs: number | undefined,
): number | undefined {
  if (!hasReceivedVisibleToken && firstTokenDeadlineMs !== null) {
    return firstTokenDeadlineMs - Date.now();
  }
  return chunkTimeoutMs;
}

function createTimeoutException(
  reason: string,
  createStreamError: ((caughtError: unknown) => DomainException) | undefined,
): DomainException {
  return createStreamError
    ? createStreamError(reason)
    : new ProviderErrorException(reason);
}

async function readChunkWithInactivityTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number | undefined,
  createStreamError: ((caughtError: unknown) => DomainException) | undefined,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (timeoutMs === undefined) {
    return reader.read();
  }
  if (timeoutMs <= 0) {
    await reader.cancel().catch(() => undefined);
    throw createTimeoutException(
      'AI stream first-token timeout',
      createStreamError,
    );
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      void reader.cancel().catch(() => undefined);
      reject(
        createTimeoutException(
          'AI stream inactivity timeout',
          createStreamError,
        ),
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([reader.read(), timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

function translateStreamError(
  caughtError: unknown,
  createStreamError?: (caughtError: unknown) => DomainException,
): DomainException {
  if (caughtError instanceof DomainException) {
    return caughtError;
  }
  if (createStreamError) {
    return createStreamError(caughtError);
  }
  return new ProviderErrorException('AI stream failed unexpectedly');
}

export async function* parseOpenAiSseStream(
  options: ParseOpenAiSseOptions,
): AsyncGenerator<AiStreamChunk> {
  const reader = options.bodyStream.getReader();
  const textDecoder = new TextDecoder('utf-8');
  const parseContext: ParseChunkContext = {
    defaultProviderModelId: options.defaultProviderModelId,
    defaultCostUsd: options.defaultCostUsd,
  };
  const firstTokenDeadlineMs =
    options.firstTokenTimeoutMs && options.firstTokenTimeoutMs > 0
      ? Date.now() + options.firstTokenTimeoutMs
      : null;

  let bufferedText = '';
  let hasEmittedDone = false;
  let hasReceivedVisibleToken = false;

  try {
    while (true) {
      if (options.abortSignal?.aborted) {
        await reader.cancel().catch(() => undefined);
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }

      const nextTimeoutMs = resolveNextReadTimeoutMs(
        hasReceivedVisibleToken,
        firstTokenDeadlineMs,
        options.chunkTimeoutMs,
      );
      const readResult = await readChunkWithInactivityTimeout(
        reader,
        nextTimeoutMs,
        options.createStreamError,
      );
      if (readResult.done) {
        break;
      }

      bufferedText += textDecoder.decode(readResult.value, { stream: true });
      const { completeLines, remainingText } = splitBufferedLines(bufferedText);
      bufferedText = remainingText;

      const parsedChunks = parseLinesBatch(completeLines, parseContext);
      // Solo un token visible desactiva el reloj de TTFT; keep-alives o razonamiento oculto no lo reinician.
      hasReceivedVisibleToken =
        hasReceivedVisibleToken ||
        parsedChunks.some((streamChunk) => streamChunk.type === 'token');
      hasEmittedDone =
        hasEmittedDone ||
        parsedChunks.some((streamChunk) => streamChunk.type === 'done');

      yield* parsedChunks;
    }

    bufferedText += textDecoder.decode();
    const { completeLines, remainingText } = splitBufferedLines(bufferedText);
    const trailingChunks = [
      ...parseLinesBatch(completeLines, parseContext),
      ...parseSseLine(remainingText, parseContext),
    ];
    hasEmittedDone =
      hasEmittedDone ||
      trailingChunks.some((streamChunk) => streamChunk.type === 'done');

    yield* trailingChunks;

    if (!hasEmittedDone) {
      yield buildFinalDoneChunk(options.abortSignal);
    }
  } catch (caughtError: unknown) {
    if (options.abortSignal?.aborted) {
      await reader.cancel().catch(() => undefined);
      yield { type: 'done', finishReason: 'aborted' };
      return;
    }
    throw translateStreamError(caughtError, options.createStreamError);
  } finally {
    reader.releaseLock();
  }
}
