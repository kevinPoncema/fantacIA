import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class ApiKeyRequiredException extends DomainException {
  constructor() {
    super({
      code: 'api_key_required',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'Debes proporcionar una API key para este proveedor.',
      retryable: false,
    });
  }
}

export class MissingApiKeyException extends DomainException {
  constructor() {
    super({
      code: 'missing_api_key',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'Debes configurar una API key activa para usar este proveedor.',
      retryable: false,
    });
  }
}
