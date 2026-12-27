<script setup lang="ts">
import { ref, watch } from 'vue';
import { getDiceBiasDescription, getDiceBiasLabel } from '@/composables/useFormatters';
import { useCatalogStore } from '@/stores/settings-catalog.store';
import type { AiProvider, ChatDetail, DiceBiasMode } from '@/types/api.types';
import ModelPicker from './ModelPicker.vue';

const props = defineProps<{
  open: boolean;
  chat: ChatDetail;
  isSaving?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  save: [
    payload: {
      activeProvider: AiProvider;
      activeModelKey: string;
      maxOutputTokens: number;
      diceBiasMode: DiceBiasMode;
    },
  ];
}>();

const catalogStore = useCatalogStore();

const selectedProvider = ref<AiProvider>(props.chat.activeProvider);
const selectedModelKey = ref(props.chat.activeModelKey);
const maxOutputTokens = ref(props.chat.maxOutputTokens);
const diceBiasMode = ref<DiceBiasMode>(props.chat.diceBiasMode);

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    selectedProvider.value = props.chat.activeProvider;
    selectedModelKey.value = props.chat.activeModelKey;
    maxOutputTokens.value = props.chat.maxOutputTokens;
    diceBiasMode.value = props.chat.diceBiasMode;
    void catalogStore.loadCatalog();
  },
);

const BIAS_OPTIONS: DiceBiasMode[] = ['fair', 'favorable', 'epic'];

function handleSave(): void {
  if (!selectedModelKey.value || maxOutputTokens.value < 50) return;
  emit('save', {
    activeProvider: selectedProvider.value,
    activeModelKey: selectedModelKey.value,
    maxOutputTokens: Math.round(maxOutputTokens.value),
    diceBiasMode: diceBiasMode.value,
  });
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      @click.self="emit('close')"
    >
      <div class="w-full max-w-2xl rounded-lg border border-outline-variant bg-surface-container shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <header class="px-5 py-4 border-b border-outline-variant flex items-center justify-between shrink-0">
          <div>
            <h3 class="font-headline text-headline-md text-on-surface">Selector de modelo en caliente</h3>
            <p class="text-body-sm text-on-surface-variant">
              Elige proveedor, compara inteligencia/costo o usa variantes gratuitas sin reiniciar la partida.
            </p>
          </div>
          <button
            type="button"
            class="p-1.5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
            @click="emit('close')"
          >
            <span class="material-symbols-outlined text-[20px]">close</span>
          </button>
        </header>

        <div class="p-5 flex flex-col gap-4 overflow-y-auto">
          <ModelPicker
            v-model:provider="selectedProvider"
            v-model:model-key="selectedModelKey"
            compact
          />

          <!-- Max Output Tokens -->
          <div class="pt-3 border-t border-outline-variant/60">
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-label-md text-on-surface-variant">Límite de tokens por respuesta</label>
              <span class="font-mono text-mono-sm text-primary tabular-nums">{{ maxOutputTokens }}</span>
            </div>
            <input
              v-model.number="maxOutputTokens"
              type="range"
              min="150"
              max="2400"
              step="50"
              class="w-full accent-primary"
            />
          </div>

          <!-- Dice Bias (RPG only) -->
          <div v-if="chat.mode === 'roleplay_game'">
            <label class="block text-label-md text-on-surface-variant mb-1.5">Modo de suerte del dado</label>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                v-for="bias in BIAS_OPTIONS"
                :key="bias"
                type="button"
                class="px-3 py-2.5 rounded-sm border text-left transition-colors"
                :class="
                  diceBiasMode === bias
                    ? 'border-secondary bg-secondary/15 text-secondary'
                    : 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:text-on-surface'
                "
                @click="diceBiasMode = bias"
              >
                <p class="text-label-md font-semibold">{{ getDiceBiasLabel(bias) }}</p>
                <p class="mt-0.5 text-[11px] leading-snug opacity-85">
                  {{ getDiceBiasDescription(bias) }}
                </p>
              </button>
            </div>
          </div>
        </div>

        <footer class="px-5 py-3.5 border-t border-outline-variant flex items-center justify-end gap-2.5 bg-surface-container-lowest shrink-0">
          <button
            type="button"
            class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high text-label-lg text-on-surface hover:bg-surface-bright"
            @click="emit('close')"
          >
            Cancelar
          </button>
          <button
            type="button"
            class="px-4 py-2 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium disabled:opacity-50"
            :disabled="isSaving"
            @click="handleSave"
          >
            {{ isSaving ? 'Guardando...' : 'Aplicar cambios' }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
