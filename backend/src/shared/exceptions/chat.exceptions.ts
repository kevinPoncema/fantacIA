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

export class ChatModeMismatchException extends DomainException {
  constructor() {
    super({
      code: 'chat_mode_mismatch',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'Esta acción no corresponde al modo de la conversación.',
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

export class NotLastUserTurnException extends DomainException {
  constructor() {
    super({
      code: 'not_last_user_turn',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'Solo es posible editar o regenerar el último turno.',
      retryable: false,
    });
  }
}

export class GenerationInProgressException extends DomainException {
  constructor() {
    super({
      code: 'generation_in_progress',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'Ya hay una respuesta generándose para esta conversación.',
      retryable: true,
    });
  }
}

export class NoIncompleteMessageException extends DomainException {
  constructor() {
    super({
      code: 'no_incomplete_message',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'No hay una respuesta incompleta disponible para continuar.',
      retryable: false,
    });
  }
}

export class NoRetryableMessageException extends DomainException {
  constructor() {
    super({
      code: 'no_retryable_message',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'No hay un último turno del usuario pendiente de respuesta.',
      retryable: false,
    });
  }
}

export class EmptyMemoryDigestSourceException extends DomainException {
  constructor() {
    super({
      code: 'empty_memory_digest_source',
      httpStatus: HttpStatus.CONFLICT,
      userMessage:
        'No hay suficientes mensajes ni resúmenes en esta conversación para generar un resumen maestro.',
      retryable: false,
    });
  }
}
