import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class TagSlugAlreadyExistsException extends DomainException {
  constructor() {
    super({
      code: 'tag_slug_already_exists',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'Ya existe una etiqueta con ese identificador.',
      retryable: false,
    });
  }
}

export class TagNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'tag_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró la etiqueta solicitada.',
      retryable: false,
    });
  }
}

export class InvalidTagIdsException extends DomainException {
  constructor() {
    super({
      code: 'invalid_tag_ids',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'Una o más etiquetas seleccionadas no existen.',
      retryable: false,
    });
  }
}
