import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CreateStandardChatDto {
  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El título debe ser texto.' })
  @MaxLength(160, { message: 'El título no puede superar los 160 caracteres.' })
  title?: string | null;

  @IsArray({ message: 'Los personajes deben enviarse como una lista.' })
  @ArrayMinSize(1, { message: 'Debes seleccionar al menos un personaje.' })
  @IsUUID('4', {
    each: true,
    message: 'Cada ID de personaje debe ser un UUID v4 válido.',
  })
  characterIds: string[];

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsUUID('4', { message: 'El ID de persona debe ser un UUID v4 válido.' })
  personaId?: string | null;

  @IsString({ message: 'El proveedor activo debe ser texto.' })
  activeProvider: string;

  @IsString({ message: 'La clave del modelo activo debe ser texto.' })
  @MaxLength(80, {
    message: 'La clave del modelo no puede superar los 80 caracteres.',
  })
  activeModelKey: string;

  @IsOptional()
  @IsInt({ message: 'El límite de tokens debe ser un número entero.' })
  @Min(1, { message: 'El límite de tokens debe ser mayor que cero.' })
  maxOutputTokens?: number;

  @IsOptional()
  @IsBoolean({
    message: 'La opción de mensaje de bienvenida debe ser booleana.',
  })
  includeWelcomeMessage?: boolean;
}

export class SendMessageDto {
  @IsString({ message: 'El mensaje debe ser texto.' })
  @MinLength(1, { message: 'El mensaje no puede estar vacío.' })
  @Matches(/\S/, { message: 'El mensaje no puede contener solo espacios.' })
  content: string;
}

export class EditLastUserMessageDto {
  @IsString({ message: 'El mensaje debe ser texto.' })
  @MinLength(1, { message: 'El mensaje editado no puede estar vacío.' })
  @Matches(/\S/, {
    message: 'El mensaje editado no puede contener solo espacios.',
  })
  content: string;
}
