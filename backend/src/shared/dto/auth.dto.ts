import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
  isURL,
} from 'class-validator';

const INTERNAL_MEDIA_PREFIX = '/api/media/object?path=';

@ValidatorConstraint({ name: 'isValidAvatarUrl', async: false })
export class IsValidAvatarUrlConstraint implements ValidatorConstraintInterface {
  validate(candidateValue: unknown): boolean {
    if (typeof candidateValue !== 'string') {
      return false;
    }

    const trimmedValue = candidateValue.trim();
    if (trimmedValue.startsWith(INTERNAL_MEDIA_PREFIX)) {
      return trimmedValue.length > INTERNAL_MEDIA_PREFIX.length;
    }

    return isURL(trimmedValue, {
      protocols: ['http', 'https'],
      require_protocol: true,
    });
  }

  defaultMessage(): string {
    return 'La URL del avatar debe ser válida (http, https o ruta interna de media).';
  }
}

export class RegisterDto {
  @IsString({ message: 'El nombre de usuario debe ser texto.' })
  @MinLength(3, {
    message: 'El nombre de usuario debe tener al menos 3 caracteres.',
  })
  @MaxLength(50, {
    message: 'El nombre de usuario no puede superar los 50 caracteres.',
  })
  @Matches(/^[a-zA-Z0-9_-]+$/, {
    message:
      'El nombre de usuario solo puede contener letras, números, guiones y guiones bajos.',
  })
  username: string;

  @IsEmail({}, { message: 'El correo electrónico no es válido.' })
  @MaxLength(254, {
    message: 'El correo electrónico no puede superar los 254 caracteres.',
  })
  email: string;

  @IsString({ message: 'La contraseña debe ser texto.' })
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres.' })
  @MaxLength(128, {
    message: 'La contraseña no puede superar los 128 caracteres.',
  })
  password: string;
}

export class LoginDto {
  @IsEmail({}, { message: 'El correo electrónico no es válido.' })
  @MaxLength(254, {
    message: 'El correo electrónico no puede superar los 254 caracteres.',
  })
  email: string;

  @IsString({ message: 'La contraseña debe ser texto.' })
  @MinLength(1, { message: 'La contraseña es obligatoria.' })
  password: string;
}

export class UpdateProfileDto {
  @IsOptional()
  @IsString({ message: 'El nombre de usuario debe ser texto.' })
  @MinLength(3, {
    message: 'El nombre de usuario debe tener al menos 3 caracteres.',
  })
  @MaxLength(50, {
    message: 'El nombre de usuario no puede superar los 50 caracteres.',
  })
  @Matches(/^[a-zA-Z0-9_-]+$/, {
    message:
      'El nombre de usuario solo puede contener letras, números, guiones y guiones bajos.',
  })
  username?: string;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @Validate(IsValidAvatarUrlConstraint)
  avatarUrl?: string | null;
}
