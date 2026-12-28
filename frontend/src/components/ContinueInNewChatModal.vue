<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { characterChatApi, chatsApi, roleplayApi } from '@/api/chats.api';
import { ApiClientError } from '@/api/http-client';
import type { ChatMode } from '@/types/api.types';

const props = defineProps<{
  open: boolean;
  chatId: string;
  mode: ChatMode;
  sourceTitle: string;
}>();

const emit = defineEmits<{
  close: [];
  created: [newChatId: string];
}>();

const draftTitle = ref('');
const draftSummary = ref('');
const sourceSummaryCount = ref<number | null>(null);
const sourceMessageCount = ref<number | null>(null);
const isGeneratingDigest = ref(false);
const isCreatingChat = ref(false);
const digestError = ref<string | null>(null);
const submitError = ref<string | null>(null);

const canSubmit = computed(
  () =>
    !isGeneratingDigest.value &&
    !isCreatingChat.value &&
    draftSummary.value.trim().length > 0,
);

async function loadMemoryDigest(): Promise<void> {
  isGeneratingDigest.value = true;
  digestError.value = null;
  submitError.value = null;
  try {
    const digest = await chatsApi.generateMemoryDigest(props.chatId);
    draftSummary.value = digest.summaryText;
    sourceSummaryCount.value = digest.sourceSummaryCount;
    sourceMessageCount.value = digest.sourceMessageCount;
  } catch (caughtError: unknown) {
    digestError.value =
      caughtError instanceof ApiClientError
        ? caughtError.message
        : 'No se pudo generar el resumen maestro automáticamente.';
  } finally {
    isGeneratingDigest.value = false;
  }
}

async function handleCreateNewChat(): Promise<void> {
  const trimmedSummary = draftSummary.value.trim();
  if (!trimmedSummary || isCreatingChat.value) return;

  isCreatingChat.value = true;
  submitError.value = null;
  try {
    const payload = {
      title: draftTitle.value.trim() || null,
      summaryText: trimmedSummary,
    };
    const created =
      props.mode === 'roleplay_game'
        ? await roleplayApi.continueInNewChat(props.chatId, payload)
        : await characterChatApi.continueInNewChat(props.chatId, payload);
    emit('created', created.id);
  } catch (caughtError: unknown) {
    submitError.value =
      caughtError instanceof ApiClientError
        ? caughtError.message
        : 'No se pudo crear el nuevo chat.';
  } finally {
    isCreatingChat.value = false;
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    draftTitle.value = `${props.sourceTitle} — Continuación`.slice(0, 160);
    draftSummary.value = '';
    sourceSummaryCount.value = null;
    sourceMessageCount.value = null;
    void loadMemoryDigest();
  },
);
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="continue-chat-modal-title"
        @click.self="emit('close')"
      >
        <div class="w-full max-w-2xl rounded-lg border border-outline-variant bg-surface-container-low shadow-2xl overflow-hidden">
          <header class="px-5 py-4 border-b border-outline-variant flex items-center justify-between gap-3">
            <div>
              <h2 id="continue-chat-modal-title" class="font-headline text-title-lg text-on-surface">
                Continuar en chat nuevo
              </h2>
              <p class="mt-0.5 text-body-sm text-on-surface-variant">
                El chat actual se conservará intacto como archivo.
                <template v-if="mode === 'roleplay_game'">
                  La ficha de juego actual se clonará al nuevo capítulo.
                </template>
              </p>
            </div>
            <button
              type="button"
              class="p-1.5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
              aria-label="Cerrar modal"
              @click="emit('close')"
            >
              <span class="material-symbols-outlined text-[20px]">close</span>
            </button>
          </header>

          <div class="p-5 flex flex-col gap-4 max-h-[72vh] overflow-y-auto">
            <div class="flex flex-col gap-1.5">
              <label for="new-chapter-title" class="text-label-md text-on-surface">
                Título del nuevo chat
              </label>
              <input
                id="new-chapter-title"
                v-model="draftTitle"
                type="text"
                maxlength="160"
                class="w-full rounded-sm border border-outline-variant bg-surface-container px-3 py-2 text-body-md text-on-surface focus:outline-none focus:border-primary"
                placeholder="Ej. Acto II — El regreso"
              />
            </div>

            <div class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between gap-2">
                <label for="new-chapter-summary" class="text-label-md text-on-surface">
                  Resumen maestro inicial (editable)
                </label>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-[11px] text-primary hover:underline disabled:opacity-50"
                  :disabled="isGeneratingDigest || isCreatingChat"
                  @click="loadMemoryDigest"
                >
                  <span class="material-symbols-outlined text-[14px]">refresh</span>
                  Regenerar resumen
                </button>
              </div>

              <p
                v-if="sourceSummaryCount !== null || sourceMessageCount !== null"
                class="font-mono text-[11px] text-on-surface-variant"
              >
                Consolidado desde {{ sourceSummaryCount ?? 0 }} {{ sourceSummaryCount === 1 ? 'resumen' : 'resúmenes' }}
                y {{ sourceMessageCount ?? 0 }} {{ sourceMessageCount === 1 ? 'mensaje reciente' : 'mensajes recientes' }}.
              </p>

              <div
                v-if="isGeneratingDigest"
                class="rounded-sm border border-outline-variant bg-surface-container p-6 flex flex-col items-center justify-center gap-2 text-body-sm text-on-surface-variant"
              >
                <span class="material-symbols-outlined text-[24px] text-primary animate-spin">progress_activity</span>
                Generando resumen de resúmenes...
              </div>

              <textarea
                v-else
                id="new-chapter-summary"
                v-model="draftSummary"
                rows="10"
                maxlength="12000"
                class="w-full rounded-sm border border-outline-variant bg-surface-container px-3 py-2.5 text-body-sm leading-relaxed text-on-surface focus:outline-none focus:border-primary resize-y"
                placeholder="Escribe o revisa aquí el contexto clave para arrancar el nuevo chat..."
              />

              <p v-if="digestError" class="text-body-sm text-warning">
                {{ digestError }} Puedes escribir el resumen manualmente si lo prefieres.
              </p>
              <p v-if="submitError" class="text-body-sm text-error">
                {{ submitError }}
              </p>
            </div>
          </div>

          <footer class="px-5 py-3.5 border-t border-outline-variant bg-surface-container-lowest flex justify-end gap-2">
            <button
              type="button"
              class="px-4 py-2 rounded-sm border border-outline-variant text-label-md text-on-surface-variant hover:text-on-surface"
              :disabled="isCreatingChat"
              @click="emit('close')"
            >
              Cancelar
            </button>
            <button
              type="button"
              class="px-4 py-2 rounded-sm bg-primary-container hover:bg-primary text-white text-label-md font-medium disabled:opacity-50"
              :disabled="!canSubmit"
              @click="handleCreateNewChat"
            >
              {{ isCreatingChat ? 'Creando chat...' : 'Crear chat nuevo' }}
            </button>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
