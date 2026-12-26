import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class GameStateNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'game_state_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró la ficha de estado de esta partida.',
      retryable: false,
    });
  }
}
