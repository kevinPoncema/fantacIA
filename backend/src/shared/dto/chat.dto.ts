import {
  IsBoolean,
  IsIn,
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
import type { ChatCharacterRole, DiceBiasMode } from '../entities/domain.types';

const DICE_BIAS_MODES: readonly DiceBiasMode[] = ['fair', 'favorable', 'epic'];
const CHAT_CHARACTER_ROLES: readonly ChatCharacterRole[] = [
  'game_master',
  'primary',
  'companion',
];

export class UpdateChatDto {
  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El título debe ser texto.' })
  @MaxLength(160, { message: 'El título no puede superar los 160 caracteres.' })
  title?: string | null;

  @IsOptional()
  @IsString({ message: 'El proveedor debe ser texto.' })
  activeProvider?: string;

  @IsOptional()
  @IsString({ message: 'La clave del modelo debe ser texto.' })
  @MaxLength(80, {
    message: 'La clave del modelo no puede superar los 80 caracteres.',
  })
  activeModelKey?: string;

  @IsOptional()
  @IsInt({ message: 'El límite de tokens debe ser un número entero.' })
  @Min(1, { message: 'El límite de tokens debe ser mayor que cero.' })
  maxOutputTokens?: number;

  @IsOptional()
  @IsIn(DICE_BIAS_MODES, { message: 'El modo de dado no es válido.' })
  diceBiasMode?: DiceBiasMode;
}

export class AddChatCharacterDto {
  @IsUUID('4', { message: 'El ID del personaje debe ser un UUID v4 válido.' })
  characterId: string;

  @IsOptional()
  @IsIn(CHAT_CHARACTER_ROLES, { message: 'El rol en el chat no es válido.' })
  roleInChat?: ChatCharacterRole;

  @IsOptional()
  @IsBoolean({ message: 'El estado activo en escena debe ser booleano.' })
  isActiveInScene?: boolean;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'Las notas locales deben ser texto.' })
  localNotes?: string | null;
}

export class UpdateChatCharacterDto {
  @IsOptional()
  @IsIn(CHAT_CHARACTER_ROLES, { message: 'El rol en el chat no es válido.' })
  roleInChat?: ChatCharacterRole;

  @IsOptional()
  @IsBoolean({ message: 'El estado activo en escena debe ser booleano.' })
  isActiveInScene?: boolean;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'Las notas locales deben ser texto.' })
  localNotes?: string | null;
}

export class ContinueInNewChatDto {
  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El título debe ser texto.' })
  @MaxLength(160, { message: 'El título no puede superar los 160 caracteres.' })
  title?: string | null;

  @IsString({ message: 'El resumen inicial debe ser texto.' })
  @MinLength(1, { message: 'El resumen inicial no puede estar vacío.' })
  @Matches(/\S/, {
    message: 'El resumen inicial no puede contener solo espacios.',
  })
  @MaxLength(12000, {
    message: 'El resumen inicial no puede superar los 12000 caracteres.',
  })
  summaryText: string;
}
