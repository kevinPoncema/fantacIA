import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import type { SubjectPresentation } from '../entities/domain.types';

export const UPLOAD_PURPOSES = [
  'character_avatar',
  'character_reference',
  'user_avatar',
] as const;

export type MediaUploadPurpose = (typeof UPLOAD_PURPOSES)[number];

const SUBJECT_PRESENTATIONS: readonly SubjectPresentation[] = [
  'male',
  'female',
  'non_binary',
];
const IMAGE_STYLE_KEYS = [
  'classic_bw_manga',
  'flat_color_line_art',
  'vibrant_cartoon',
] as const;

export class UploadMediaDto {
  @IsIn(UPLOAD_PURPOSES, { message: 'El propósito de la imagen no es válido.' })
  purpose: MediaUploadPurpose;
}

export class GenerateImageDto {
  @IsString({ message: 'El proveedor debe ser texto.' })
  provider: string;

  @IsString({ message: 'La clave del modelo debe ser texto.' })
  @MaxLength(80, {
    message: 'La clave del modelo no puede superar los 80 caracteres.',
  })
  modelKey: string;

  @IsBoolean({
    message: 'La confirmación de costos debe ser un valor booleano.',
  })
  costAcknowledged: boolean;

  @IsIn(SUBJECT_PRESENTATIONS, {
    message: 'La presentación del personaje no es válida.',
  })
  subjectPresentation: SubjectPresentation;

  @IsIn(IMAGE_STYLE_KEYS, { message: 'El estilo de imagen no es válido.' })
  styleKey: (typeof IMAGE_STYLE_KEYS)[number];

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La descripción debe ser texto.' })
  description?: string | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La imagen de referencia debe ser texto.' })
  referenceImageReference?: string | null;
}
