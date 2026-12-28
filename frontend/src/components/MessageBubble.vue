<script setup lang="ts">
import { computed } from 'vue';
import {
  formatCostUsd,
  formatTokenCount,
  getDiceOutcomeLabel,
  parseNarrativeSegments,
} from '@/composables/useFormatters';
import { useTextToSpeech } from '@/composables/useTextToSpeech';
import type { ChatCharacterSummary, MessageRecord } from '@/types/api.types';
import CharacterAvatar from './CharacterAvatar.vue';

const props = withDefaults(
  defineProps<{
    message: MessageRecord;
    speaker?: ChatCharacterSummary | null;
    isLastUserMessage?: boolean;
    isLastAssistantMessage?: boolean;
    isBeingEdited?: boolean;
    canRetry?: boolean;
    canRegenerate?: boolean;
    isStreaming?: boolean;
    isRoleplay?: boolean;
  }>(),
  {
    speaker: null,
    isLastUserMessage: false,
    isLastAssistantMessage: false,
    isBeingEdited: false,
    canRetry: false,
    canRegenerate: false,
    isStreaming: false,
    isRoleplay: false,
  },
);

const emit = defineEmits<{
  edit: [];
  regenerate: [];
  continue: [];
  continueStory: [];
  retry: [];
}>();

const tts = useTextToSpeech();
const isReadingThisMessage = computed(
  () => tts.isSpeaking.value && tts.speakingMessageId.value === props.message.id,
);

const isUser = computed(() => props.message.senderRole === 'user');
const isIncomplete = computed(() => props.message.status === 'incomplete');
const isFailed = computed(() => props.message.status === 'failed');

const segments = computed(() => parseNarrativeSegments(props.message.content));

const OUTCOME_BADGE_CLASS = {
  success: 'border-tertiary/40 bg-tertiary/15 text-tertiary',
  partial_success: 'border-warning/40 bg-warning/15 text-warning',
  failure: 'border-error/40 bg-error/15 text-error',
};
</script>

