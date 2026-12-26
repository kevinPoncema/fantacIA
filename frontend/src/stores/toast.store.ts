import { defineStore } from 'pinia';
import { ref } from 'vue';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}

let nextToastId = 1;

export const useToastStore = defineStore('toast', () => {
  const messages = ref<ToastMessage[]>([]);

  function show(text: string, kind: ToastKind = 'info', durationMs = 4200): void {
    const id = nextToastId++;
    messages.value.push({ id, kind, text });
    if (durationMs > 0) {
      window.setTimeout(() => dismiss(id), durationMs);
    }
  }

  function dismiss(id: number): void {
    messages.value = messages.value.filter((entry) => entry.id !== id);
  }

  return {
    messages,
    show,
    dismiss,
    success: (text: string) => show(text, 'success'),
    error: (text: string) => show(text, 'error', 6000),
    warning: (text: string) => show(text, 'warning', 5200),
    info: (text: string) => show(text, 'info'),
  };
});
