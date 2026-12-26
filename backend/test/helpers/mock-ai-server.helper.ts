import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedAiRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  parsedBody: Record<string, unknown> | null;
}

export interface ProgrammedSseChunk {
  payload: string | Buffer;
  delayMs?: number;
}

export type ProgrammedAiResponse =
  | {
      kind: 'sse';
      chunks: ProgrammedSseChunk[];
      keepOpenMs?: number;
    }
  | {
      kind: 'json';
      statusCode?: number;
      body: Record<string, unknown>;
      delayMs?: number;
    }
  | {
      kind: 'raw';
      statusCode: number;
      contentType: string;
      body: string;
      delayMs?: number;
    }
  | {
      kind: 'hang';
    };

export interface MockOllamaHealthConfig {
  isReachable: boolean;
  statusCode?: number;
  installedModelIds?: string[];
  rawHtmlBody?: string;
}

export class MockAiServer {
  private server: Server | null = null;
  private baseUrl = '';
  private readonly responseQueue: ProgrammedAiResponse[] = [];
  private readonly recordedRequests: RecordedAiRequest[] = [];
  private readonly openHangResponses = new Set<ServerResponse>();
  private healthConfig: MockOllamaHealthConfig = {
    isReachable: true,
    installedModelIds: ['qwen3.5:9b'],
  };
  private originalFetch: typeof fetch | null = null;

