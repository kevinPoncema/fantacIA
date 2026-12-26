import { HttpStatus } from '@nestjs/common';
import { DomainException } from './domain.exception';

export class InvalidMasterKeyException extends DomainException {
  constructor() {
    super({
      code: 'invalid_master_key',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      userMessage: 'Error de configuración criptográfica del servidor.',
      internalMessage:
        'APP_MASTER_KEY must decode from base64 to exactly 32 bytes for AES-256-GCM',
      retryable: false,
    });
  }
}

export class EmptySecretEncryptionException extends DomainException {
  constructor() {
    super({
      code: 'empty_secret_value',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'No es posible cifrar un valor secreto vacío.',
      internalMessage: 'Cannot encrypt an empty secret value',
      retryable: false,
    });
  }
}

export class EmptyTokenHashException extends DomainException {
  constructor() {
    super({
      code: 'empty_token_value',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'No es posible procesar un token vacío.',
      internalMessage: 'Cannot hash an empty token',
      retryable: false,
    });
  }
}

export class InvalidEncryptedPayloadFormatException extends DomainException {
  constructor() {
    super({
      code: 'invalid_encrypted_payload_format',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      userMessage: 'No fue posible validar el formato de la credencial almacenada.',
      internalMessage: 'Invalid encrypted credential payload format',
      retryable: false,
    });
  }
}

export class UnsupportedEncryptedPayloadVersionException extends DomainException {
  constructor() {
    super({
      code: 'unsupported_encrypted_payload_version',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      userMessage: 'La versión o clave de cifrado de la credencial no es compatible.',
      internalMessage: 'Unsupported encrypted credential format or key identifier',
      retryable: false,
    });
  }
}

export class InvalidEncryptedPayloadDimensionsException extends DomainException {
  constructor() {
    super({
      code: 'invalid_encrypted_payload_dimensions',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      userMessage: 'La credencial almacenada está dañada o incompleta.',
      internalMessage: 'Invalid encrypted credential payload dimensions',
      retryable: false,
    });
  }
}

export class EncryptedCredentialIntegrityException extends DomainException {
  constructor() {
    super({
      code: 'encrypted_credential_integrity_failed',
      httpStatus: HttpStatus.INTERNAL_SERVER_ERROR,
      userMessage: 'No fue posible verificar la integridad de la credencial almacenada.',
      internalMessage: 'Encrypted credential integrity verification failed',
      retryable: false,
    });
  }
}
