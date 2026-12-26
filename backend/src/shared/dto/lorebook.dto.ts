import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateLorebookEntryDto {
  @IsString({ message: 'El título debe ser texto.' })
  @MinLength(1, { message: 'El título es obligatorio.' })
  @Matches(/\S/, { message: 'El título no puede contener solo espacios.' })
  @MaxLength(120, { message: 'El título no puede superar los 120 caracteres.' })
  title: string;

  @IsString({ message: 'El contenido debe ser texto.' })
  @MinLength(1, { message: 'El contenido es obligatorio.' })
  @Matches(/\S/, { message: 'El contenido no puede contener solo espacios.' })
  content: string;

  @IsOptional()
  @IsArray({ message: 'Las palabras clave deben enviarse como una lista.' })
  @IsString({
    each: true,
    message: 'Cada palabra clave debe ser texto.',
  })
  keywords?: string[];

  @IsOptional()
  @IsInt({ message: 'La prioridad debe ser un número entero.' })
  priority?: number;

  @IsOptional()
  @IsBoolean({ message: 'El estado activo debe ser booleano.' })
  isEnabled?: boolean;
}

export class UpdateLorebookEntryDto {
  @IsOptional()
  @IsString({ message: 'El título debe ser texto.' })
  @MinLength(1, { message: 'El título no puede estar vacío.' })
  @Matches(/\S/, { message: 'El título no puede contener solo espacios.' })
  @MaxLength(120, { message: 'El título no puede superar los 120 caracteres.' })
  title?: string;

  @IsOptional()
  @IsString({ message: 'El contenido debe ser texto.' })
  @MinLength(1, { message: 'El contenido no puede estar vacío.' })
  @Matches(/\S/, { message: 'El contenido no puede contener solo espacios.' })
  content?: string;

  @IsOptional()
  @IsArray({ message: 'Las palabras clave deben enviarse como una lista.' })
  @IsString({
    each: true,
    message: 'Cada palabra clave debe ser texto.',
  })
  keywords?: string[];

  @IsOptional()
  @IsInt({ message: 'La prioridad debe ser un número entero.' })
  priority?: number;

  @IsOptional()
  @IsBoolean({ message: 'El estado activo debe ser booleano.' })
  isEnabled?: boolean;
}
