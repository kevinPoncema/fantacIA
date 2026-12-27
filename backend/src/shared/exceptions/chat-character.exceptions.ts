import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class CharacterAlreadyInChatException extends DomainException {
  constructor() {
    super({
      code: 'character_already_in_chat',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'Ese personaje ya está vinculado a este chat.',
      retryable: false,
    });
  }
}

export class ChatCharacterNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'chat_character_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró el personaje vinculado en esta conversación.',
      retryable: false,
    });
  }
}

export class LastActiveCharacterException extends DomainException {
  constructor() {
    super({
      code: 'last_active_character_in_scene',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'Debe haber al menos un personaje activo en la escena.',
      retryable: false,
    });
  }
}

export class PrimaryCharacterCannotBeRemovedException extends DomainException {
  constructor() {
    super({
      code: 'primary_character_cannot_be_removed',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'El personaje principal con el que se inició la conversación no se puede desvincular.',
      retryable: false,
    });
  }
}
