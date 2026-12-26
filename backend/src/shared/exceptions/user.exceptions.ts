import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception';

export class InvalidCredentialsException extends DomainException {
  constructor() {
    super({
      code: 'invalid_credentials',
      httpStatus: HttpStatus.UNAUTHORIZED,
      userMessage: 'Correo o contraseña incorrectos.',
      retryable: false,
    });
  }
}

export class EmailAlreadyExistsException extends DomainException {
  constructor() {
    super({
      code: 'email_already_exists',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'Ya existe una cuenta registrada con ese correo electrónico.',
      retryable: false,
    });
  }
}

export class UsernameAlreadyExistsException extends DomainException {
  constructor() {
    super({
      code: 'username_already_exists',
      httpStatus: HttpStatus.CONFLICT,
      userMessage: 'Ese nombre de usuario ya está en uso.',
      retryable: false,
    });
  }
}

export class UserNotFoundException extends DomainException {
  constructor() {
    super({
      code: 'user_not_found',
      httpStatus: HttpStatus.NOT_FOUND,
      userMessage: 'No se encontró el usuario solicitado.',
      retryable: false,
    });
  }
}
