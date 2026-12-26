import type { Response } from 'express';
import type { SseStreamEvent } from './sse-events.types';

const SSE_PING_INTERVAL_MS = 15_000;

export interface SseStreamSession {
  abortSignal: AbortSignal;
  sendEvent: (streamEvent: SseStreamEvent) => void;
  close: () => void;
}

export function openSseStreamSession(response: Response): SseStreamSession {
  response.status(200);
  response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  response.setHeader('Cache-Control', 'no-cache, no-transform');
  response.setHeader('Connection', 'keep-alive');
  response.setHeader('X-Accel-Buffering', 'no');
  response.flushHeaders();

  const abortController = new AbortController();
  let isClosed = false;

  const handleDisconnect = (): void => {
    if (!response.writableEnded) {
      abortController.abort();
    }
  };

  response.on('close', handleDisconnect);

  const pingIntervalId = setInterval(() => {
    if (!isClosed && !response.writableEnded) {
      response.write(': ping\n\n');
    }
  }, SSE_PING_INTERVAL_MS);

  const sendEvent = (streamEvent: SseStreamEvent): void => {
    if (isClosed || response.writableEnded) {
      return;
    }
    response.write(
      `event: ${streamEvent.event}\ndata: ${JSON.stringify(streamEvent.payload)}\n\n`,
    );
  };

  const close = (): void => {
    if (isClosed) {
      return;
    }
    isClosed = true;
    clearInterval(pingIntervalId);
    response.off('close', handleDisconnect);
    if (!response.writableEnded) {
      response.end();
    }
  };

  return {
    abortSignal: abortController.signal,
    sendEvent,
    close,
  };
}
