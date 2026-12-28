<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { characterChatApi } from '@/api/chats.api';
import { ApiClientError } from '@/api/http-client';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import ContinueInNewChatModal from '@/components/ContinueInNewChatModal.vue';
import MessageBubble from '@/components/MessageBubble.vue';
import ModelSwitcherModal from '@/components/ModelSwitcherModal.vue';
import SceneCharactersPanel from '@/components/SceneCharactersPanel.vue';
import StreamStatusBar from '@/components/StreamStatusBar.vue';
import { useChatStream } from '@/composables/useChatStream';
import { formatCostUsd, formatTokenCount, parseNarrativeSegments } from '@/composables/useFormatters';
import { useChatsStore } from '@/stores/chat.store';
import { useCatalogStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import type { AiProvider, ChatCharacterSummary, DiceBiasMode } from '@/types/api.types';

const route = useRoute();
const router = useRouter();
const chatsStore = useChatsStore();
const catalogStore = useCatalogStore();
const toastStore = useToastStore();

const stream = useChatStream('standard_chat');
const chatId = computed(() => String(route.params.chatId));
const chat = computed(() => chatsStore.activeChat);

const messageDraft = ref('');
const composerInput = ref<HTMLTextAreaElement | null>(null);
const messagesContainer = ref<HTMLElement | null>(null);
const isSidePanelOpen = ref(false);
const activePanelTab = ref<'scene' | 'usage' | 'memory'>('scene');
const showModelModal = ref(false);
const showContinueChatModal = ref(false);
const isSavingModel = ref(false);
const isCompactingMemory = ref(false);
const isEditingLastUser = ref(false);

const primarySpeaker = computed(() => chat.value?.characters[0] ?? null);

const lastUserMessageId = computed(() => {
  for (let i = chatsStore.messages.length - 1; i >= 0; i--) {
    const msg = chatsStore.messages[i]!;
    if (msg.senderRole === 'user' && msg.status === 'valid') return msg.id;
  }
  return null;
});

const lastAssistantMessageId = computed(() => {
  const last = chatsStore.messages[chatsStore.messages.length - 1];
  if (last && last.senderRole === 'assistant') return last.id;
  return null;
});

const canRetryLastUser = computed(() => {
  const last = chatsStore.messages[chatsStore.messages.length - 1];
  return Boolean(last && last.senderRole === 'user' && last.status === 'valid');
});

const hasPrecedingUserMessage = computed(() =>
  chatsStore.messages.some((msg) => msg.senderRole === 'user' && msg.status === 'valid'),
);

const draftSegments = computed(() => parseNarrativeSegments(stream.draftContent.value));

const PIN_TO_BOTTOM_THRESHOLD_PX = 96;
const LOAD_OLDER_THRESHOLD_PX = 160;
const isPinnedToBottom = ref(true);
let pendingScrollFrameId: number | null = null;
let isRestoringScrollFromHistory = false;

const speakersById = computed(() => {
  const map = new Map<string, ChatCharacterSummary>();
  for (const entry of chat.value?.characters ?? []) {
    if (entry.id) {
      map.set(entry.id, entry);
    }
    if (entry.chatCharacterId) {
      map.set(entry.chatCharacterId, entry);
    }
  }
  return map;
});

function findSpeaker(chatCharacterId: string | null): ChatCharacterSummary | null {
  if (!chat.value || !chatCharacterId) return primarySpeaker.value;
  return speakersById.value.get(chatCharacterId) ?? primarySpeaker.value;
}

async function loadOlderMessagesPreservingScroll(): Promise<void> {
  const container = messagesContainer.value;
  if (!container || chatsStore.isLoadingOlderMessages || !chatsStore.hasMoreMessages) {
    return;
  }

  const previousScrollHeight = container.scrollHeight;
  const previousScrollTop = container.scrollTop;
  isRestoringScrollFromHistory = true;
  try {
    const loadedCount = await chatsStore.loadOlderMessages(chatId.value);
    if (loadedCount === 0) return;
    await nextTick();
    const updatedContainer = messagesContainer.value;
    if (updatedContainer) {
      updatedContainer.scrollTop =
        updatedContainer.scrollHeight - previousScrollHeight + previousScrollTop;
    }
  } finally {
    isRestoringScrollFromHistory = false;
  }
}

function handleMessagesScroll(): void {
  const container = messagesContainer.value;
  if (!container) return;
  const distanceFromBottom =
    container.scrollHeight - container.scrollTop - container.clientHeight;
  isPinnedToBottom.value = distanceFromBottom <= PIN_TO_BOTTOM_THRESHOLD_PX;

  if (container.scrollTop <= LOAD_OLDER_THRESHOLD_PX && !isRestoringScrollFromHistory) {
    void loadOlderMessagesPreservingScroll();
  }
}

function scheduleScrollToBottom(force = false): void {
  if (force) {
    isPinnedToBottom.value = true;
  }
  if (!force && !isPinnedToBottom.value) {
    return;
  }
  if (pendingScrollFrameId !== null) {
    return;
  }
  pendingScrollFrameId = window.requestAnimationFrame(() => {
    pendingScrollFrameId = null;
    const container = messagesContainer.value;
    if (container && (force || isPinnedToBottom.value)) {
      container.scrollTop = container.scrollHeight;
    }
  });
}

async function scrollToBottom(): Promise<void> {
  await nextTick();
  scheduleScrollToBottom(true);
}

function resizeComposer(): void {
  const textarea = composerInput.value;
  if (!textarea) return;
  textarea.style.height = 'auto';
  textarea.style.height = `${textarea.scrollHeight}px`;
}

watch(messageDraft, () => {
  void nextTick(resizeComposer);
});

watch(
  () => [chatsStore.messages.length, stream.draftContent.value],
  () => {
    if (isRestoringScrollFromHistory) return;
    scheduleScrollToBottom(false);
  },
);

async function loadWorkspace(): Promise<void> {
  try {
    await Promise.all([
      chatsStore.loadChatWorkspace(chatId.value),
      catalogStore.loadCatalog(),
      chatsStore.loadUsage(chatId.value).catch(() => {}),
      chatsStore.loadSummaries(chatId.value).catch(() => {}),
    ]);
    await scrollToBottom();
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo abrir la conversación.');
    await router.push('/chats');
  }
}

async function startEditingLastUser(): Promise<void> {
  const targetMessage = chatsStore.messages.find(
    (entry) => entry.id === lastUserMessageId.value,
  );
  if (!targetMessage) return;

  isEditingLastUser.value = true;
  messageDraft.value = targetMessage.content;
  await nextTick();
  resizeComposer();
  const textarea = composerInput.value;
  if (textarea) {
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }
}

function cancelEditingLastUser(): void {
  isEditingLastUser.value = false;
  messageDraft.value = '';
}

async function handleSend(): Promise<void> {
  const trimmed = messageDraft.value.trim();
  if (!trimmed || stream.isStreaming.value) return;

  if (isEditingLastUser.value) {
    isEditingLastUser.value = false;
    messageDraft.value = '';
    await handleEditLastUser(trimmed);
    return;
  }

  messageDraft.value = '';
  scheduleScrollToBottom(true);
  await stream.sendNewTurn(chatId.value, trimmed);
}

async function handleEditLastUser(content: string): Promise<void> {
  try {
    await characterChatApi.editLastUser(chatId.value, content);
    await chatsStore.refreshMessages(chatId.value);
    await stream.retryLastTurn(chatId.value);
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo editar el último turno.');
  }
}

async function handleSaveModel(payload: {
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  diceBiasMode: DiceBiasMode;
}): Promise<void> {
  isSavingModel.value = true;
  try {
    await chatsStore.updateChat(chatId.value, payload);
    toastStore.success('Modelo actualizado en caliente.');
    showModelModal.value = false;
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo actualizar el modelo.');
  } finally {
    isSavingModel.value = false;
  }
}

async function handleCompactMemory(): Promise<void> {
  if (isCompactingMemory.value || stream.isStreaming.value) return;
  isCompactingMemory.value = true;
  try {
    const created = await chatsStore.compactMemory(chatId.value);
    toastStore.success(created ? 'Memoria compactada correctamente.' : 'Aún no hay suficientes mensajes antiguos.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo compactar la memoria.');
  } finally {
    isCompactingMemory.value = false;
  }
}

async function handleContinuedInNewChat(newChatId: string): Promise<void> {
  showContinueChatModal.value = false;
  toastStore.success('Nuevo chat creado con el contexto resumido.');
  await router.push(`/chats/${newChatId}`);
}

watch(
  () => [isSidePanelOpen.value, activePanelTab.value] as const,
  ([isOpen, tab]) => {
    if (isOpen && tab === 'memory') {
      void chatsStore.loadSummaries(chatId.value).catch(() => {});
    }
  },
);

onMounted(loadWorkspace);
onUnmounted(() => {
  if (pendingScrollFrameId !== null) {
    window.cancelAnimationFrame(pendingScrollFrameId);
    pendingScrollFrameId = null;
  }
});
</script>

<template>
  <div v-if="chat" class="h-full min-h-0 flex overflow-hidden bg-background">
    <!-- Center Chat Column -->
    <div class="flex-1 min-w-0 min-h-0 flex flex-col h-full">
      <!-- Top Bar -->
      <header class="sticky top-0 z-20 h-14 shrink-0 px-3 sm:px-5 border-b border-outline-variant bg-surface-container-lowest flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0">
          <RouterLink
            to="/chats"
            class="p-1.5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
            aria-label="Volver a partidas"
          >
            <span class="material-symbols-outlined text-[20px]">arrow_back</span>
          </RouterLink>
          <CharacterAvatar :src="primarySpeaker?.avatarUrl ?? null" :name="primarySpeaker?.name ?? 'Chat'" size="sm" shape="circle" accent="primary" />
          <div class="min-w-0">
            <h1 class="font-headline text-title-md text-on-surface truncate leading-tight">
              {{ chat.title || primarySpeaker?.name || 'Chat convencional' }}
            </h1>
            <button
              type="button"
              class="mt-0.5 inline-flex items-center gap-1.5 text-[11px] text-on-surface-variant hover:text-on-surface transition-colors max-w-full"
              title="Haz clic para cambiar proveedor o modelo"
              @click="showModelModal = true"
            >
              <span class="shrink-0">Modelo:</span>
              <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-primary/40 bg-primary/10 hover:bg-primary/20 text-primary font-mono font-medium min-w-0">
                <span class="truncate">{{ catalogStore.getModelDisplayName(chat.activeProvider, chat.activeModelKey) }}</span>
                <span class="material-symbols-outlined text-[13px] shrink-0">swap_horiz</span>
              </span>
            </button>
          </div>
        </div>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-outline-variant bg-surface-container hover:bg-surface-container-high text-label-md text-on-surface shrink-0"
          @click="isSidePanelOpen = !isSidePanelOpen"
        >
          <span class="material-symbols-outlined text-[18px]">dock_to_left</span>
          <span class="hidden sm:inline">Panel</span>
        </button>
      </header>

      <!-- Messages -->
      <div
        ref="messagesContainer"
        class="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-6 py-5"
        @scroll.passive="handleMessagesScroll"
      >
        <div class="max-w-3xl mx-auto flex flex-col gap-5">
          <div
            v-if="chatsStore.isLoadingOlderMessages || chatsStore.hasMoreMessages"
            class="flex justify-center py-1"
          >
            <span
              v-if="chatsStore.isLoadingOlderMessages"
              class="inline-flex items-center gap-1.5 text-label-sm text-on-surface-variant"
            >
              <span class="material-symbols-outlined text-[15px] animate-spin">progress_activity</span>
              Cargando mensajes anteriores...
            </span>
            <button
              v-else
              type="button"
              class="px-3 py-1 rounded-full border border-outline-variant bg-surface-container hover:bg-surface-container-high text-label-sm text-on-surface-variant transition-colors"
              @click="loadOlderMessagesPreservingScroll"
            >
              Cargar mensajes anteriores
            </button>
          </div>

          <TransitionGroup name="msg" tag="div" class="flex flex-col gap-5">
            <MessageBubble
              v-for="message in chatsStore.messages"
              :key="message.id"
              :message="message"
              :speaker="findSpeaker(message.chatCharacterId)"
              :is-last-user-message="message.id === lastUserMessageId"
              :is-last-assistant-message="message.id === lastAssistantMessageId"
              :is-being-edited="isEditingLastUser && message.id === lastUserMessageId"
              :can-retry="message.id === lastUserMessageId && canRetryLastUser"
              :can-regenerate="message.id === lastAssistantMessageId && hasPrecedingUserMessage"
              :is-streaming="stream.isStreaming.value"
              @edit="startEditingLastUser"
              @retry="stream.retryLastTurn(chatId)"
              @regenerate="stream.regenerateLastTurn(chatId)"
              @continue="stream.continueLastTurn(chatId)"
              @continue-story="stream.sendNewTurn(chatId, 'Continúa la historia desde exactamente donde quedó.')"
            />
          </TransitionGroup>

          <!-- Live Draft Bubble -->
          <div v-if="stream.isStreaming.value && stream.draftContent.value" class="flex gap-3 items-start w-full">
            <CharacterAvatar :src="primarySpeaker?.avatarUrl ?? null" :name="primarySpeaker?.name ?? 'IA'" size="sm" shape="circle" accent="primary" class="hidden sm:flex mt-0.5" />
            <div class="flex flex-col items-start w-full sm:w-auto sm:max-w-[82%] min-w-0">
              <div class="flex sm:hidden items-center gap-2 mb-1 px-1">
                <CharacterAvatar :src="primarySpeaker?.avatarUrl ?? null" :name="primarySpeaker?.name ?? 'IA'" size="xs" shape="circle" accent="primary" />
                <span class="text-title-sm text-primary">{{ primarySpeaker?.name ?? 'Personaje' }}</span>
              </div>
              <div class="max-w-full rounded-lg rounded-tl-xs border border-primary/40 bg-surface-container px-4 py-3 text-body-lg leading-[1.68] whitespace-pre-wrap break-words">
                <template v-for="(segment, index) in draftSegments" :key="index">
                  <em v-if="segment.isAction" class="italic text-narrative-action">{{ segment.text }}</em>
                  <span v-else>{{ segment.text }}</span>
                </template><span class="inline-block w-2 h-4 bg-primary animate-pulse ml-0.5 align-middle" />
              </div>
            </div>
          </div>

          <!-- Stream Error Alert -->
          <div
            v-if="stream.lastStreamError.value"
            class="rounded-md border border-error/50 bg-error-container/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div class="flex items-start gap-2.5 text-body-sm text-on-error-container">
              <span class="material-symbols-outlined text-error text-[20px] shrink-0">error</span>
              <span>{{ stream.lastStreamError.value.message }}</span>
            </div>
            <button
              v-if="stream.lastStreamError.value.retryable"
              type="button"
              class="px-3 py-1.5 rounded-sm bg-error text-white text-label-md font-medium shrink-0"
              @click="stream.retryLastTurn(chatId)"
            >
              Reintentar
            </button>
          </div>
        </div>
      </div>

      <!-- Composer -->
      <footer class="relative z-20 shrink-0 border-t border-outline-variant bg-surface-container-lowest px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:px-6">
        <div class="max-w-3xl mx-auto flex flex-col gap-2">
          <StreamStatusBar
            :is-streaming="stream.isStreaming.value"
            :stage="stream.currentStage.value"
            :retry-attempt="stream.autoRetryAttempt.value"
            :max-retries="stream.maxAutoRetries"
            :custom-text="stream.customStatusText.value"
            @cancel="stream.cancelStream"
          />

          <div
            v-if="isEditingLastUser"
            class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-t-xl rounded-b-sm border border-primary/40 bg-primary/10 text-label-sm text-primary"
          >
            <span class="inline-flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[15px]">edit</span>
              Editando último mensaje
            </span>
            <button
              type="button"
              class="px-2 py-0.5 rounded-xs text-[11px] font-medium hover:bg-primary/15 transition-colors"
              @click="cancelEditingLastUser"
            >
              Cancelar
            </button>
          </div>

          <form
            class="flex items-end gap-2 rounded-2xl border bg-surface-container p-2 transition-colors"
            :class="isEditingLastUser ? 'border-primary/70 ring-1 ring-primary/30' : 'border-outline-variant focus-within:border-primary'"
            @submit.prevent="handleSend"
          >
            <textarea
              ref="composerInput"
              v-model="messageDraft"
              rows="2"
              placeholder="Escribe tu mensaje o *acción entre asteriscos*..."
              class="flex-1 min-h-[56px] max-h-[45vh] sm:max-h-64 overflow-y-auto bg-transparent px-2.5 py-2 text-body-md leading-relaxed text-on-surface placeholder:text-outline focus:outline-none resize-none"
              @keydown.enter.exact.prevent="handleSend"
              @keydown.esc="isEditingLastUser && cancelEditingLastUser()"
            />
            <button
              type="submit"
              class="h-10 w-10 rounded-full bg-primary-container hover:bg-primary text-white inline-flex items-center justify-center shrink-0 disabled:opacity-40 transition-colors"
              :disabled="!messageDraft.trim() || stream.isStreaming.value"
              :aria-label="isEditingLastUser ? 'Guardar y reenviar mensaje' : 'Enviar mensaje'"
              :title="isEditingLastUser ? 'Guardar y reenviar' : 'Enviar'"
            >
              <span class="material-symbols-outlined text-[20px]">
                {{ isEditingLastUser ? 'arrow_upward' : 'send' }}
              </span>
            </button>
          </form>
        </div>
      </footer>
    </div>

    <!-- Collapsible Right Side Panel (Drawer on mobile) -->
    <Transition name="drawer-right">
      <aside
        v-if="isSidePanelOpen"
        class="fixed inset-y-0 right-0 z-40 w-[86vw] max-w-[330px] lg:static lg:w-[320px] bg-surface-container-lowest border-l border-outline-variant flex flex-col shadow-2xl lg:shadow-none"
      >
      <div class="h-14 px-3 border-b border-outline-variant flex items-center justify-between gap-2">
        <div class="flex items-center gap-1">
          <button
            v-for="tab in [
              { id: 'scene', label: 'Escena' },
              { id: 'usage', label: 'Consumo' },
              { id: 'memory', label: 'Memoria' },
            ]"
            :key="tab.id"
            type="button"
            class="px-2.5 py-1.5 rounded-sm text-label-md transition-colors"
            :class="activePanelTab === tab.id ? 'bg-surface-container-high text-on-surface' : 'text-on-surface-variant hover:text-on-surface'"
            @click="activePanelTab = tab.id as 'scene' | 'usage' | 'memory'"
          >
            {{ tab.label }}
          </button>
        </div>
        <button type="button" class="lg:hidden p-1 text-on-surface-variant" @click="isSidePanelOpen = false">
          <span class="material-symbols-outlined">close</span>
        </button>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4">
        <SceneCharactersPanel
          v-if="activePanelTab === 'scene'"
          :chat-id="chatId"
          :characters="chat.characters"
          @updated="loadWorkspace"
        />

        <div v-else-if="activePanelTab === 'usage'" class="flex flex-col gap-3">
          <div class="rounded-md border border-outline-variant bg-surface-container p-3.5">
            <p class="text-[11px] uppercase tracking-wider text-on-surface-variant">Costo acumulado estimado</p>
            <p class="mt-1 font-mono text-2xl font-bold text-primary tabular-nums">
              {{ formatCostUsd(chatsStore.usage?.totalEstimatedCostUsd) }}
            </p>
            <p class="mt-1 font-mono text-mono-sm text-on-surface-variant">
              {{ formatTokenCount(chatsStore.usage?.totalPromptTokens) }} entrada ·
              {{ formatTokenCount(chatsStore.usage?.totalCompletionTokens) }} salida
            </p>
          </div>
          <div
            v-for="row in chatsStore.usage?.byModel ?? []"
            :key="row.providerModelId"
            class="rounded-md border border-outline-variant bg-surface-container p-3 text-body-sm"
          >
            <p class="font-mono text-[11px] text-on-surface truncate">{{ row.providerModelId }}</p>
            <p class="mt-1 font-mono text-[11px] text-on-surface-variant">
              {{ row.messageCount }} {{ row.messageCount === 1 ? 'turno' : 'turnos' }} · {{ formatCostUsd(row.estimatedCostUsd) }}
            </p>
          </div>
        </div>

        <div v-else class="flex flex-col gap-3">
          <button
            type="button"
            class="w-full py-2 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-md text-on-surface disabled:opacity-50 disabled:cursor-not-allowed"
            :disabled="isCompactingMemory || stream.isStreaming.value"
            @click="handleCompactMemory"
          >
            {{ isCompactingMemory ? 'Compactando memoria...' : 'Compactar memoria ahora' }}
          </button>
          <button
            type="button"
            class="w-full py-2 rounded-sm border border-primary/40 bg-primary/10 hover:bg-primary/20 text-label-md text-primary inline-flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
            :disabled="stream.isStreaming.value"
            @click="showContinueChatModal = true"
          >
            <span class="material-symbols-outlined text-[16px]">auto_stories</span>
            Continuar en chat nuevo
          </button>
          <div v-if="chatsStore.summaries.length === 0" class="text-body-sm text-on-surface-variant italic">
            Sin resúmenes episódicos todavía.
          </div>
          <article
            v-for="summary in chatsStore.summaries"
            :key="summary.id"
            class="rounded-md border border-outline-variant bg-surface-container p-3"
          >
            <p class="font-mono text-[11px] text-secondary mb-1">
              Turnos #{{ summary.startSequence }}–#{{ summary.endSequence }}
            </p>
            <p class="text-body-sm text-on-surface-variant leading-relaxed">{{ summary.summaryText }}</p>
          </article>
        </div>
      </div>
    </aside>
    </Transition>

    <ModelSwitcherModal
      :open="showModelModal"
      :chat="chat"
      :is-saving="isSavingModel"
      @close="showModelModal = false"
      @save="handleSaveModel"
    />

    <ContinueInNewChatModal
      :open="showContinueChatModal"
      :chat-id="chatId"
      mode="standard_chat"
      :source-title="chat.title || primarySpeaker?.name || 'Conversación'"
      @close="showContinueChatModal = false"
      @created="handleContinuedInNewChat"
    />
  </div>
</template>
