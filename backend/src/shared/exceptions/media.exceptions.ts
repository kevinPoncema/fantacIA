import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class S3StorageDisabledException extends DomainException {
  constructor() {
    super({
      code: 's3_storage_disabled',
      httpStatus: HttpStatus.FORBIDDEN,
      userMessage:
        'El almacenamiento de archivos y la generación de imágenes están desactivados.',
      retryable: false,
    });
  }
}

export class CostAcknowledgementRequiredException extends DomainException {
  constructor() {
    super({
      code: 'cost_acknowledgement_required',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage:
        'Debes confirmar el aviso de costos antes de generar una imagen.',
      retryable: false,
    });
  }
}

export class InvalidObjectPathException extends DomainException {
  constructor() {
    super({
      code: 'invalid_object_path',
      httpStatus: HttpStatus.FORBIDDEN,
      userMessage: 'La ruta del archivo solicitado no es válida.',
      retryable: false,
    });
  }
}

export class MediaNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'media_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró el archivo solicitado.',
      retryable: false,
    });
  }
}

export class FileTooLargeException extends DomainException {
  constructor(maxUploadMb: number) {
    super({
      code: 'file_too_large',
      httpStatus: HttpStatus.PAYLOAD_TOO_LARGE,
      userMessage: `El archivo supera el tamaño máximo permitido (${maxUploadMb} MB).`,
      retryable: false,
    });
  }
}

export class UnsupportedMediaTypeException extends DomainException {
  constructor() {
    super({
      code: 'unsupported_media_type',
      httpStatus: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      userMessage: 'Formato de imagen no soportado. Usa PNG, JPEG o WEBP.',
      retryable: false,
    });
  }
}

export class MediaStorageUnavailableException extends DomainException {
  constructor(internalMessage = 'S3 storage service is unavailable') {
    super({
      code: 'media_storage_unavailable',
      httpStatus: HttpStatus.SERVICE_UNAVAILABLE,
      userMessage:
        'El servicio de almacenamiento de archivos no está disponible en este momento.',
      retryable: true,
      internalMessage,
    });
  }
}
