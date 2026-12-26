import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';

interface ErrorDetail {
  field: string;
  reason: string;
}

interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    details?: ErrorDetail[];
    retryable: boolean;
    requestId: string;
  };
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const httpContext = host.switchToHttp();
    const request = httpContext.getRequest<Request>();
    const response = httpContext.getResponse<Response>();

    const existingRequestId = request.headers['x-request-id'];
    const requestId =
      typeof existingRequestId === 'string' && existingRequestId.trim().length > 0
        ? existingRequestId.trim()
        : `req_${randomUUID().slice(0, 12)}`;

    const statusCode =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const payload = this.buildErrorPayload(exception, statusCode, requestId);

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const errorMessage =
        exception instanceof Error ? exception.message : 'Unexpected error';
      this.logger.error(`[${requestId}] ${request.method} ${request.url}: ${errorMessage}`);
    }

    response.setHeader('X-Request-Id', requestId);
    response.status(statusCode).json(payload);
  }

  private buildErrorPayload(
    exception: unknown,
    statusCode: number,
    requestId: string,
  ): ErrorResponseBody {
    if (exception instanceof HttpException) {
      const exceptionResponse = exception.getResponse();
      if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const structuredResponse = exceptionResponse as Record<string, unknown>;
        const rawCode = structuredResponse.code;
        const rawMessage = structuredResponse.message;

        if (Array.isArray(rawMessage)) {
          return {
            error: {
              code: typeof rawCode === 'string' ? rawCode : 'validation_error',
              message: 'Los datos enviados no son válidos.',
              details: rawMessage.map((validationMessage) => ({
                field: 'request',
                reason: String(validationMessage),
              })),
              retryable: false,
              requestId,
            },
          };
        }

        return {
          error: {
            code: typeof rawCode === 'string' ? rawCode : this.resolveDefaultCode(statusCode),
            message:
              typeof rawMessage === 'string'
                ? rawMessage
                : this.resolveDefaultSpanishMessage(statusCode),
            retryable: statusCode >= 500 || statusCode === 429,
            requestId,
          },
        };
      }
    }

    return {
      error: {
        code: this.resolveDefaultCode(statusCode),
        message: this.resolveDefaultSpanishMessage(statusCode),
        retryable: statusCode >= 500,
        requestId,
      },
    };
  }

  private resolveDefaultCode(statusCode: number): string {
    switch (statusCode) {
      case HttpStatus.BAD_REQUEST:
        return 'validation_error';
      case HttpStatus.UNAUTHORIZED:
        return 'invalid_or_expired_session';
      case HttpStatus.FORBIDDEN:
        return 'forbidden';
      case HttpStatus.NOT_FOUND:
        return 'resource_not_found';
      case HttpStatus.CONFLICT:
        return 'conflict';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'rate_limited';
      default:
        return 'internal_server_error';
    }
  }

  private resolveDefaultSpanishMessage(statusCode: number): string {
    switch (statusCode) {
      case HttpStatus.BAD_REQUEST:
        return 'Los datos enviados no son válidos.';
      case HttpStatus.UNAUTHORIZED:
        return 'Tu sesión expiró. Vuelve a iniciar sesión.';
      case HttpStatus.FORBIDDEN:
        return 'No tienes permiso para realizar esta acción.';
      case HttpStatus.NOT_FOUND:
        return 'No se encontró el recurso solicitado.';
      case HttpStatus.CONFLICT:
        return 'La solicitud entra en conflicto con el estado actual.';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'Demasiadas solicitudes. Intenta de nuevo en unos segundos.';
      default:
        return 'Ocurrió un error interno del servidor.';
    }
  }
}
