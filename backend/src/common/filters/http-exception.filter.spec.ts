import {
  BadRequestException,
  NotFoundException,
  type ArgumentsHost,
} from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter', () => {
  function createHost(headersSent = false, writableEnded = false) {
    const response = {
      headersSent,
      writableEnded,
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      end: jest.fn(),
    };
    const request = {
      method: 'POST',
      url: '/api/test',
      headers: { 'x-request-id': 'req_test123' },
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;

    return { host, response };
  }

  it('does not send headers or json when response.headersSent is already true', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHost(true, false);

    filter.catch(new BadRequestException('Already streaming'), host);

    expect(response.setHeader).not.toHaveBeenCalled();
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
    expect(response.end).toHaveBeenCalledTimes(1);
  });

  it('maps Multer LIMIT_FILE_SIZE to 413 file_too_large in Spanish', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHost(false, false);

    filter.catch({ code: 'LIMIT_FILE_SIZE' }, host);

    expect(response.status).toHaveBeenCalledWith(413);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: 'file_too_large',
          message: 'El archivo supera el tamaño máximo permitido.',
          requestId: 'req_test123',
        }),
      }),
    );
  });

  it('preserves real field validation details and translates raw NestJS English messages to Spanish', () => {
    const filter = new HttpExceptionFilter();
    const first = createHost();
    filter.catch(
      new BadRequestException({
        code: 'validation_error',
        details: [{ field: 'content', reason: 'El mensaje no puede estar vacío.' }],
      }),
      first.host,
    );
    expect(first.response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: 'validation_error',
          details: [{ field: 'content', reason: 'El mensaje no puede estar vacío.' }],
        }),
      }),
    );

    const second = createHost();
    filter.catch(new NotFoundException('Cannot GET /api/unknown'), second.host);
    expect(second.response.status).toHaveBeenCalledWith(404);
    expect(second.response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          message: 'No se encontró el recurso solicitado.',
        }),
      }),
    );
  });
});
