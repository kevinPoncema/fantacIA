import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class PersonaNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'persona_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró el perfil Persona solicitado.',
      retryable: false,
    });
  }
}
