import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  chatsApi,
  roleplayApi,
  type CreateDiceRollPayload,
  type ListChatsParams,
  type UpdateChatPayload,
  type UpdateGameStatePayload,
} from '@/api/chats.api';
import type {
  ChatDetail,
  ChatListItem,
  ChatUsageResponse,
  GameStateRecord,
  MemorySummaryRecord,
  MessageRecord,
  PaginationMeta,
  SignedDiceRollResponse,
} from '@/types/api.types';

const INITIAL_MESSAGES_LIMIT = 50;
const OLDER_MESSAGES_BATCH_LIMIT = 100;

export const useChatsStore = defineStore('chats', () => {
  const chats = ref<ChatListItem[]>([]);
  const paginationMeta = ref<PaginationMeta>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const activeChat = ref<ChatDetail | null>(null);
  const messages = ref<MessageRecord[]>([]);
  const hasMoreMessages = ref(false);
  const isLoadingOlderMessages = ref(false);
  const summaries = ref<MemorySummaryRecord[]>([]);
  const usage = ref<ChatUsageResponse | null>(null);
  const isLoading = ref(false);

  async function loadChats(params: ListChatsParams = {}): Promise<void> {
    isLoading.value = true;
    try {
      const response = await chatsApi.list(params);
      chats.value = response.items;
      paginationMeta.value = response.meta;
    } finally {
      isLoading.value = false;
    }
  }

  async function loadChatWorkspace(chatId: string): Promise<ChatDetail> {
    isLoading.value = true;
    hasMoreMessages.value = false;
    isLoadingOlderMessages.value = false;
    try {
      const [detail, messagesPage] = await Promise.all([
        chatsApi.get(chatId),
        chatsApi.listMessages(chatId, { limit: INITIAL_MESSAGES_LIMIT }),
      ]);
      activeChat.value = detail;
      messages.value = messagesPage.items;
      hasMoreMessages.value = messagesPage.meta.hasMore;
      return detail;
    } finally {
      isLoading.value = false;
    }
  }

  async function refreshMessages(chatId: string): Promise<void> {
    const messagesPage = await chatsApi.listMessages(chatId, {
      limit: INITIAL_MESSAGES_LIMIT,
    });
    messages.value = messagesPage.items;
    hasMoreMessages.value = messagesPage.meta.hasMore;
  }

  async function loadOlderMessages(chatId: string): Promise<number> {
    if (isLoadingOlderMessages.value || !hasMoreMessages.value) {
      return 0;
    }
    const oldestPersistedMessage = messages.value.find(
      (entry) => !entry.id.startsWith('optimistic-'),
    );
    if (!oldestPersistedMessage) {
      hasMoreMessages.value = false;
      return 0;
    }

    isLoadingOlderMessages.value = true;
    try {
      const olderPage = await chatsApi.listMessages(chatId, {
        beforeSequence: oldestPersistedMessage.sequence,
        limit: OLDER_MESSAGES_BATCH_LIMIT,
      });
      hasMoreMessages.value = olderPage.meta.hasMore;

      const existingIds = new Set(messages.value.map((entry) => entry.id));
      const newOlderMessages = olderPage.items.filter(
        (entry) => !existingIds.has(entry.id),
      );
      if (newOlderMessages.length > 0) {
        messages.value = [...newOlderMessages, ...messages.value];
      }
      return newOlderMessages.length;
    } finally {
      isLoadingOlderMessages.value = false;
    }
  }

  async function loadUsage(chatId: string): Promise<ChatUsageResponse> {
    const response = await chatsApi.getUsage(chatId);
    usage.value = response;
    return response;
  }

  async function loadSummaries(chatId: string): Promise<MemorySummaryRecord[]> {
    const response = await chatsApi.listSummaries(chatId);
    summaries.value = response.items;
    return response.items;
  }

  async function compactMemory(chatId: string): Promise<MemorySummaryRecord | undefined> {
    const created = await chatsApi.compactMemory(chatId);
    if (created) {
      summaries.value.push(created);
    }
    return created;
  }

  async function updateChat(chatId: string, payload: UpdateChatPayload): Promise<ChatDetail> {
    const updated = await chatsApi.update(chatId, payload);
    activeChat.value = updated;
    return updated;
  }

  async function deleteChat(chatId: string): Promise<void> {
    await chatsApi.remove(chatId);
    chats.value = chats.value.filter((entry) => entry.id !== chatId);
    if (activeChat.value?.id === chatId) {
      activeChat.value = null;
      messages.value = [];
      hasMoreMessages.value = false;
      isLoadingOlderMessages.value = false;
    }
  }

  return {
    chats,
    paginationMeta,
    activeChat,
    messages,
    hasMoreMessages,
    isLoadingOlderMessages,
    summaries,
    usage,
    isLoading,
    loadChats,
    loadChatWorkspace,
    refreshMessages,
    loadOlderMessages,
    loadUsage,
    loadSummaries,
    compactMemory,
    updateChat,
    deleteChat,
  };
});

export const useRoleplayStore = defineStore('roleplay', () => {
  const gameState = ref<GameStateRecord | null>(null);
  const pendingRoll = ref<SignedDiceRollResponse | null>(null);
  const hasManualEditsThisTurn = ref(false);
  const isRolling = ref(false);

  async function loadGameState(chatId: string): Promise<GameStateRecord> {
    const state = await roleplayApi.getGameState(chatId);
    gameState.value = state;
    return state;
  }

  async function saveGameState(
    chatId: string,
    payload: UpdateGameStatePayload,
  ): Promise<GameStateRecord> {
    const updated = await roleplayApi.updateGameState(chatId, payload);
    gameState.value = updated;
    hasManualEditsThisTurn.value = true;
    return updated;
  }

  function applyStreamGameState(updated: GameStateRecord): void {
    gameState.value = updated;
    hasManualEditsThisTurn.value = false;
  }

  async function rollDice(
    chatId: string,
    payload: CreateDiceRollPayload,
  ): Promise<SignedDiceRollResponse> {
    isRolling.value = true;
    try {
      const signedResult = await roleplayApi.rollDice(chatId, payload);
      pendingRoll.value = signedResult;
      return signedResult;
    } finally {
      isRolling.value = false;
    }
  }

  function clearPendingRoll(): void {
    pendingRoll.value = null;
  }

  function reset(): void {
    gameState.value = null;
    pendingRoll.value = null;
    hasManualEditsThisTurn.value = false;
  }

  return {
    gameState,
    pendingRoll,
    hasManualEditsThisTurn,
    isRolling,
    loadGameState,
    saveGameState,
    applyStreamGameState,
    rollDice,
    clearPendingRoll,
    reset,
  };
});
