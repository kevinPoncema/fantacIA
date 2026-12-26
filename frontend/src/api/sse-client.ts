import type {
  SseDoneEvent,
  SseErrorEvent,
  SseGameStateUpdatedEvent,
  SseStatusEvent,
  SseTokenEvent,
  SseUsageEvent,
} from '@/types/api.types';
import {
  ApiClientError,
  getAccessToken,
  refreshAccessTokenSilently,
} from './http-client';

export interface SseStreamCallbacks {
  onStatus?: (payload: SseStatusEvent) => void;
  onToken?: (payload: SseTokenEvent) => void;
  onUsage?: (payload: SseUsageEvent) => void;
  onGameStateUpdated?: (payload: SseGameStateUpdatedEvent) => void;
  onDone?: (payload: SseDoneEvent) => void;
  onError?: (payload: SseErrorEvent) => void;
}

function parseSseBlock(block: string): { event: string; rawData: string } | null {
  const lines = block.split(/\r?\n/);
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) {
      continue;
    }
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
      continue;
    }
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  return { event: eventName, rawData: dataLines.join('\n') };
}

function dispatchSseEvent(
  eventName: string,
  rawData: string,
  callbacks: SseStreamCallbacks,
): void {
  const parsedData = JSON.parse(rawData) as unknown;

  switch (eventName) {
    case 'status':
      callbacks.onStatus?.(parsedData as SseStatusEvent);
      break;
    case 'token':
      callbacks.onToken?.(parsedData as SseTokenEvent);
      break;
    case 'usage':
      callbacks.onUsage?.(parsedData as SseUsageEvent);
      break;
    case 'game_state_updated':
      callbacks.onGameStateUpdated?.(parsedData as SseGameStateUpdatedEvent);
      break;
    case 'done':
      callbacks.onDone?.(parsedData as SseDoneEvent);
      break;
    case 'error':
      callbacks.onError?.(parsedData as SseErrorEvent);
      break;
    default:
      break;
  }
}

async function openPostStream(
  path: string,
  body: unknown,
  signal: AbortSignal,
  allowRetry: boolean,
): Promise<Response> {
  const accessToken = getAccessToken();
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(body ?? {}),
    signal,
  });

  if (response.status === 401 && allowRetry) {
    const refreshedToken = await refreshAccessTokenSilently();
    if (refreshedToken) {
      return openPostStream(path, body, signal, false);
    }
  }

  if (!response.ok) {
    let errorPayload: SseErrorEvent = {
      code: 'stream_open_failed',
      message: 'No fue posible iniciar la transmisión.',
      retryable: response.status >= 500,
    };
    try {
      const json = (await response.json()) as {
        error?: { code: string; message: string; retryable: boolean };
      };
      if (json.error) {
        errorPayload = {
          code: json.error.code,
          message: json.error.message,
          retryable: json.error.retryable,
        };
      }
    } catch {
      // Keep fallback message
    }
    throw new ApiClientError(response.status, errorPayload);
  }

  return response;
}

export async function consumePostSseStream(
  path: string,
  body: unknown,
  signal: AbortSignal,
  callbacks: SseStreamCallbacks,
): Promise<void> {
  const response = await openPostStream(path, body, signal, true);
  if (!response.body) {
    throw new ApiClientError(502, {
      code: 'empty_stream_body',
      message: 'El servidor no devolvió un flujo válido.',
      retryable: true,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';

      for (const block of blocks) {
        const parsed = parseSseBlock(block);
        if (parsed) {
          dispatchSseEvent(parsed.event, parsed.rawData, callbacks);
        }
      }
    }

    if (buffer.trim().length > 0) {
      const parsed = parseSseBlock(buffer);
      if (parsed) {
        dispatchSseEvent(parsed.event, parsed.rawData, callbacks);
      }
    }
  } finally {
    reader.releaseLock();
  }
}
