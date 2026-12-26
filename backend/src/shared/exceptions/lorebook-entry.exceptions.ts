import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class LorebookEntryNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'lorebook_entry_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró la regla de mundo solicitada.',
      retryable: false,
    });
  }
}
