import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class SystemSeedUserUnavailableException extends DomainException {
  constructor() {
    super({
      code: 'system_seed_user_unavailable',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      userMessage: 'No fue posible preparar el catálogo global de personajes.',
      retryable: false,
    });
  }
}
