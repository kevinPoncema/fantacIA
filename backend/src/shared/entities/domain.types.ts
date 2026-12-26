export type ChatMode = 'standard_chat' | 'roleplay_game';
export type CharacterVisibility = 'public' | 'private';
export type CharacterStatus = 'active' | 'archived';
export type AvatarSource = 'external_url' | 's3_storage' | 'ai_generated';
export type SubjectPresentation = 'male' | 'female' | 'non_binary';
export type ChatCharacterRole = 'game_master' | 'primary' | 'companion';
export type MessageSenderRole = 'user' | 'assistant' | 'system';
export type MessageStatus = 'valid' | 'invalidated' | 'failed' | 'incomplete';
export type DiceBiasMode = 'fair' | 'favorable' | 'epic';
export type DiceOutcome = 'success' | 'partial_success' | 'failure';

export interface ImageGenerationMeta {
  subjectPresentation: SubjectPresentation;
  description?: string | null;
  styleKey: 'classic_bw_manga' | 'flat_color_line_art' | 'vibrant_cartoon';
  referenceImageReference?: string | null;
}

export interface MessageDiceRollEvent {
  sides: number;
  rawRolls: number[];
  chosenRoll: number;
  modifier: number;
  total: number;
  difficulty?: number | null;
  biasMode: DiceBiasMode;
  outcome: DiceOutcome;
  reason?: string | null;
}

export interface MessageStateChangeEvent {
  target: 'attribute' | 'inventory' | 'location' | 'objective' | 'status' | 'npc';
  key?: string;
  delta?: number;
  summary?: string;
}

export interface MessageRpgEvent {
  diceRoll?: MessageDiceRollEvent | null;
  stateChanges?: MessageStateChangeEvent[];
}
