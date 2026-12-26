import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class UnsupportedSchemaVersionException extends DomainException {
  constructor() {
    super({
      code: 'unsupported_schema_version',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'La versión del archivo de respaldo no es compatible.',
      retryable: false,
    });
  }
}

export class InvalidBackupPayloadException extends DomainException {
  constructor(internalMessage?: string) {
    super({
      code: 'invalid_backup_payload',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'El archivo de respaldo JSON no tiene un formato válido.',
      internalMessage: internalMessage ?? 'Invalid backup JSON payload',
      retryable: false,
    });
  }
}
