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
