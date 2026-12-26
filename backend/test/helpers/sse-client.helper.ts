export interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

export interface SseRequestOptions {
  url: string;
  accessToken: string;
  body?: Record<string, unknown>;
  abortAfterTokens?: number;
  externalAbortController?: AbortController;
}

export interface SseResponseResult {
  status: number;
  headers: Headers;
  events: ParsedSseEvent[];
  aborted: boolean;
  rawErrorBody?: Record<string, unknown>;
}

function parseSseEventBlock(block: string): ParsedSseEvent | null {
  const lines = block
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith(':'));

  if (lines.length === 0) {
    return null;
  }

  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  const parsedData = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
  return { event: eventName, data: parsedData };
}

export async function consumeSsePostStream(
  options: SseRequestOptions,
): Promise<SseResponseResult> {
  const abortController = options.externalAbortController ?? new AbortController();
  const events: ParsedSseEvent[] = [];
  let tokenCount = 0;
  let aborted = false;

  let response: Response;
  try {
    response = await fetch(options.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${options.accessToken}`,
      },
      body: JSON.stringify(options.body ?? {}),
      signal: abortController.signal,
    });
  } catch (caughtError: unknown) {
    if (abortController.signal.aborted) {
      return {
        status: 0,
        headers: new Headers(),
        events,
        aborted: true,
      };
    }
    throw caughtError;
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok || !contentType.includes('text/event-stream')) {
    let rawErrorBody: Record<string, unknown> | undefined;
    try {
      rawErrorBody = (await response.json()) as Record<string, unknown>;
    } catch {
      rawErrorBody = undefined;
    }
    return {
      status: response.status,
      headers: response.headers,
      events,
      aborted: false,
      rawErrorBody,
    };
  }

  if (!response.body) {
    return {
      status: response.status,
      headers: response.headers,
      events,
      aborted: false,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const readResult = await reader.read();
      if (readResult.done) {
        break;
      }

      buffer += decoder.decode(readResult.value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';

      for (const block of blocks) {
        const parsed = parseSseEventBlock(block);
        if (!parsed) {
          continue;
        }
        events.push(parsed);
        if (parsed.event === 'token') {
          tokenCount += 1;
          if (
            options.abortAfterTokens !== undefined &&
            tokenCount >= options.abortAfterTokens
          ) {
            aborted = true;
            abortController.abort();
            await reader.cancel().catch(() => undefined);
            return {
              status: response.status,
              headers: response.headers,
              events,
              aborted,
            };
          }
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      const trailingEvent = parseSseEventBlock(buffer);
      if (trailingEvent) {
        events.push(trailingEvent);
      }
    }
  } catch (caughtError: unknown) {
    if (abortController.signal.aborted) {
      aborted = true;
    } else {
      throw caughtError;
    }
  } finally {
    reader.releaseLock();
  }

  return {
    status: response.status,
    headers: response.headers,
    events,
    aborted,
  };
}
