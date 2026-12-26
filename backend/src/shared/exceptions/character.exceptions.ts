import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class CharacterNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'character_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró el personaje solicitado.',
      retryable: false,
    });
  }
}

export class CharacterPrivateException extends DomainException {
  constructor() {
    super({
      code: 'character_private',
      httpStatus: HttpStatus.FORBIDDEN,
      userMessage: 'No tienes permiso para acceder a este personaje privado.',
      retryable: false,
    });
  }
}

export class CharacterArchivedException extends DomainException {
  constructor() {
    super({
      code: 'character_archived',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'Este personaje está archivado y no puede usarse en nuevos chats.',
      retryable: false,
    });
  }
}

export class CharacterForbiddenException extends DomainException {
  constructor() {
    super({
      code: 'character_forbidden',
      httpStatus: HttpStatus.FORBIDDEN,
      userMessage: 'Solo el creador puede modificar este personaje.',
      retryable: false,
    });
  }
}
