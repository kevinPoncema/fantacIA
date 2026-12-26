import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type {
  AvatarSource,
  CharacterVisibility,
  ChatMode,
  SubjectPresentation,
} from '../entities/domain.types';

const CHAT_MODES: readonly ChatMode[] = ['standard_chat', 'roleplay_game'];
const CHARACTER_VISIBILITIES: readonly CharacterVisibility[] = [
  'public',
  'private',
];
const AVATAR_SOURCES: readonly AvatarSource[] = [
  'external_url',
  's3_storage',
  'ai_generated',
];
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

export class ImageGenerationMetaDto {
  @IsIn(SUBJECT_PRESENTATIONS, {
    message: 'La presentación del personaje no es válida.',
  })
  subjectPresentation: SubjectPresentation;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La descripción visual debe ser texto.' })
  description?: string | null;

  @IsIn(IMAGE_STYLE_KEYS, { message: 'El estilo de imagen no es válido.' })
  styleKey: (typeof IMAGE_STYLE_KEYS)[number];

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La referencia de imagen debe ser texto.' })
  referenceImageReference?: string | null;
}

export class CreateCharacterDto {
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(1, { message: 'El nombre del personaje es obligatorio.' })
  @Matches(/\S/, { message: 'El nombre del personaje no puede contener solo espacios.' })
  @MaxLength(80, { message: 'El nombre no puede superar los 80 caracteres.' })
  name: string;

  @IsString({ message: 'La introducción debe ser texto.' })
  @MinLength(1, { message: 'La introducción es obligatoria.' })
  @Matches(/\S/, { message: 'La introducción no puede contener solo espacios.' })
  introduction: string;

  @IsString({ message: 'La personalidad debe ser texto.' })
  @MinLength(1, { message: 'La personalidad es obligatoria.' })
  @Matches(/\S/, { message: 'La personalidad no puede contener solo espacios.' })
  personality: string;

  @IsString({ message: 'El mensaje de bienvenida debe ser texto.' })
  @MinLength(1, { message: 'El mensaje de bienvenida es obligatorio.' })
  @Matches(/\S/, {
    message: 'El mensaje de bienvenida no puede contener solo espacios.',
  })
  welcomeMessage: string;

  @IsIn(CHAT_MODES, { message: 'El modo sugerido no es válido.' })
  suggestedMode: ChatMode;

  @IsIn(CHARACTER_VISIBILITIES, { message: 'La visibilidad no es válida.' })
  visibility: CharacterVisibility;

  @IsOptional()
  @IsBoolean({ message: 'El permiso de derivados debe ser booleano.' })
  allowDerivatives?: boolean;

  @IsIn(AVATAR_SOURCES, { message: 'El origen del avatar no es válido.' })
  avatarSource: AvatarSource;

  @IsString({ message: 'La referencia del avatar debe ser texto.' })
  @MinLength(1, { message: 'La referencia del avatar es obligatoria.' })
  @Matches(/\S/, {
    message: 'La referencia del avatar no puede contener solo espacios.',
  })
  avatarReference: string;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @ValidateNested()
  @Type(() => ImageGenerationMetaDto)
  imageGenerationMeta?: ImageGenerationMetaDto | null;

  @IsOptional()
  @IsArray({ message: 'Las etiquetas deben enviarse como una lista.' })
  @IsUUID('4', {
    each: true,
    message: 'Cada identificador de etiqueta debe ser un UUID v4 válido.',
  })
  tagIds?: string[];
}

export class UpdateCharacterDto {
  @IsOptional()
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(1, { message: 'El nombre del personaje no puede estar vacío.' })
  @Matches(/\S/, { message: 'El nombre del personaje no puede contener solo espacios.' })
  @MaxLength(80, { message: 'El nombre no puede superar los 80 caracteres.' })
  name?: string;

  @IsOptional()
  @IsString({ message: 'La introducción debe ser texto.' })
  @MinLength(1, { message: 'La introducción no puede estar vacía.' })
  @Matches(/\S/, { message: 'La introducción no puede contener solo espacios.' })
  introduction?: string;

  @IsOptional()
  @IsString({ message: 'La personalidad debe ser texto.' })
  @MinLength(1, { message: 'La personalidad no puede estar vacía.' })
  @Matches(/\S/, { message: 'La personalidad no puede contener solo espacios.' })
  personality?: string;

  @IsOptional()
  @IsString({ message: 'El mensaje de bienvenida debe ser texto.' })
  @MinLength(1, { message: 'El mensaje de bienvenida no puede estar vacío.' })
  @Matches(/\S/, {
    message: 'El mensaje de bienvenida no puede contener solo espacios.',
  })
  welcomeMessage?: string;

  @IsOptional()
  @IsIn(CHAT_MODES, { message: 'El modo sugerido no es válido.' })
  suggestedMode?: ChatMode;

  @IsOptional()
  @IsIn(CHARACTER_VISIBILITIES, { message: 'La visibilidad no es válida.' })
  visibility?: CharacterVisibility;

  @IsOptional()
  @IsBoolean({ message: 'El permiso de derivados debe ser booleano.' })
  allowDerivatives?: boolean;

  @IsOptional()
  @IsIn(AVATAR_SOURCES, { message: 'El origen del avatar no es válido.' })
  avatarSource?: AvatarSource;

  @IsOptional()
  @IsString({ message: 'La referencia del avatar debe ser texto.' })
  @MinLength(1, { message: 'La referencia del avatar no puede estar vacía.' })
  @Matches(/\S/, {
    message: 'La referencia del avatar no puede contener solo espacios.',
  })
  avatarReference?: string;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @ValidateNested()
  @Type(() => ImageGenerationMetaDto)
  imageGenerationMeta?: ImageGenerationMetaDto | null;

  @IsOptional()
  @IsArray({ message: 'Las etiquetas deben enviarse como una lista.' })
  @IsUUID('4', {
    each: true,
    message: 'Cada identificador de etiqueta debe ser un UUID v4 válido.',
  })
  tagIds?: string[];
}
