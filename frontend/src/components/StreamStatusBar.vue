<script setup lang="ts">
import { getSseStageLabel } from '@/composables/useFormatters';
import type { SseStage } from '@/types/api.types';

defineProps<{
  stage: SseStage | null;
  isStreaming: boolean;
}>();

const emit = defineEmits<{
  cancel: [];
}>();
</script>

<template>
  <div
    v-if="isStreaming"
    class="flex items-center justify-between gap-3 px-3.5 py-2 rounded-md border border-outline-variant bg-surface-container/90 text-body-sm"
  >
    <div class="flex items-center gap-2.5 min-w-0">
      <span class="relative flex h-2.5 w-2.5 shrink-0">
        <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
        <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-primary" />
      </span>
      <span class="text-on-surface-variant truncate">
        {{ stage ? getSseStageLabel(stage) : 'Escribiendo respuesta...' }}
      </span>
    </div>

    <button
      type="button"
      class="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border border-outline-variant bg-surface-container-high hover:border-error/60 hover:text-error text-label-sm text-on-surface transition-colors shrink-0"
      @click="emit('cancel')"
    >
      <span class="material-symbols-outlined text-[15px]">stop_circle</span>
      Detener
    </button>
  </div>
</template>
