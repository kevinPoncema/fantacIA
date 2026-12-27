import { ref } from 'vue';
import { characterChatApi, roleplayApi } from '@/api/chats.api';
import { ApiClientError } from '@/api/http-client';
import type { SseStreamCallbacks } from '@/api/sse-client';
import { useChatsStore, useRoleplayStore } from '@/stores/chat.store';
import type {
  ChatMode,
  RpgEventPayload,
  SseErrorEvent,
  SseStage,
  SseUsageEvent,
} from '@/types/api.types';

export interface ActiveStreamState {
  isStreaming: boolean;
  stage: SseStage | null;
  draftContent: string;
  draftUsage: SseUsageEvent | null;
  draftRpgEvent: RpgEventPayload | null;
  lastError: SseErrorEvent | null;
}

export function useChatStream(mode: ChatMode) {
  const chatsStore = useChatsStore();
  const roleplayStore = useRoleplayStore();

  const isStreaming = ref(false);
  const currentStage = ref<SseStage | null>(null);
  const draftContent = ref('');
  const draftUsage = ref<SseUsageEvent | null>(null);
  const draftRpgEvent = ref<RpgEventPayload | null>(null);
  const lastStreamError = ref<SseErrorEvent | null>(null);

  let activeAbortController: AbortController | null = null;

  function resetDraft(): void {
    currentStage.value = null;
    draftContent.value = '';
    draftUsage.value = null;
    draftRpgEvent.value = null;
    lastStreamError.value = null;
  }

  function buildCallbacks(
    chatId: string,
    onCompleted?: () => void,
  ): SseStreamCallbacks {
    return {
      onStatus(payload) {
        currentStage.value = payload.stage;
      },
      onToken(payload) {
        currentStage.value = null;
        draftContent.value += payload.content;
      },
      onUsage(payload) {
        draftUsage.value = payload;
      },
      onGameStateUpdated(payload) {
        roleplayStore.applyStreamGameState(payload.gameState);
        draftRpgEvent.value = payload.rpgEvent;
      },
      onDone() {
        currentStage.value = null;
        void chatsStore.refreshMessages(chatId);
        void chatsStore.loadUsage(chatId).catch(() => {});
        onCompleted?.();
      },
      onError(payload) {
        lastStreamError.value = payload;
        currentStage.value = null;
      },
    };
  }

  async function runStream(
    chatId: string,
    runner: (signal: AbortSignal, callbacks: SseStreamCallbacks) => Promise<void>,
    onCompleted?: () => void,
  ): Promise<void> {
    if (isStreaming.value) return;

    resetDraft();
    isStreaming.value = true;
    currentStage.value = 'preparing_scene';
    activeAbortController = new AbortController();

    try {
      await runner(activeAbortController.signal, buildCallbacks(chatId, onCompleted));
    } catch (caughtError: unknown) {
      if (caughtError instanceof DOMException && caughtError.name === 'AbortError') {
        await chatsStore.refreshMessages(chatId).catch(() => {});
        return;
      }
      if (caughtError instanceof ApiClientError) {
        lastStreamError.value = {
          code: caughtError.code,
          message: caughtError.message,
          retryable: caughtError.retryable,
        };
      } else {
        lastStreamError.value = {
          code: 'stream_connection_error',
          message: 'Se perdió la conexión con el servidor durante la generación.',
          retryable: true,
        };
      }
    } finally {
      isStreaming.value = false;
      activeAbortController = null;
      await chatsStore.refreshMessages(chatId).catch(() => {});
      draftContent.value = '';
    }
  }

  function sendNewTurn(
    chatId: string,
    content: string,
    rollToken?: string,
    onCompleted?: () => void,
    optimisticDiceRoll?: RpgEventPayload['diceRoll'],
  ): Promise<void> {
    const trimmedContent = content.trim();
    const lastSequence = chatsStore.messages.reduce(
      (maxSeq, entry) => Math.max(maxSeq, entry.sequence),
      0,
    );
    chatsStore.messages.push({
      id: `optimistic-user-${Date.now()}`,
      chatId,
      chatCharacterId: null,
      sequence: lastSequence + 1,
      senderRole: 'user',
      content: trimmedContent,
      status: 'valid',
      providerModelId: null,
      promptTokens: null,
      completionTokens: null,
      estimatedCostUsd: null,
      rpgEvent: optimisticDiceRoll ? { diceRoll: optimisticDiceRoll } : null,
      isSummarized: false,
      createdAt: new Date().toISOString(),
    });

    return runStream(
      chatId,
      (signal, callbacks) =>
        mode === 'roleplay_game'
          ? roleplayApi.streamTurn(chatId, trimmedContent, rollToken, signal, callbacks)
          : characterChatApi.streamMessage(chatId, trimmedContent, signal, callbacks),
      onCompleted,
    );
  }

  function retryLastTurn(
    chatId: string,
    rollToken?: string,
    onCompleted?: () => void,
  ): Promise<void> {
    return runStream(
      chatId,
      (signal, callbacks) =>
        mode === 'roleplay_game'
          ? roleplayApi.retryStream(chatId, rollToken, signal, callbacks)
          : characterChatApi.retryStream(chatId, signal, callbacks),
      onCompleted,
    );
  }

  function regenerateLastTurn(chatId: string, onCompleted?: () => void): Promise<void> {
    return runStream(
      chatId,
      (signal, callbacks) =>
        mode === 'roleplay_game'
          ? roleplayApi.regenerateStream(chatId, signal, callbacks)
          : characterChatApi.regenerateStream(chatId, signal, callbacks),
      onCompleted,
    );
  }

  function continueLastTurn(chatId: string, onCompleted?: () => void): Promise<void> {
    return runStream(
      chatId,
      (signal, callbacks) =>
        mode === 'roleplay_game'
          ? roleplayApi.continueStream(chatId, signal, callbacks)
          : characterChatApi.continueStream(chatId, signal, callbacks),
      onCompleted,
    );
  }

  function cancelStream(): void {
    activeAbortController?.abort();
  }

  function clearError(): void {
    lastStreamError.value = null;
  }

  return {
    isStreaming,
    currentStage,
    draftContent,
    draftUsage,
    draftRpgEvent,
    lastStreamError,
    sendNewTurn,
    retryLastTurn,
    regenerateLastTurn,
    continueLastTurn,
    cancelStream,
    clearError,
  };
}
