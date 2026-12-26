export type SseStatusStage =
  | 'preparing_scene'
  | 'building_context'
  | 'compacting_memory'
  | 'awaiting_model'
  | 'updating_game_state';

export type SseFinishReason = 'stop' | 'length' | 'aborted';

export interface SseStatusEvent {
  event: 'status';
  payload: {
    stage: SseStatusStage;
  };
}

export interface SseTokenEvent {
  event: 'token';
  payload: {
    content: string;
  };
}

export interface SseUsageEvent {
  event: 'usage';
  payload: {
    providerModelId: string;
    promptTokens: number | null;
    completionTokens: number | null;
    estimatedCostUsd: string | null;
  };
}

export interface SseDoneEvent {
  event: 'done';
  payload: {
    messageId: string;
    status: 'valid' | 'incomplete';
    chatCharacterId: string | null;
    finishReason: SseFinishReason;
  };
}

export interface SseGameStatePayload {
  chatId: string;
  location: string | null;
  currentObjective: string | null;
  attributes: Array<{
    key: string;
    name: string;
    description?: string | null;
    currentValue: number;
    maxValue?: number | null;
  }>;
  inventory: Array<{
    name: string;
    quantity: number;
    description?: string | null;
    numericProps?: Record<string, number>;
  }>;
  npcNotes: Array<{
    name: string;
    note: string;
  }>;
  activeStatuses: string[];
  canRevertLastTurn: boolean;
  updatedAt: string;
}

export interface SseRpgEventPayload {
  diceRoll?: {
    sides: number;
    rawRolls: number[];
    chosenRoll: number;
    modifier: number;
    total: number;
    difficulty?: number | null;
    biasMode: 'fair' | 'favorable' | 'epic';
    outcome: 'success' | 'partial_success' | 'failure';
    reason?: string | null;
  } | null;
  stateChanges?: Array<{
    target: 'attribute' | 'inventory' | 'location' | 'objective' | 'status' | 'npc';
    key?: string;
    delta?: number;
    summary?: string;
  }>;
}

export interface SseGameStateUpdatedEvent {
  event: 'game_state_updated';
  payload: {
    gameState: SseGameStatePayload;
    rpgEvent: SseRpgEventPayload | null;
  };
}

export interface SseErrorEvent {
  event: 'error';
  payload: {
    code: string;
    retryable: boolean;
    message: string;
    failedMessageId?: string;
  };
}

export type SseStreamEvent =
  | SseStatusEvent
  | SseTokenEvent
  | SseUsageEvent
  | SseDoneEvent
  | SseGameStateUpdatedEvent
  | SseErrorEvent;
