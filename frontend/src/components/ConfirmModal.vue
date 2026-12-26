<script setup lang="ts">
withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: 'primary' | 'warning' | 'danger';
    isBusy?: boolean;
  }>(),
  {
    confirmLabel: 'Confirmar',
    cancelLabel: 'Cancelar',
    tone: 'primary',
    isBusy: false,
  },
);

const emit = defineEmits<{
  confirm: [];
  cancel: [];
}>();

const CONFIRM_CLASSES = {
  primary: 'bg-primary-container hover:bg-primary text-white',
  warning: 'bg-secondary hover:bg-secondary/90 text-on-secondary',
  danger: 'bg-error hover:bg-error/90 text-white',
};

const ICON_MAP = {
  primary: { icon: 'help', color: 'text-primary bg-primary/15 border-primary/30' },
  warning: { icon: 'warning', color: 'text-warning bg-warning/15 border-warning/30' },
  danger: { icon: 'delete_forever', color: 'text-error bg-error/15 border-error/30' },
};
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        @click.self="emit('cancel')"
      >
        <div class="w-full max-w-md rounded-lg border border-outline-variant bg-surface-container shadow-2xl p-6">
          <div class="flex items-start gap-3.5">
            <div
              class="w-10 h-10 rounded-md border flex items-center justify-center shrink-0"
              :class="ICON_MAP[tone].color"
            >
              <span class="material-symbols-outlined text-[20px]">{{ ICON_MAP[tone].icon }}</span>
            </div>
            <div class="flex-1 min-w-0">
              <h3 class="font-headline text-headline-md text-on-surface">{{ title }}</h3>
              <p class="mt-2 text-body-md text-on-surface-variant leading-relaxed">
                {{ message }}
              </p>
              <slot />
            </div>
          </div>

          <div class="mt-6 flex items-center justify-end gap-2.5">
            <button
              type="button"
              class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-lg text-on-surface transition-colors disabled:opacity-50"
              :disabled="isBusy"
              @click="emit('cancel')"
            >
              {{ cancelLabel }}
            </button>
            <button
              type="button"
              class="px-4 py-2 rounded-sm text-label-lg font-medium transition-colors disabled:opacity-50 inline-flex items-center gap-2"
              :class="CONFIRM_CLASSES[tone]"
              :disabled="isBusy"
              @click="emit('confirm')"
            >
              <span
                v-if="isBusy"
                class="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin"
              />
              {{ confirmLabel }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 160ms ease-out;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