  async start(): Promise<void> {
    if (this.server) {
      return;
    }

    this.server = createServer((request, response) => {
      void this.handleRequest(request, response);
    });

    await new Promise<void>((resolve) => {
      this.server?.listen(0, '127.0.0.1', () => resolve());
    });

    const address = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${address.port}`;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getOllamaV1BaseUrl(): string {
    return `${this.baseUrl}/v1`;
  }

  installOpenRouterFetchProxy(): void {
    if (this.originalFetch) {
      return;
    }
    const boundOriginalFetch = global.fetch.bind(global);
    this.originalFetch = boundOriginalFetch;

    global.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const targetUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (targetUrl.startsWith('https://openrouter.ai/')) {
        const rewrittenUrl = targetUrl.replace(
          'https://openrouter.ai',
          this.baseUrl,
        );
        return boundOriginalFetch(rewrittenUrl, init);
      }

      return boundOriginalFetch(input, init);
    }) as typeof fetch;
  }

  restoreFetchProxy(): void {
    if (this.originalFetch) {
      global.fetch = this.originalFetch;
      this.originalFetch = null;
    }
  }

  reset(): void {
    this.responseQueue.length = 0;
    this.recordedRequests.length = 0;
    this.healthConfig = {
      isReachable: true,
      installedModelIds: ['qwen3.5:9b'],
    };
    this.closePendingHangs();
  }

  getRecordedRequests(): RecordedAiRequest[] {
    return [...this.recordedRequests];
  }

  setOllamaHealth(config: MockOllamaHealthConfig): void {
    this.healthConfig = config;
  }

  enqueueSseChunks(chunks: ProgrammedSseChunk[], keepOpenMs?: number): void {
    this.responseQueue.push({ kind: 'sse', chunks, keepOpenMs });
  }

  enqueueSimpleSseTurn(options: {
    tokens: string[];
    finishReason?: 'stop' | 'length';
    model?: string;
    promptTokens?: number;
    completionTokens?: number;
    cost?: string | number;
    tokenDelayMs?: number;
    includeKeepAlive?: boolean;
  }): void {
    const chunks: ProgrammedSseChunk[] = [];
    if (options.includeKeepAlive) {
      chunks.push({ payload: ': OPENROUTER PROCESSING\n\n' });
    }
    for (const token of options.tokens) {
      chunks.push({
        payload: `data: ${JSON.stringify({ choices: [{ delta: { content: token } }] })}\n\n`,
        delayMs: options.tokenDelayMs,
      });
    }
    chunks.push({
      payload: `data: ${JSON.stringify({
        choices: [{ delta: {}, finish_reason: options.finishReason ?? 'stop' }],
      })}\n\n`,
    });
    if (
      options.promptTokens !== undefined ||
      options.completionTokens !== undefined ||
      options.cost !== undefined
    ) {
      chunks.push({
        payload: `data: ${JSON.stringify({
          model: options.model ?? 'xiaomi/mimo-v2.6-flash',
          usage: {
            prompt_tokens: options.promptTokens ?? 100,
            completion_tokens: options.completionTokens ?? 40,
            ...(options.cost !== undefined ? { cost: options.cost } : {}),
          },
        })}\n\n`,
      });
    }
    chunks.push({ payload: 'data: [DONE]\n\n' });
    this.enqueueSseChunks(chunks);
  }

  enqueueJsonResponse(
    body: Record<string, unknown>,
    statusCode = 200,
    delayMs?: number,
  ): void {
    this.responseQueue.push({ kind: 'json', statusCode, body, delayMs });
  }

  enqueueCompletionJson(
    content: string,
    options?: {
      model?: string;
      promptTokens?: number;
      completionTokens?: number;
      cost?: number | string;
    },
  ): void {
    this.enqueueJsonResponse({
      model: options?.model ?? 'nvidia/nemotron-3.5-lightning',
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: {
        prompt_tokens: options?.promptTokens ?? 50,
        completion_tokens: options?.completionTokens ?? 20,
        ...(options?.cost !== undefined ? { cost: options.cost } : {}),
      },
    });
  }

  enqueueImageResponse(options: {
    b64Json: string;
    mimeType?: string;
    model?: string;
    cost?: number | string;
  }): void {
    this.enqueueJsonResponse({
      model: options.model ?? 'black-forest-labs/flux.2-pro',
      data: [
        {
          b64_json: options.b64Json,
          ...(options.mimeType ? { mime_type: options.mimeType } : {}),
        },
      ],
      usage: options.cost !== undefined ? { cost: options.cost } : undefined,
    });
  }

  enqueueErrorStatus(statusCode: number, message = 'Mock provider error'): void {
    this.responseQueue.push({
      kind: 'json',
      statusCode,
      body: { error: { message } },
    });
  }

  enqueueRawResponse(
    statusCode: number,
    contentType: string,
    body: string,
    delayMs?: number,
  ): void {
    this.responseQueue.push({ kind: 'raw', statusCode, contentType, body, delayMs });
  }

  enqueueHang(): void {
    this.responseQueue.push({ kind: 'hang' });
  }

  async close(): Promise<void> {
    this.restoreFetchProxy();
    this.closePendingHangs();
    if (!this.server) {
      return;
    }
    const serverToClose = this.server;
    this.server = null;
    await new Promise<void>((resolve, reject) => {
      serverToClose.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  private closePendingHangs(): void {
    for (const openResponse of this.openHangResponses) {
      if (!openResponse.writableEnded) {
        openResponse.destroy();
      }
    }
    this.openHangResponses.clear();
  }

  private async handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const requestUrl = request.url ?? '/';
    const rawBody = await this.readBody(request);
    let parsedBody: Record<string, unknown> | null = null;
    if (rawBody.trim().length > 0) {
      try {
        parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        parsedBody = null;
      }
    }

    this.recordedRequests.push({
      method: request.method ?? 'GET',
      url: requestUrl,
      headers: { ...request.headers },
      rawBody,
      parsedBody,
    });

    if (request.method === 'GET' && requestUrl.endsWith('/api/tags')) {
      this.handleOllamaHealth(response);
      return;
    }

    const programmed = this.responseQueue.shift();
    if (!programmed) {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({ error: 'No programmed response in MockAiServer queue' }),
      );
      return;
    }

    if (programmed.kind === 'hang') {
      this.openHangResponses.add(response);
      response.on('close', () => {
        this.openHangResponses.delete(response);
      });
      return;
    }

    if (programmed.kind === 'json') {
      if (programmed.delayMs) {
        await this.delay(programmed.delayMs);
      }
      if (!response.writableEnded && !response.destroyed) {
        response.writeHead(programmed.statusCode ?? 200, {
          'Content-Type': 'application/json',
        });
        response.end(JSON.stringify(programmed.body));
      }
      return;
    }

    if (programmed.kind === 'raw') {
      if (programmed.delayMs) {
        await this.delay(programmed.delayMs);
      }
      if (!response.writableEnded && !response.destroyed) {
        response.writeHead(programmed.statusCode, {
          'Content-Type': programmed.contentType,
        });
        response.end(programmed.body);
      }
      return;
    }

    await this.writeSseResponse(response, programmed.chunks, programmed.keepOpenMs);
  }

  private handleOllamaHealth(response: ServerResponse): void {
    if (!this.healthConfig.isReachable) {
      response.destroy();
      return;
    }
    if (this.healthConfig.rawHtmlBody !== undefined) {
      response.writeHead(this.healthConfig.statusCode ?? 200, {
        'Content-Type': 'text/html',
      });
      response.end(this.healthConfig.rawHtmlBody);
      return;
    }
    if (
      this.healthConfig.statusCode &&
      this.healthConfig.statusCode >= 400
    ) {
      response.writeHead(this.healthConfig.statusCode, {
        'Content-Type': 'application/json',
      });
      response.end(JSON.stringify({ error: 'unhealthy' }));
      return;
    }

    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(
      JSON.stringify({
        models: (this.healthConfig.installedModelIds ?? []).map((name) => ({
          name,
        })),
      }),
    );
  }

  private async writeSseResponse(
    response: ServerResponse,
    chunks: ProgrammedSseChunk[],
    keepOpenMs?: number,
  ): Promise<void> {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    });

    for (const chunk of chunks) {
      if (chunk.delayMs && chunk.delayMs > 0) {
        await this.delay(chunk.delayMs);
      }
      if (response.writableEnded || response.destroyed) {
        return;
      }
      response.write(chunk.payload);
    }

    if (keepOpenMs && keepOpenMs > 0) {
      await this.delay(keepOpenMs);
    }

    if (!response.writableEnded && !response.destroyed) {
      response.end();
    }
  }

  private readBody(request: IncomingMessage): Promise<string> {
    return new Promise<string>((resolve) => {
      const bodyChunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => {
        bodyChunks.push(chunk);
      });
      request.on('end', () => {
        resolve(Buffer.concat(bodyChunks).toString('utf8'));
      });
      request.on('error', () => {
        resolve('');
      });
    });
  }

  private delay(durationMs: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, durationMs));
  }
}
