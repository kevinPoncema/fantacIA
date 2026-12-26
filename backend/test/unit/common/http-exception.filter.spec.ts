import {
  BadRequestException,
  HttpStatus,
  NotFoundException,
  type ArgumentsHost,
} from '@nestjs/common';
import { InsufficientCreditsException } from '../../../src/ai/exceptions/ai-provider.exceptions';
import { DomainException } from '../../../src/common/exceptions/domain.exception';
import { HttpExceptionFilter } from '../../../src/common/filters/http-exception.filter';

class DetailedValidationDomainException extends DomainException {
  constructor() {
    super({
      code: 'custom_validation_error',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'Los campos enviados contienen errores.',
      retryable: false,
      details: [{ field: 'name', reason: 'El nombre es obligatorio.' }],
    });
  }
}

describe('HttpExceptionFilter', () => {
  function createMockHost(options?: {
    headersSent?: boolean;
    writableEnded?: boolean;
    requestIdHeader?: string;
  }) {
    const response = {
      headersSent: options?.headersSent ?? false,
      writableEnded: options?.writableEnded ?? false,
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      end: jest.fn(),
    };
    const request = {
      method: 'POST',
      url: '/api/test',
      headers: options?.requestIdHeader
        ? { 'x-request-id': options.requestIdHeader }
        : {},
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;

    return { host, response };
  }

  it('U-FLT-01: maps DomainException to standardized Spanish JSON error and generates X-Request-Id', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createMockHost();

    filter.catch(new InsufficientCreditsException(), host);

    expect(response.status).toHaveBeenCalledWith(402);
    expect(response.setHeader).toHaveBeenCalledWith(
      'X-Request-Id',
      expect.stringMatching(/^req_/),
    );
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'insufficient_credits',
        message: 'Saldo insuficiente en el proveedor de IA.',
        retryable: true,
        requestId: expect.stringMatching(/^req_/),
      },
    });
  });

  it('U-FLT-02: propagates incoming X-Request-Id header into response header and body', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createMockHost({
      requestIdHeader: 'req_custom_42',
    });

    filter.catch(new InsufficientCreditsException(), host);

    expect(response.setHeader).toHaveBeenCalledWith(
      'X-Request-Id',
      'req_custom_42',
    );
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          requestId: 'req_custom_42',
        }),
      }),
    );
  });

  it('U-FLT-03: preserves details array from DomainException', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createMockHost({ requestIdHeader: 'req_det' });

    filter.catch(new DetailedValidationDomainException(), host);

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'custom_validation_error',
        message: 'Los campos enviados contienen errores.',
        details: [{ field: 'name', reason: 'El nombre es obligatorio.' }],
        retryable: false,
        requestId: 'req_det',
      },
    });
  });

  it('U-FLT-04 [REG-REQ-01]: preserves structured validation details with real field names and maps Multer LIMIT_FILE_SIZE', () => {
    const filter = new HttpExceptionFilter();
    const validationHost = createMockHost({ requestIdHeader: 'req_val' });

    filter.catch(
      new BadRequestException({
        code: 'validation_error',
        message: 'Los datos enviados no son válidos.',
        details: [
          { field: 'email', reason: 'Debe ser un correo electrónico válido.' },
        ],
      }),
      validationHost.host,
    );

    expect(validationHost.response.status).toHaveBeenCalledWith(400);
    expect(validationHost.response.json).toHaveBeenCalledWith({
      error: {
        code: 'validation_error',
        message: 'Los datos enviados no son válidos.',
        details: [
          { field: 'email', reason: 'Debe ser un correo electrónico válido.' },
        ],
        retryable: false,
        requestId: 'req_val',
      },
    });

    const multerHost = createMockHost({ requestIdHeader: 'req_multer' });
    filter.catch({ code: 'LIMIT_FILE_SIZE' }, multerHost.host);
    expect(multerHost.response.status).toHaveBeenCalledWith(413);
    expect(multerHost.response.json).toHaveBeenCalledWith({
      error: {
        code: 'file_too_large',
        message: 'El archivo supera el tamaño máximo permitido.',
        retryable: false,
        requestId: 'req_multer',
      },
    });
  });

  it('U-FLT-05: sanitizes unknown exceptions into generic 500 Spanish response without leaking internals', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createMockHost({ requestIdHeader: 'req_500' });

    filter.catch(new Error('secret db leak password=123'), host);

    expect(response.status).toHaveBeenCalledWith(500);
    const jsonPayload = response.json.mock.calls[0][0] as {
      error: { code: string; message: string; retryable: boolean; requestId: string };
    };
    expect(jsonPayload.error).toEqual({
      code: 'internal_server_error',
      message: 'Ocurrió un error interno del servidor.',
      retryable: true,
      requestId: 'req_500',
    });
    expect(JSON.stringify(jsonPayload)).not.toContain('secret db leak');
  });

  it('U-FLT-06 [REG-LOG-03]: does not write headers or JSON when headersSent is already true', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createMockHost({
      headersSent: true,
      writableEnded: false,
    });

    filter.catch(new BadRequestException('Post-SSE failure'), host);

    expect(response.setHeader).not.toHaveBeenCalled();
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
    expect(response.end).toHaveBeenCalledTimes(1);
  });

  it('U-FLT-07 [REG-REQ-01]: translates native NestJS English exceptions to friendly Spanish messages', () => {
    const filter = new HttpExceptionFilter();

    const uuidHost = createMockHost({ requestIdHeader: 'req_uuid' });
    filter.catch(
      new BadRequestException('Validation failed (uuid v 4 is expected)'),
      uuidHost.host,
    );
    expect(uuidHost.response.status).toHaveBeenCalledWith(400);
    expect(uuidHost.response.json).toHaveBeenCalledWith({
      error: {
        code: 'validation_error',
        message: 'Los datos enviados no son válidos.',
        retryable: false,
        requestId: 'req_uuid',
      },
    });

    const notFoundHost = createMockHost({ requestIdHeader: 'req_404' });
    filter.catch(new NotFoundException('Cannot GET /api/unknown'), notFoundHost.host);
    expect(notFoundHost.response.status).toHaveBeenCalledWith(404);
    expect(notFoundHost.response.json).toHaveBeenCalledWith({
      error: {
        code: 'resource_not_found',
        message: 'No se encontró el recurso solicitado.',
        retryable: false,
        requestId: 'req_404',
      },
    });
  });
});
