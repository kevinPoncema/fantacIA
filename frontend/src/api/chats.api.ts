import type {
  AiProvider,
  ChatCharacterRole,
  ChatCharacterSummary,
  ChatDetail,
  ChatListItem,
  ChatMode,
  ChatUsageResponse,
  CreateRoleplayChatResponse,
  CreateStandardChatResponse,
  DiceBiasMode,
  EditLastUserResponse,
  GameAttribute,
  GameInventoryItem,
  GameNpcNote,
  GameStateRecord,
  MemoryDigestResponse,
  MemorySummaryRecord,
  MessagesPageResponse,
  PaginatedResponse,
  SignedDiceRollResponse,
} from '@/types/api.types';
import { apiRequest } from './http-client';
import { consumePostSseStream, type SseStreamCallbacks } from './sse-client';

export interface ListChatsParams {
  mode?: ChatMode;
  search?: string;
  page?: number;
  limit?: number;
}

export interface UpdateChatPayload {
  title?: string | null;
  activeProvider?: AiProvider;
  activeModelKey?: string;
  maxOutputTokens?: number;
  diceBiasMode?: DiceBiasMode;
}

export interface AddChatCharacterPayload {
  characterId: string;
  roleInChat: ChatCharacterRole;
  isActiveInScene: boolean;
  localNotes?: string | null;
}

export interface UpdateChatCharacterPayload {
  roleInChat?: ChatCharacterRole;
  isActiveInScene?: boolean;
  localNotes?: string | null;
}

export const chatsApi = {
  list(params: ListChatsParams = {}): Promise<PaginatedResponse<ChatListItem>> {
    const query = new URLSearchParams();
    if (params.mode) query.set('mode', params.mode);
    if (params.search) query.set('search', params.search);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return apiRequest<PaginatedResponse<ChatListItem>>(`/api/chats${suffix}`);
  },
  get(chatId: string): Promise<ChatDetail> {
    return apiRequest<ChatDetail>(`/api/chats/${chatId}`);
  },
  update(chatId: string, payload: UpdateChatPayload): Promise<ChatDetail> {
    return apiRequest<ChatDetail>(`/api/chats/${chatId}`, {
      method: 'PATCH',
      body: payload,
    });
  },
  remove(chatId: string): Promise<void> {
    return apiRequest<void>(`/api/chats/${chatId}`, { method: 'DELETE' });
  },
  listMessages(
    chatId: string,
    params: {
      includeInvalidated?: boolean;
      includeFailed?: boolean;
      afterSequence?: number;
      beforeSequence?: number;
      limit?: number;
    } = {},
  ): Promise<MessagesPageResponse> {
    const query = new URLSearchParams();
    if (params.includeInvalidated) query.set('includeInvalidated', 'true');
    if (params.includeFailed) query.set('includeFailed', 'true');
    if (params.afterSequence !== undefined) query.set('afterSequence', String(params.afterSequence));
    if (params.beforeSequence !== undefined) query.set('beforeSequence', String(params.beforeSequence));
    if (params.limit) query.set('limit', String(params.limit));
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return apiRequest<MessagesPageResponse>(`/api/chats/${chatId}/messages${suffix}`);
  },
  listSummaries(chatId: string): Promise<{ items: MemorySummaryRecord[] }> {
    return apiRequest<{ items: MemorySummaryRecord[] }>(`/api/chats/${chatId}/summaries`);
  },
  compactMemory(chatId: string): Promise<MemorySummaryRecord | undefined> {
    return apiRequest<MemorySummaryRecord | undefined>(
      `/api/chats/${chatId}/summaries/compact`,
      { method: 'POST' },
    );
  },
  generateMemoryDigest(chatId: string): Promise<MemoryDigestResponse> {
    return apiRequest<MemoryDigestResponse>(
      `/api/chats/${chatId}/summaries/digest`,
      { method: 'POST' },
    );
  },
  getUsage(chatId: string): Promise<ChatUsageResponse> {
    return apiRequest<ChatUsageResponse>(`/api/chats/${chatId}/usage`);
  },
  listCharacters(chatId: string): Promise<{ items: ChatCharacterSummary[] }> {
    return apiRequest<{ items: ChatCharacterSummary[] }>(`/api/chats/${chatId}/characters`);
  },
  addCharacter(chatId: string, payload: AddChatCharacterPayload): Promise<ChatCharacterSummary> {
    return apiRequest<ChatCharacterSummary>(`/api/chats/${chatId}/characters`, {
      method: 'POST',
      body: payload,
    });
  },
  updateCharacter(
    chatId: string,
    chatCharacterId: string,
    payload: UpdateChatCharacterPayload,
  ): Promise<ChatCharacterSummary> {
    return apiRequest<ChatCharacterSummary>(
      `/api/chats/${chatId}/characters/${chatCharacterId}`,
      { method: 'PATCH', body: payload },
    );
  },
  removeCharacter(chatId: string, chatCharacterId: string): Promise<void> {
    return apiRequest<void>(`/api/chats/${chatId}/characters/${chatCharacterId}`, {
      method: 'DELETE',
    });
  },
};

export interface CreateStandardChatPayload {
  title?: string;
  characterIds: string[];
  personaId?: string | null;
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  includeWelcomeMessage: boolean;
}

