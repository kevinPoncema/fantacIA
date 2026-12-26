import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class InvalidRollTokenException extends DomainException {
  constructor() {
    super({
      code: 'invalid_roll_token',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'La tirada de dado expiró o no es válida.',
      retryable: false,
    });
  }
}