<template>
  <article
    class="group flex gap-3 w-full"
    :class="isUser ? 'justify-end' : 'justify-start'"
  >
    <!-- Assistant / GM Avatar (lateral en escritorio) -->
    <CharacterAvatar
      v-if="!isUser"
      :src="speaker?.avatarUrl ?? null"
      :name="speaker?.name ?? (isRoleplay ? 'GM' : 'IA')"
      size="sm"
      shape="circle"
      :accent="isRoleplay ? 'secondary' : 'primary'"
      class="hidden sm:flex mt-0.5"
    />

    <div
      class="flex flex-col min-w-0"
      :class="
        isUser
          ? 'items-end max-w-[88%] sm:max-w-[78%]'
          : 'items-start w-full sm:w-auto sm:max-w-[78%]'
      "
    >
      <!-- Speaker Header -->
      <div class="flex items-center gap-2 mb-1 px-1">
        <CharacterAvatar
          v-if="!isUser"
          :src="speaker?.avatarUrl ?? null"
          :name="speaker?.name ?? (isRoleplay ? 'GM' : 'IA')"
          size="xs"
          shape="circle"
          :accent="isRoleplay ? 'secondary' : 'primary'"
          class="sm:hidden"
        />
        <span class="text-title-sm" :class="isUser ? 'text-on-surface-variant' : isRoleplay ? 'text-secondary' : 'text-primary'">
          {{ isUser ? 'Tú' : speaker?.name ?? (isRoleplay ? 'Maestro de Juego' : 'Personaje') }}
        </span>
        <span
          v-if="isIncomplete"
          class="px-1.5 py-0.5 rounded-xs text-[10px] font-medium border border-warning/40 bg-warning/15 text-warning"
        >
          Incompleto
        </span>
        <span
          v-if="isFailed"
          class="px-1.5 py-0.5 rounded-xs text-[10px] font-medium border border-error/40 bg-error/15 text-error"
        >
          Fallido
        </span>
      </div>

      <!-- Dice Roll Pill (RPG only, shown once on the player's turn bubble) -->
      <div
        v-if="isUser && message.rpgEvent?.diceRoll"
        class="mb-2 inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-md border font-mono text-mono-sm tabular-nums"
        :class="OUTCOME_BADGE_CLASS[message.rpgEvent.diceRoll.outcome]"
      >
        <span class="material-symbols-outlined text-[16px]">casino</span>
        <span>
          d{{ message.rpgEvent.diceRoll.sides }}:
          <strong>{{ message.rpgEvent.diceRoll.chosenRoll }}</strong>
          <template v-if="message.rpgEvent.diceRoll.modifier !== 0">
            {{ message.rpgEvent.diceRoll.modifier > 0 ? '+' : '' }}{{ message.rpgEvent.diceRoll.modifier }}
          </template>
          = <strong>{{ message.rpgEvent.diceRoll.total }}</strong>
        </span>
        <span class="opacity-80">• {{ getDiceOutcomeLabel(message.rpgEvent.diceRoll.outcome) }}</span>
      </div>

      <!-- Message Body -->
      <div
        class="rounded-lg px-4 py-3 text-body-lg leading-[1.68] whitespace-pre-wrap break-words transition-colors"
        :class="
          isUser
            ? isBeingEdited
              ? 'bg-surface-container-high border border-primary/70 ring-1 ring-primary/30 text-on-surface rounded-tr-xs'
              : 'bg-surface-container-high border border-outline-variant text-on-surface rounded-tr-xs'
            : isFailed
              ? 'max-w-full bg-error-container/30 border border-error/40 text-on-error-container rounded-tl-xs'
              : 'max-w-full bg-surface-container border border-outline-variant/80 text-on-surface rounded-tl-xs'
        "
      >
        <template v-for="(segment, index) in segments" :key="index">
          <em v-if="segment.isAction" class="italic text-narrative-action">{{ segment.text }}</em>
          <span v-else>{{ segment.text }}</span>
        </template>
      </div>

      <!-- Footer: Usage + Last-Turn Actions -->
      <div
        class="mt-1.5 px-1 flex flex-wrap items-center gap-2 text-mono-sm text-on-surface-variant"
      >
        <span
          v-if="!isUser && (message.promptTokens !== null || message.completionTokens !== null)"
          class="font-mono text-[11px] opacity-75 tabular-nums"
          :title="message.providerModelId ?? undefined"
        >
          {{ formatTokenCount(message.promptTokens) }} ent / {{ formatTokenCount(message.completionTokens) }} sal tok ·
          {{ formatCostUsd(message.estimatedCostUsd) }}
        </span>

        <button
          v-if="isUser && isLastUserMessage && !isStreaming"
          type="button"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[11px] font-sans hover:text-on-surface hover:bg-surface-container-high transition-colors"
          @click="emit('edit')"
        >
          <span class="material-symbols-outlined text-[14px]">edit</span>
          Editar
        </button>

        <button
          v-if="isUser && isLastUserMessage && canRetry && !isStreaming"
          type="button"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[11px] font-sans text-secondary hover:bg-secondary/10 transition-colors"
          @click="emit('retry')"
        >
          <span class="material-symbols-outlined text-[14px]">refresh</span>
          Reintentar
        </button>

        <button
          v-if="!isUser && tts.isSupported.value && !isFailed && message.content.trim().length > 0"
          type="button"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[11px] font-sans transition-colors"
          :class="
            isReadingThisMessage
              ? 'text-tertiary bg-tertiary/15 border border-tertiary/40'
              : 'hover:text-on-surface hover:bg-surface-container-high'
          "
          :aria-label="isReadingThisMessage ? 'Detener lectura en voz alta' : 'Escuchar mensaje en voz alta'"
          @click="tts.toggleSpeakMessage(message.id, message.content)"
        >
          <span class="material-symbols-outlined text-[14px]">
            {{ isReadingThisMessage ? 'stop_circle' : 'volume_up' }}
          </span>
          {{ isReadingThisMessage ? 'Detener' : 'Escuchar' }}
        </button>

        <button
          v-if="!isUser && isLastAssistantMessage && isIncomplete && !isStreaming"
          type="button"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[11px] font-sans text-warning border border-warning/30 bg-warning/10 hover:bg-warning/20 transition-colors"
          @click="emit('continue')"
        >
          <span class="material-symbols-outlined text-[14px]">play_arrow</span>
          Continuar
        </button>

        <button
          v-if="!isUser && isLastAssistantMessage && !isIncomplete && !isFailed && !isStreaming"
          type="button"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[11px] font-sans text-primary border border-primary/30 bg-primary/10 hover:bg-primary/20 transition-colors"
          @click="emit('continueStory')"
        >
          <span class="material-symbols-outlined text-[14px]">fast_forward</span>
          Continuar historia
        </button>

        <button
          v-if="!isUser && isLastAssistantMessage && canRegenerate && !isStreaming"
          type="button"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[11px] font-sans hover:text-on-surface hover:bg-surface-container-high transition-colors"
          @click="emit('regenerate')"
        >
          <span class="material-symbols-outlined text-[14px]">autorenew</span>
          Regenerar
        </button>
      </div>
    </div>
  </article>
</template>
