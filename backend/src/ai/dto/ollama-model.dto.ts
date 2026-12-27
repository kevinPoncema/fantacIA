import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const OLLAMA_MODEL_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/;

export class OllamaModelNameDto {
  @IsString({ message: 'El nombre del modelo debe ser texto.' })
  @MinLength(1, { message: 'Debes indicar el nombre del modelo.' })
  @MaxLength(120, {
    message: 'El nombre del modelo no puede superar 120 caracteres.',
  })
  @Matches(OLLAMA_MODEL_NAME_PATTERN, {
    message:
      'El nombre del modelo solo puede contener letras, números y . _ : / -.',
  })
  modelName!: string;
}