export const characterChatApi = {
  create(payload: CreateStandardChatPayload): Promise<CreateStandardChatResponse> {
    return apiRequest<CreateStandardChatResponse>('/api/character-chat/chats', {
      method: 'POST',
      body: payload,
    });
  },
  continueInNewChat(
    chatId: string,
    payload: { title?: string | null; summaryText: string },
  ): Promise<CreateStandardChatResponse> {
    return apiRequest<CreateStandardChatResponse>(
      `/api/character-chat/chats/${chatId}/continue`,
      {
        method: 'POST',
        body: payload,
      },
    );
  },
  streamMessage(
    chatId: string,
    content: string,
    signal: AbortSignal,
    callbacks: SseStreamCallbacks,
  ): Promise<void> {
    return consumePostSseStream(
      `/api/character-chat/chats/${chatId}/messages/stream`,
      { content },
      signal,
      callbacks,
    );
  },
  retryStream(
    chatId: string,
    signal: AbortSignal,
    callbacks: SseStreamCallbacks,
  ): Promise<void> {
    return consumePostSseStream(
      `/api/character-chat/chats/${chatId}/messages/retry/stream`,
      {},
      signal,
      callbacks,
    );
  },
  regenerateStream(
    chatId: string,
    signal: AbortSignal,
    callbacks: SseStreamCallbacks,
  ): Promise<void> {
    return consumePostSseStream(
      `/api/character-chat/chats/${chatId}/messages/regenerate/stream`,
      {},
      signal,
      callbacks,
    );
  },
  continueStream(
    chatId: string,
    signal: AbortSignal,
    callbacks: SseStreamCallbacks,
  ): Promise<void> {
    return consumePostSseStream(
      `/api/character-chat/chats/${chatId}/messages/continue/stream`,
      {},
      signal,
      callbacks,
    );
  },
  editLastUser(chatId: string, content: string): Promise<EditLastUserResponse> {
    return apiRequest<EditLastUserResponse>(
      `/api/character-chat/chats/${chatId}/messages/last-user`,
      { method: 'PATCH', body: { content } },
    );
  },
};

export interface CreateRoleplayChatPayload {
  title?: string;
  personaId?: string | null;
  participants: Array<{
    characterId: string;
    roleInChat: ChatCharacterRole;
    isActiveInScene: boolean;
    localNotes?: string | null;
  }>;
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  diceBiasMode: DiceBiasMode;
  includeWelcomeMessage: boolean;
  initialGameState: {
    location?: string | null;
    currentObjective?: string | null;
    initialScenario?: string | null;
    attributes: GameAttribute[];
    inventory: GameInventoryItem[];
    npcNotes: GameNpcNote[];
    activeStatuses: string[];
  };
}

export interface CreateDiceRollPayload {
  sides: number;
  attributeKey?: string | null;
  difficulty?: number | null;
  reason?: string | null;
}

export interface UpdateGameStatePayload {
  location?: string | null;
  currentObjective?: string | null;
  attributes?: GameAttribute[];
  inventory?: GameInventoryItem[];
  npcNotes?: GameNpcNote[];
  activeStatuses?: string[];
}

export const roleplayApi = {
  create(payload: CreateRoleplayChatPayload): Promise<CreateRoleplayChatResponse> {
    return apiRequest<CreateRoleplayChatResponse>('/api/roleplay/chats', {
      method: 'POST',
      body: payload,
    });
  },
  continueInNewChat(
    chatId: string,
    payload: { title?: string | null; summaryText: string },
  ): Promise<CreateRoleplayChatResponse> {
    return apiRequest<CreateRoleplayChatResponse>(
      `/api/roleplay/chats/${chatId}/continue`,
      {
        method: 'POST',
        body: payload,
      },
    );
  },
  getGameState(chatId: string): Promise<GameStateRecord> {
    return apiRequest<GameStateRecord>(`/api/roleplay/chats/${chatId}/game-state`);
  },
  updateGameState(chatId: string, payload: UpdateGameStatePayload): Promise<GameStateRecord> {
    return apiRequest<GameStateRecord>(`/api/roleplay/chats/${chatId}/game-state`, {
      method: 'PATCH',
      body: payload,
    });
  },
  rollDice(chatId: string, payload: CreateDiceRollPayload): Promise<SignedDiceRollResponse> {
    return apiRequest<SignedDiceRollResponse>(`/api/roleplay/chats/${chatId}/dice-rolls`, {
      method: 'POST',
      body: payload,
    });
  },
  streamTurn(
    chatId: string,
    content: string,
    rollToken: string | undefined,
    signal: AbortSignal,
    callbacks: SseStreamCallbacks,
  ): Promise<void> {
    return consumePostSseStream(
      `/api/roleplay/chats/${chatId}/turns/stream`,
      rollToken ? { content, rollToken } : { content },
      signal,
      callbacks,
    );
  },
  retryStream(
    chatId: string,
    rollToken: string | undefined,
    signal: AbortSignal,
    callbacks: SseStreamCallbacks,
  ): Promise<void> {
    return consumePostSseStream(
      `/api/roleplay/chats/${chatId}/turns/retry/stream`,
      rollToken ? { rollToken } : {},
      signal,
      callbacks,
    );
  },
  regenerateStream(
    chatId: string,
    signal: AbortSignal,
    callbacks: SseStreamCallbacks,
  ): Promise<void> {
    return consumePostSseStream(
      `/api/roleplay/chats/${chatId}/turns/regenerate/stream`,
      {},
      signal,
      callbacks,
    );
  },
  continueStream(
    chatId: string,
    signal: AbortSignal,
    callbacks: SseStreamCallbacks,
  ): Promise<void> {
    return consumePostSseStream(
      `/api/roleplay/chats/${chatId}/turns/continue/stream`,
      {},
      signal,
      callbacks,
    );
  },
  editLastUser(chatId: string, content: string): Promise<EditLastUserResponse> {
    return apiRequest<EditLastUserResponse>(
      `/api/roleplay/chats/${chatId}/turns/last-user`,
      { method: 'PATCH', body: { content } },
    );
  },
};
