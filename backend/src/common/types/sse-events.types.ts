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

export interface SseGameStateUpdatedEvent {
  event: 'game_state_updated';
  payload: {
    gameState: Record<string, unknown>;
    rpgEvent: Record<string, unknown> | null;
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
