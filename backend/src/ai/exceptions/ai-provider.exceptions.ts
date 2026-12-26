import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class InvalidProviderException extends DomainException {
  constructor() {
    super({
      code: 'invalid_provider',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'El proveedor seleccionado no es válido.',
      retryable: false,
    });
  }
}

export class InvalidModelForProviderException extends DomainException {
  constructor() {
    super({
      code: 'invalid_model_for_provider',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'El modelo elegido no pertenece o no está activo para ese proveedor.',
      retryable: false,
    });
  }
}
