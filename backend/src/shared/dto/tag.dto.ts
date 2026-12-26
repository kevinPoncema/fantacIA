import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateTagDto {
  @IsString({ message: 'El nombre de la etiqueta debe ser texto.' })
  @MinLength(1, { message: 'El nombre de la etiqueta es obligatorio.' })
  @MaxLength(50, {
    message: 'El nombre de la etiqueta no puede superar los 50 caracteres.',
  })
  name: string;

  @IsOptional()
  @IsString({ message: 'El slug debe ser texto.' })
  @MaxLength(60, { message: 'El slug no puede superar los 60 caracteres.' })
  slug?: string;
}
