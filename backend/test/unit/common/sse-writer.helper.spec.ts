import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { openSseStreamSession } from '../../../src/common/types/sse-writer.helper';

function createFakeExpressResponse() {
  const emitter = new EventEmitter();
  const writtenChunks: string[] = [];
  const headers: Record<string, string> = {};

  const response = Object.assign(emitter, {
    writableEnded: false,
    destroyed: false,
    status: jest.fn().mockReturnThis(),
    setHeader: jest.fn((name: string, value: string) => {
      headers[name] = value;
    }),
    flushHeaders: jest.fn(),
    write: jest.fn((chunk: string) => {
      writtenChunks.push(chunk);
      return true;
    }),
    end: jest.fn(() => {
      response.writableEnded = true;
    }),
  });

  return {
    response: response as unknown as Response & typeof response,
    writtenChunks,
    headers,
  };
}

describe('openSseStreamSession', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('U-SSEW-01: sets SSE headers, flushes headers, and writes formatted SSE events', () => {
    const { response, writtenChunks, headers } = createFakeExpressResponse();
    const session = openSseStreamSession(response);

    expect(response.status).toHaveBeenCalledWith(200);
    expect(headers['Content-Type']).toBe('text/event-stream; charset=utf-8');
    expect(headers['Cache-Control']).toBe('no-cache, no-transform');
    expect(headers['X-Accel-Buffering']).toBe('no');
    expect(response.flushHeaders).toHaveBeenCalledTimes(1);

    session.sendEvent({ event: 'status', payload: { stage: 'building_context' } });
    session.sendEvent({ event: 'token', payload: { content: 'Hola' } });

    expect(writtenChunks).toEqual([
      'event: status\ndata: {"stage":"building_context"}\n\n',
      'event: token\ndata: {"content":"Hola"}\n\n',
    ]);

    session.close();
  });

  it('U-SSEW-02: sends keep-alive pings every 15s and stops after close()', () => {
    const { response, writtenChunks } = createFakeExpressResponse();
    const session = openSseStreamSession(response);

    jest.advanceTimersByTime(15_000);
    expect(writtenChunks).toEqual([': ping\n\n']);

    session.close();
    jest.advanceTimersByTime(30_000);
    expect(writtenChunks).toEqual([': ping\n\n']);
  });

  it('U-SSEW-03 [REG-LOG-03]: aborts signal, clears keep-alive timer, and stops writing on abrupt client disconnect', () => {
    const { response, writtenChunks } = createFakeExpressResponse();
    const session = openSseStreamSession(response);

    expect(session.abortSignal.aborted).toBe(false);
    response.emit('close');

    expect(session.abortSignal.aborted).toBe(true);
    session.sendEvent({ event: 'token', payload: { content: 'ignored' } });
    jest.advanceTimersByTime(30_000);
    expect(writtenChunks).toEqual([]);
  });

  it('U-SSEW-04: makes multiple close() calls idempotent and ignores post-close sendEvent()', () => {
    const { response, writtenChunks } = createFakeExpressResponse();
    const session = openSseStreamSession(response);

    session.close();
    session.close();
    session.sendEvent({ event: 'token', payload: { content: 'after-close' } });

    expect(response.end).toHaveBeenCalledTimes(1);
    expect(writtenChunks).toEqual([]);
  });
});
