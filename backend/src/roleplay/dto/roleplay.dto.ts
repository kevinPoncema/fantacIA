import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type {
  ChatCharacterRole,
  DiceBiasMode,
} from '../../shared/entities/domain.types';

const CHAT_CHARACTER_ROLES: readonly ChatCharacterRole[] = [
  'game_master',
  'primary',
  'companion',
];
const DICE_BIAS_MODES: readonly DiceBiasMode[] = ['fair', 'favorable', 'epic'];

export class RoleplayParticipantDto {
  @IsUUID('4', { message: 'El ID del personaje debe ser un UUID v4 válido.' })
  characterId: string;

  @IsOptional()
  @IsIn(CHAT_CHARACTER_ROLES, { message: 'El rol en la partida no es válido.' })
  roleInChat?: ChatCharacterRole;

  @IsOptional()
  @IsBoolean({ message: 'El estado activo en escena debe ser booleano.' })
  isActiveInScene?: boolean;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'Las notas locales deben ser texto.' })
  localNotes?: string | null;
}

export class GameStateAttributeDto {
  @IsString({ message: 'La clave del atributo debe ser texto.' })
  @MinLength(1, { message: 'La clave del atributo es obligatoria.' })
  key: string;

  @IsString({ message: 'El nombre del atributo debe ser texto.' })
  @MinLength(1, { message: 'El nombre del atributo es obligatorio.' })
  name: string;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La descripción del atributo debe ser texto.' })
  description?: string | null;

  @IsNumber({}, { message: 'El valor actual debe ser numérico.' })
  currentValue: number;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsNumber({}, { message: 'El valor máximo debe ser numérico.' })
  maxValue?: number | null;
}

export class GameStateInventoryItemDto {
  @IsString({ message: 'El nombre del objeto debe ser texto.' })
  @MinLength(1, { message: 'El nombre del objeto es obligatorio.' })
  name: string;

  @IsInt({ message: 'La cantidad debe ser un número entero.' })
  @Min(0, { message: 'La cantidad no puede ser negativa.' })
  quantity: number;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La descripción del objeto debe ser texto.' })
  description?: string | null;

  @IsOptional()
  @IsObject({ message: 'Las propiedades numéricas deben ser un objeto.' })
  numericProps?: Record<string, number>;
}

export class GameStateNpcNoteDto {
  @IsString({ message: 'El nombre del NPC debe ser texto.' })
  @MinLength(1, { message: 'El nombre del NPC es obligatorio.' })
  name: string;

  @IsString({ message: 'La nota del NPC debe ser texto.' })
  note: string;
}

export class UpdateGameStateDto {
  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La ubicación debe ser texto.' })
  @MaxLength(160, { message: 'La ubicación no puede superar los 160 caracteres.' })
  location?: string | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El objetivo actual debe ser texto.' })
  currentObjective?: string | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El escenario inicial debe ser texto.' })
  initialScenario?: string | null;

  @IsOptional()
  @IsArray({ message: 'Los atributos deben enviarse como una lista.' })
  @ValidateNested({ each: true })
  @Type(() => GameStateAttributeDto)
  attributes?: GameStateAttributeDto[];

  @IsOptional()
  @IsArray({ message: 'El inventario debe enviarse como una lista.' })
  @ValidateNested({ each: true })
  @Type(() => GameStateInventoryItemDto)
  inventory?: GameStateInventoryItemDto[];

  @IsOptional()
  @IsArray({ message: 'Las notas de NPCs deben enviarse como una lista.' })
  @ValidateNested({ each: true })
  @Type(() => GameStateNpcNoteDto)
  npcNotes?: GameStateNpcNoteDto[];

  @IsOptional()
  @IsArray({ message: 'Los estados activos deben enviarse como una lista.' })
  @IsString({ each: true, message: 'Cada estado activo debe ser texto.' })
  activeStatuses?: string[];
}

export class CreateRoleplayChatDto {
  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El título debe ser texto.' })
  @MaxLength(160, { message: 'El título no puede superar los 160 caracteres.' })
  title?: string | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsUUID('4', { message: 'El ID de persona debe ser un UUID v4 válido.' })
  personaId?: string | null;

  @IsArray({ message: 'Los participantes deben enviarse como una lista.' })
  @ArrayMinSize(1, { message: 'Debes incluir al menos un participante.' })
  @ValidateNested({ each: true })
  @Type(() => RoleplayParticipantDto)
  participants: RoleplayParticipantDto[];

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
  @IsIn(DICE_BIAS_MODES, { message: 'El modo de dado no es válido.' })
  diceBiasMode?: DiceBiasMode;

  @IsOptional()
  @IsBoolean({
    message: 'La opción de mensaje de bienvenida debe ser booleana.',
  })
  includeWelcomeMessage?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateGameStateDto)
  initialGameState?: UpdateGameStateDto;
}

export class CreateDiceRollDto {
  @IsOptional()
  @IsInt({ message: 'Las caras del dado deben ser un entero.' })
  @Min(2, { message: 'El dado debe tener al menos 2 caras.' })
  @Max(100, { message: 'El dado no puede tener más de 100 caras.' })
  sides?: number;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'La clave del atributo debe ser texto.' })
  attributeKey?: string | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsInt({ message: 'La dificultad debe ser un número entero.' })
  @Min(1, { message: 'La dificultad debe ser positiva.' })
  difficulty?: number | null;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El motivo de la tirada debe ser texto.' })
  @MaxLength(200, { message: 'El motivo no puede superar los 200 caracteres.' })
  reason?: string | null;
}

export class ExecuteRoleplayTurnDto {
  @IsString({ message: 'El mensaje debe ser texto.' })
  @MinLength(1, { message: 'El mensaje no puede estar vacío.' })
  @Matches(/\S/, { message: 'El mensaje no puede contener solo espacios.' })
  content: string;

  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El token de tirada debe ser texto.' })
  rollToken?: string | null;
}

export class RetryRoleplayTurnDto {
  @IsOptional()
  @ValidateIf((_, candidateValue: unknown) => candidateValue !== null)
  @IsString({ message: 'El token de tirada debe ser texto.' })
  rollToken?: string | null;
}

export class EditLastRoleplayUserMessageDto {
  @IsString({ message: 'El mensaje editado debe ser texto.' })
  @MinLength(1, { message: 'El mensaje editado no puede estar vacío.' })
  @Matches(/\S/, {
    message: 'El mensaje editado no puede contener solo espacios.',
  })
  content: string;
}
