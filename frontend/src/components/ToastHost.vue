<script setup lang="ts">
import { useToastStore, type ToastKind } from '@/stores/toast.store';

const toastStore = useToastStore();

const KIND_STYLES: Record<ToastKind, string> = {
  success: 'border-tertiary/40 bg-surface-container text-on-surface',
  error: 'border-error/50 bg-error-container/90 text-on-error-container',
  warning: 'border-warning/40 bg-surface-container text-on-surface',
  info: 'border-outline-variant bg-surface-container text-on-surface',
};

const KIND_ICONS: Record<ToastKind, { name: string; colorClass: string }> = {
  success: { name: 'check_circle', colorClass: 'text-tertiary' },
  error: { name: 'error', colorClass: 'text-error' },
  warning: { name: 'warning', colorClass: 'text-warning' },
  info: { name: 'info', colorClass: 'text-secondary' },
};
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed bottom-20 lg:bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] pointer-events-none"
      aria-live="polite"
    >
      <TransitionGroup name="toast">
        <div
          v-for="toast in toastStore.messages"
          :key="toast.id"
          class="pointer-events-auto flex items-start gap-2.5 px-3.5 py-3 rounded-md border shadow-xl backdrop-blur-md text-body-sm"
          :class="KIND_STYLES[toast.kind]"
        >
          <span
            class="material-symbols-outlined text-[18px] mt-0.5 shrink-0"
            :class="KIND_ICONS[toast.kind].colorClass"
          >
            {{ KIND_ICONS[toast.kind].name }}
          </span>
          <p class="flex-1 leading-snug">{{ toast.text }}</p>
          <button
            type="button"
            class="text-on-surface-variant hover:text-on-surface transition-colors p-0.5"
            aria-label="Cerrar aviso"
            @click="toastStore.dismiss(toast.id)"
          >
            <span class="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
/* transitions.dev: toast-open-close */
.toast-enter-active {
  transition:
    opacity var(--toast-open) var(--toast-ease),
    transform var(--toast-open) var(--toast-ease),
    filter var(--toast-open) var(--toast-ease);
  will-change: transform, opacity, filter;
}
.toast-leave-active {
  transition:
    opacity var(--toast-close) var(--toast-ease),
    transform var(--toast-close) var(--toast-ease),
    filter var(--toast-close) var(--toast-ease);
  will-change: transform, opacity, filter;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(var(--toast-distance)) scale(var(--toast-scale));
  filter: blur(var(--toast-blur));
}
.toast-move {
  transition: transform var(--toast-close) var(--toast-ease);
}

@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active,
  .toast-move {
    transition: none !important;
  }
}
</style>
