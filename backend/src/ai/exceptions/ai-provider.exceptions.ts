import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class InvalidProviderException extends DomainException {
  constructor() {
    super({
      code: 'invalid_provider',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'El proveedor seleccionado no es válido.',
      retryable: false,
    });
  }
}

export class InvalidModelForProviderException extends DomainException {
  constructor() {
    super({
      code: 'invalid_model_for_provider',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'El modelo elegido no pertenece o no está activo para ese proveedor.',
      retryable: false,
    });
  }
}

export class ProviderApiKeyMissingException extends DomainException {
  constructor() {
    super({
      code: 'missing_api_key',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'Debes configurar una API key activa para usar este proveedor.',
      retryable: false,
    });
  }
}

export class ProviderAuthFailedException extends DomainException {
  constructor() {
    super({
      code: 'provider_auth_failed',
      httpStatus: HttpStatus.BAD_GATEWAY,
      userMessage: 'El proveedor rechazó tu API key. Revisa tu configuración.',
      retryable: false,
    });
  }
}

export class InsufficientCreditsException extends DomainException {
  constructor() {
    super({
      code: 'insufficient_credits',
      httpStatus: HttpStatus.PAYMENT_REQUIRED,
      userMessage: 'Saldo insuficiente en el proveedor de IA.',
      retryable: true,
    });
  }
}

export class RateLimitedException extends DomainException {
  constructor() {
    super({
      code: 'rate_limited',
      httpStatus: HttpStatus.TOO_MANY_REQUESTS,
      userMessage: 'Demasiadas solicitudes al proveedor. Intenta de nuevo en unos segundos.',
      retryable: true,
    });
  }
}

export class ProviderErrorException extends DomainException {
  constructor(internalMessage?: string) {
    super({
      code: 'provider_error',
      httpStatus: HttpStatus.BAD_GATEWAY,
      userMessage: 'El proveedor de IA devolvió un error inesperado.',
      internalMessage: internalMessage ?? 'Unexpected AI provider error',
      retryable: true,
    });
  }
}

export class OllamaUnreachableException extends DomainException {
  constructor() {
    super({
      code: 'ollama_unreachable',
      httpStatus: HttpStatus.SERVICE_UNAVAILABLE,
      userMessage: 'No fue posible conectar con el servidor local de Ollama.',
      retryable: true,
    });
  }
}

export class InvalidOllamaModelNameException extends DomainException {
  constructor() {
    super({
      code: 'invalid_ollama_model_name',
      httpStatus: HttpStatus.BAD_REQUEST,
      userMessage: 'El nombre del modelo de Ollama no es válido.',
      retryable: false,
    });
  }
}

export class OllamaModelNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'ollama_model_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró el modelo solicitado en Ollama.',
      retryable: false,
    });
  }
}
