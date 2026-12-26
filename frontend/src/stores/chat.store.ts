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
    try {
      const [detail, messagesPage] = await Promise.all([
        chatsApi.get(chatId),
        chatsApi.listMessages(chatId, { limit: 150 }),
      ]);
      activeChat.value = detail;
      messages.value = messagesPage.items;
      return detail;
    } finally {
      isLoading.value = false;
    }
  }

  async function refreshMessages(chatId: string): Promise<void> {
    const messagesPage = await chatsApi.listMessages(chatId, { limit: 150 });
    messages.value = messagesPage.items;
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
    }
  }

  return {
    chats,
    paginationMeta,
    activeChat,
    messages,
    summaries,
    usage,
    isLoading,
    loadChats,
    loadChatWorkspace,
    refreshMessages,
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
