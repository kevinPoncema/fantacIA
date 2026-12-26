import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class ChatNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'chat_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró la conversación solicitada.',
      retryable: false,
    });
  }
}

export class InvalidMaxOutputTokensException extends DomainException {
  constructor() {
    super({
      code: 'invalid_max_output_tokens',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'El límite de tokens de salida debe ser un entero positivo.',
      retryable: false,
    });
  }
}
