import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CreatePersonaDto {
  @IsString({ message: 'El nombre de la persona debe ser texto.' })
  @MinLength(1, { message: 'El nombre de la persona es obligatorio.' })
  @Matches(/\S/, {
    message: 'El nombre de la persona no puede contener solo espacios.',
  })
  @MaxLength(80, { message: 'El nombre no puede superar los 80 caracteres.' })
  name: string;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'Los pronombres deben ser texto.' })
  @MaxLength(40, { message: 'Los pronombres no pueden superar los 40 caracteres.' })
  pronouns?: string | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La descripción debe ser texto.' })
  description?: string | null;
}

export class UpdatePersonaDto {
  @IsOptional()
  @IsString({ message: 'El nombre de la persona debe ser texto.' })
  @MinLength(1, { message: 'El nombre de la persona no puede estar vacío.' })
  @Matches(/\S/, {
    message: 'El nombre de la persona no puede contener solo espacios.',
  })
  @MaxLength(80, { message: 'El nombre no puede superar los 80 caracteres.' })
  name?: string;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'Los pronombres deben ser texto.' })
  @MaxLength(40, { message: 'Los pronombres no pueden superar los 40 caracteres.' })
  pronouns?: string | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La descripción debe ser texto.' })
  description?: string | null;
}
