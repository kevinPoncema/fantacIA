import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export function resolveOrGenerateRequestId(request: Request): string {
  const existingRequestId = request.headers['x-request-id'];
  if (typeof existingRequestId === 'string' && existingRequestId.trim().length > 0) {
    return existingRequestId.trim();
  }
  return `req_${randomUUID().slice(0, 12)}`;
}

export function requestIdMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const requestId = resolveOrGenerateRequestId(request);
  request.headers['x-request-id'] = requestId;
  response.setHeader('X-Request-Id', requestId);
  next();
}
