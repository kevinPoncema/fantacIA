import { onUnmounted, ref } from 'vue';
import { characterChatApi, roleplayApi } from '@/api/chats.api';
import { ApiClientError } from '@/api/http-client';
import type { SseStreamCallbacks } from '@/api/sse-client';
import { useChatsStore, useRoleplayStore } from '@/stores/chat.store';
import { useCatalogStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import type {
  AiProvider,
  ChatMode,
  RpgEventPayload,
  SseErrorEvent,
  SseStage,
  SseUsageEvent,
} from '@/types/api.types';
import { useClientPreferences } from './useClientPreferences';

export interface ActiveStreamState {
  isStreaming: boolean;
  stage: SseStage | null;
  draftContent: string;
  draftUsage: SseUsageEvent | null;
  draftRpgEvent: RpgEventPayload | null;
  lastError: SseErrorEvent | null;
}

const MAX_AUTO_RETRIES = 3;
const AUTO_RETRY_DELAYS_MS = [1000, 2000, 3500] as const;

const PREFERRED_FALLBACK_ORDER: readonly string[] = [
  'deepseek-flash-latest',
  'gemma-4-26b-a4b',
  'deepseek-v4-flash-latest',
  'mimo-v2-6-flash',
  'minimax-m3-1-flash',
  'deepseek-v3-2',
];

function waitWithAbort(delayMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', handleAbort);
      resolve(true);
    }, delayMs);
    const handleAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', handleAbort, { once: true });
  });
}

