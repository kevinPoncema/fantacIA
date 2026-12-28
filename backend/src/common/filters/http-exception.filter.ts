import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  DomainErrorDetail,
  DomainException,
} from '../exceptions/domain.exception';
import { resolveOrGenerateRequestId } from '../middleware/request-id.middleware';

interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    details?: DomainErrorDetail[];
    retryable: boolean;
    requestId: string;
  };
}

const DEFAULT_CODE_BY_STATUS: ReadonlyMap<number, string> = new Map([
  [HttpStatus.BAD_REQUEST, 'validation_error'],
  [HttpStatus.UNAUTHORIZED, 'invalid_or_expired_session'],
  [HttpStatus.FORBIDDEN, 'forbidden'],
  [HttpStatus.NOT_FOUND, 'resource_not_found'],
  [HttpStatus.CONFLICT, 'conflict'],
  [HttpStatus.PAYLOAD_TOO_LARGE, 'file_too_large'],
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'unsupported_media_type'],
  [HttpStatus.TOO_MANY_REQUESTS, 'rate_limited'],
]);

const DEFAULT_SPANISH_MESSAGE_BY_STATUS: ReadonlyMap<number, string> = new Map([
  [HttpStatus.BAD_REQUEST, 'Los datos enviados no son válidos.'],
  [HttpStatus.UNAUTHORIZED, 'Tu sesión expiró. Vuelve a iniciar sesión.'],
  [HttpStatus.FORBIDDEN, 'No tienes permiso para realizar esta acción.'],
  [HttpStatus.NOT_FOUND, 'No se encontró el recurso solicitado.'],
  [HttpStatus.CONFLICT, 'La solicitud entra en conflicto con el estado actual.'],
  [HttpStatus.PAYLOAD_TOO_LARGE, 'El archivo supera el tamaño máximo permitido.'],
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'Formato de archivo no soportado.'],
  [
    HttpStatus.TOO_MANY_REQUESTS,
    'Demasiadas solicitudes. Intenta de nuevo en unos segundos.',
  ],
]);

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const httpContext = host.switchToHttp();
    const request = httpContext.getRequest<Request>();
    const response = httpContext.getResponse<Response>();

    const requestId = resolveOrGenerateRequestId(request);
    const statusCode = this.resolveStatusCode(exception);

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const errorMessage =
        exception instanceof Error ? exception.message : 'Unexpected error';
      this.logger.error(
        `[${requestId}] ${request.method} ${request.url}: ${errorMessage}`,
      );
    }

    if (response.headersSent) {
      if (!response.writableEnded) {
        response.end();
      }
      return;
    }

    const payload = this.buildErrorPayload(exception, statusCode, requestId);
    response.setHeader('X-Request-Id', requestId);
    response.status(statusCode).json(payload);
  }

  private resolveStatusCode(exception: unknown): number {
    if (exception instanceof DomainException) {
      return exception.httpStatus;
    }
    if (this.isMulterFileSizeError(exception)) {
      return HttpStatus.PAYLOAD_TOO_LARGE;
    }
    if (exception instanceof HttpException) {
      return exception.getStatus();
    }
    return HttpStatus.INTERNAL_SERVER_ERROR;
  }

  private buildErrorPayload(
    exception: unknown,
    statusCode: number,
    requestId: string,
  ): ErrorResponseBody {
    if (exception instanceof DomainException) {
      return {
        error: {
          code: exception.code,
          message: exception.userMessage,
          ...(exception.details ? { details: exception.details } : {}),
          retryable: exception.retryable,
          requestId,
        },
      };
    }

    if (this.isMulterFileSizeError(exception)) {
      return {
        error: {
          code: 'file_too_large',
          message: this.resolveDefaultSpanishMessage(HttpStatus.PAYLOAD_TOO_LARGE),
          retryable: false,
          requestId,
        },
      };
    }

    if (exception instanceof HttpException) {
      const structuredValidationPayload = this.extractValidationFactoryPayload(
        exception.getResponse(),
        requestId,
      );
      if (structuredValidationPayload) {
        return structuredValidationPayload;
      }
    }

    return {
      error: {
        code: this.resolveDefaultCode(statusCode),
        message: this.resolveDefaultSpanishMessage(statusCode),
        retryable: statusCode >= 500 || statusCode === HttpStatus.TOO_MANY_REQUESTS,
        requestId,
      },
    };
  }

  private extractValidationFactoryPayload(
    exceptionResponse: string | object,
    requestId: string,
  ): ErrorResponseBody | null {
    if (typeof exceptionResponse !== 'object' || exceptionResponse === null) {
      return null;
    }

    const candidate = exceptionResponse as Record<string, unknown>;
    if (
      candidate.code === 'validation_error' &&
      Array.isArray(candidate.details)
    ) {
      const details = candidate.details
        .filter(
          (entry): entry is DomainErrorDetail =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as Record<string, unknown>).field === 'string' &&
            typeof (entry as Record<string, unknown>).reason === 'string',
        )
        .map((entry) => ({ field: entry.field, reason: entry.reason }));

      return {
        error: {
          code: 'validation_error',
          message: 'Los datos enviados no son válidos.',
          details,
          retryable: false,
          requestId,
        },
      };
    }

    return null;
  }

  private isMulterFileSizeError(exception: unknown): boolean {
    if (typeof exception !== 'object' || exception === null) {
      return false;
    }
    const candidate = exception as { code?: unknown; type?: unknown };
    return (
      candidate.code === 'LIMIT_FILE_SIZE' ||
      candidate.type === 'entity.too.large'
    );
  }

  private resolveDefaultCode(statusCode: number): string {
    return DEFAULT_CODE_BY_STATUS.get(statusCode) ?? 'internal_server_error';
  }

  private resolveDefaultSpanishMessage(statusCode: number): string {
    return (
      DEFAULT_SPANISH_MESSAGE_BY_STATUS.get(statusCode) ??
      'Ocurrió un error interno del servidor.'
    );
  }
}
