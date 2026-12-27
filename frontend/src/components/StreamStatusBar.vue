<script setup lang="ts">
import { computed } from 'vue';
import { getSseStageLabel } from '@/composables/useFormatters';
import type { SseStage } from '@/types/api.types';

const props = withDefaults(
  defineProps<{
    stage: SseStage | null;
    isStreaming: boolean;
    retryAttempt?: number;
    maxRetries?: number;
    customText?: string | null;
  }>(),
  {
    retryAttempt: 0,
    maxRetries: 3,
    customText: null,
  },
);

const emit = defineEmits<{
  cancel: [];
}>();

const statusLabel = computed(() => {
  if (props.customText) {
    return props.customText;
  }
  if (props.retryAttempt > 0) {
    return `Reintentando con el modelo (${props.retryAttempt}/${props.maxRetries})...`;
  }
  return props.stage ? getSseStageLabel(props.stage) : 'Escribiendo respuesta...';
});
</script>

<template>
  <Transition name="bar-slide">
    <div
      v-if="isStreaming"
      class="flex items-center justify-between gap-3 px-3.5 py-2 rounded-md border border-outline-variant bg-surface-container/90 text-body-sm"
    >
      <div class="flex items-center gap-2.5 min-w-0">
        <span class="relative flex h-2.5 w-2.5 shrink-0">
          <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
          <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-primary" />
        </span>
        <span class="t-shimmer truncate" :data-text="statusLabel">
          {{ statusLabel }}
        </span>
      </div>

      <button
        type="button"
        class="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border border-outline-variant bg-surface-container-high hover:border-error/60 hover:text-error text-label-sm text-on-surface shrink-0"
        @click="emit('cancel')"
      >
        <span class="material-symbols-outlined text-[15px]">stop_circle</span>
        Detener
      </button>
    </div>
  </Transition>
</template>