export function useChatStream(mode: ChatMode) {
  const chatsStore = useChatsStore();
  const roleplayStore = useRoleplayStore();
  const catalogStore = useCatalogStore();
  const toastStore = useToastStore();
  const { preferences } = useClientPreferences();

  const isStreaming = ref(false);
  const currentStage = ref<SseStage | null>(null);
  const autoRetryAttempt = ref(0);
  const customStatusText = ref<string | null>(null);
  const draftContent = ref('');
  const draftUsage = ref<SseUsageEvent | null>(null);
  const draftRpgEvent = ref<RpgEventPayload | null>(null);
  const hasReceivedGameStateUpdate = ref(false);
  const lastStreamError = ref<SseErrorEvent | null>(null);

  let activeAbortController: AbortController | null = null;
  let pendingTokenBuffer = '';
  let tokenFlushFrameId: number | null = null;

  function cancelPendingTokenFlush(): void {
    if (tokenFlushFrameId !== null) {
      window.cancelAnimationFrame(tokenFlushFrameId);
      tokenFlushFrameId = null;
    }
  }

  function flushPendingTokens(): void {
    cancelPendingTokenFlush();
    if (pendingTokenBuffer.length === 0) {
      return;
    }
    draftContent.value += pendingTokenBuffer;
    pendingTokenBuffer = '';
  }

  function enqueueDraftToken(chunk: string): void {
    pendingTokenBuffer += chunk;
    if (tokenFlushFrameId !== null) {
      return;
    }
    tokenFlushFrameId = window.requestAnimationFrame(() => {
      tokenFlushFrameId = null;
      if (pendingTokenBuffer.length === 0) {
        return;
      }
      draftContent.value += pendingTokenBuffer;
      pendingTokenBuffer = '';
    });
  }

  function resetDraft(): void {
    cancelPendingTokenFlush();
    pendingTokenBuffer = '';
    currentStage.value = null;
    autoRetryAttempt.value = 0;
    customStatusText.value = null;
    draftContent.value = '';
    draftUsage.value = null;
    draftRpgEvent.value = null;
    hasReceivedGameStateUpdate.value = false;
    lastStreamError.value = null;
  }

  function resolveFallbackModels(
    provider: AiProvider,
    excludedModelKeys: Set<string>,
  ): Array<{ modelKey: string; displayName: string }> {
    const activeModels = catalogStore
      .getActiveModels(provider)
      .filter(
        (model) =>
          !excludedModelKeys.has(model.modelKey) &&
          !model.modelKey.includes('image'),
      );

    const activeByKey = new Map(
      activeModels.map((model) => [model.modelKey, model]),
    );

    const configuredOrder = preferences.value.fallbackModelRotationList;
    const orderedKeys =
      configuredOrder.length > 0 ? configuredOrder : PREFERRED_FALLBACK_ORDER;

    const selectedCandidates: Array<{ modelKey: string; displayName: string }> = [];
    for (const modelKey of orderedKeys) {
      const matchedModel = activeByKey.get(modelKey);
      if (!matchedModel) continue;
      selectedCandidates.push({
        modelKey: matchedModel.modelKey,
        displayName: matchedModel.displayName,
      });
    }

    return selectedCandidates;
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
        enqueueDraftToken(payload.content);
      },
      onUsage(payload) {
        draftUsage.value = payload;
      },
      onGameStateUpdated(payload) {
        roleplayStore.applyStreamGameState(payload.gameState);
        draftRpgEvent.value = payload.rpgEvent;
        hasReceivedGameStateUpdate.value = true;
      },
      onDone() {
        flushPendingTokens();
        currentStage.value = null;
        void chatsStore.loadUsage(chatId).catch(() => {});
        onCompleted?.();
      },
      onError(payload) {
        flushPendingTokens();
        lastStreamError.value = payload;
        currentStage.value = null;
      },
    };
  }

  async function runStream(
    chatId: string,
    runner: (signal: AbortSignal, callbacks: SseStreamCallbacks) => Promise<void>,
    onCompleted?: () => void,
    retryRunner?: (signal: AbortSignal, callbacks: SseStreamCallbacks) => Promise<void>,
  ): Promise<void> {
    if (isStreaming.value) return;

    resetDraft();
    isStreaming.value = true;
    currentStage.value = 'preparing_scene';
    activeAbortController = new AbortController();

    try {
      const activeChat = chatsStore.activeChat;
      const triedModelKeys = new Set<string>(
        activeChat ? [activeChat.activeModelKey] : [],
      );
      const maxModelSwitches = Math.max(1, preferences.value.maxAutoModelSwitches);
      let modelSwitchCount = 0;

      while (true) {
        let shouldSwitchModel = false;

        for (let attempt = 0; attempt <= MAX_AUTO_RETRIES; attempt++) {
          const activeRunner =
            attempt === 0 && modelSwitchCount === 0
              ? runner
              : (retryRunner ?? runner);
          lastStreamError.value = null;

          try {
            await activeRunner(
              activeAbortController.signal,
              buildCallbacks(chatId, onCompleted),
            );
          } catch (caughtError: unknown) {
            flushPendingTokens();
            if (caughtError instanceof DOMException && caughtError.name === 'AbortError') {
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
          }

          flushPendingTokens();
          const isRetryableFailure =
            !activeAbortController.signal.aborted &&
            Boolean(lastStreamError.value?.retryable) &&
            draftContent.value.trim().length === 0;

          if (!isRetryableFailure) {
            break;
          }

          if (attempt < MAX_AUTO_RETRIES) {
            customStatusText.value = null;
            autoRetryAttempt.value = attempt + 1;
            currentStage.value = 'awaiting_model';
            const delayMs = AUTO_RETRY_DELAYS_MS[attempt] ?? 3000;
            const canContinue = await waitWithAbort(delayMs, activeAbortController.signal);
            if (!canContinue) {
              break;
            }
            continue;
          }

          shouldSwitchModel =
            preferences.value.autoSwitchModelOnFailure &&
            Boolean(chatsStore.activeChat) &&
            modelSwitchCount < maxModelSwitches;
        }

        if (!shouldSwitchModel || !chatsStore.activeChat) {
          break;
        }

        const nextCandidate = resolveFallbackModels(
          chatsStore.activeChat.activeProvider,
          triedModelKeys,
        )[0];
        if (!nextCandidate) {
          break;
        }

        triedModelKeys.add(nextCandidate.modelKey);
        modelSwitchCount += 1;
        autoRetryAttempt.value = 0;
        customStatusText.value = `Rotando a ${nextCandidate.displayName} (cambio ${modelSwitchCount}/${maxModelSwitches})...`;

        try {
          await chatsStore.updateChat(chatId, {
            activeProvider: chatsStore.activeChat.activeProvider,
            activeModelKey: nextCandidate.modelKey,
          });
          toastStore.info(
            `Modelo anterior sin respuesta. Rotado automáticamente a ${nextCandidate.displayName} (${modelSwitchCount}/${maxModelSwitches}).`,
          );
        } catch {
          break;
        }
      }
    } finally {
      flushPendingTokens();
      autoRetryAttempt.value = 0;
      customStatusText.value = null;
      activeAbortController = null;
      // Mantener el borrador visible mientras llegan los mensajes persistidos para evitar parpadeo
      await chatsStore.refreshMessages(chatId).catch(() => {});
      draftContent.value = '';
      isStreaming.value = false;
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
      (signal, callbacks) =>
        mode === 'roleplay_game'
          ? roleplayApi.retryStream(chatId, rollToken, signal, callbacks)
          : characterChatApi.retryStream(chatId, signal, callbacks),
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

  onUnmounted(() => {
    cancelPendingTokenFlush();
  });

  return {
    isStreaming,
    currentStage,
    autoRetryAttempt,
    maxAutoRetries: MAX_AUTO_RETRIES,
    customStatusText,
    draftContent,
    draftUsage,
    draftRpgEvent,
    hasReceivedGameStateUpdate,
    lastStreamError,
    sendNewTurn,
    retryLastTurn,
    regenerateLastTurn,
    continueLastTurn,
    cancelStream,
    clearError,
  };
}
