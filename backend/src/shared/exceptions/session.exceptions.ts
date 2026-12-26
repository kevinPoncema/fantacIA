import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class InvalidOrExpiredSessionException extends DomainException {
  constructor() {
    super({
      code: 'invalid_or_expired_session',
      httpStatus: HttpStatus.UNAUTHORIZED,
      userMessage: 'Tu sesión expiró. Vuelve a iniciar sesión.',
      retryable: false,
    });
  }
}

export class SessionNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'session_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró la sesión solicitada.',
      retryable: false,
    });
  }
}
