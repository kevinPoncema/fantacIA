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
}

export function formatCostUsd(
  rawCost: number | string | undefined,
  defaultCostUsd: string | null = null,
): string | null {
  if (typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost >= 0) {
    return rawCost.toFixed(8);
  }
  if (typeof rawCost === 'string' && /^\d+(\.\d+)?$/.test(rawCost.trim())) {
    return Number(rawCost.trim()).toFixed(8);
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
    finishReason: rawFinishReason === 'length' ? 'length' : 'stop',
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
  return {
    type: 'done',
    finishReason: abortSignal?.aborted ? 'aborted' : 'stop',
  };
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

  let bufferedText = '';
  let hasEmittedDone = false;

  try {
    while (true) {
      if (options.abortSignal?.aborted) {
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }

      const readResult = await reader.read();
      if (readResult.done) {
        break;
      }

      bufferedText += textDecoder.decode(readResult.value, { stream: true });
      const { completeLines, remainingText } = splitBufferedLines(bufferedText);
      bufferedText = remainingText;

      const parsedChunks = parseLinesBatch(completeLines, parseContext);
      hasEmittedDone =
        hasEmittedDone ||
        parsedChunks.some((streamChunk) => streamChunk.type === 'done');

      yield* parsedChunks;
    }

    const trailingChunks = parseSseLine(bufferedText, parseContext);
    hasEmittedDone =
      hasEmittedDone ||
      trailingChunks.some((streamChunk) => streamChunk.type === 'done');

    yield* trailingChunks;

    if (!hasEmittedDone) {
      yield buildFinalDoneChunk(options.abortSignal);
    }
  } catch (caughtError: unknown) {
    if (options.abortSignal?.aborted) {
      yield { type: 'done', finishReason: 'aborted' };
      return;
    }
    throw caughtError;
  } finally {
    reader.releaseLock();
  }
}
