import type { NextFunction, Request, Response } from 'express';
import {
  requestIdMiddleware,
  resolveOrGenerateRequestId,
} from '../../../src/common/middleware/request-id.middleware';

describe('requestIdMiddleware', () => {
  it('U-CMN-03: propagates trimmed X-Request-Id or generates a new req_ identifier', () => {
    const existingReq = {
      headers: { 'x-request-id': '  req_existing_01  ' },
    } as unknown as Request;
    const existingRes = { setHeader: jest.fn() } as unknown as Response;
    const next = jest.fn() as NextFunction;

    requestIdMiddleware(existingReq, existingRes, next);
    expect(existingReq.headers['x-request-id']).toBe('req_existing_01');
    expect(existingRes.setHeader).toHaveBeenCalledWith(
      'X-Request-Id',
      'req_existing_01',
    );
    expect(next).toHaveBeenCalledTimes(1);

    const blankReq = {
      headers: { 'x-request-id': '   ' },
    } as unknown as Request;
    const generated = resolveOrGenerateRequestId(blankReq);
    expect(generated).toMatch(/^req_[0-9a-f-]{12}$/);

    const missingReq = { headers: {} } as unknown as Request;
    const missingRes = { setHeader: jest.fn() } as unknown as Response;
    requestIdMiddleware(missingReq, missingRes, next);
    expect(missingReq.headers['x-request-id']).toMatch(/^req_/);
    expect(missingRes.setHeader).toHaveBeenCalledWith(
      'X-Request-Id',
      missingReq.headers['x-request-id'],
    );
  });
});
