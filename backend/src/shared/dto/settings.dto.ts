import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class UpsertCredentialDto {
  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La API key debe ser texto.' })
  @MaxLength(512, {
    message: 'La API key no puede superar los 512 caracteres.',
  })
  apiKey?: string | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La clave del modelo debe ser texto.' })
  @MaxLength(80, {
    message: 'La clave del modelo no puede superar los 80 caracteres.',
  })
  preferredModelKey?: string | null;

  @IsOptional()
  @IsBoolean({ message: 'El estado activo debe ser booleano.' })
  isActive?: boolean;
}

export class UpdateCredentialPreferencesDto {
  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La clave del modelo debe ser texto.' })
  @MaxLength(80, {
    message: 'La clave del modelo no puede superar los 80 caracteres.',
  })
  preferredModelKey?: string | null;

  @IsOptional()
  @IsBoolean({ message: 'El estado activo debe ser booleano.' })
  isActive?: boolean;
}
