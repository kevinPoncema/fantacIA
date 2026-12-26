<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { getDiceBiasLabel } from '@/composables/useFormatters';
import { useCatalogStore } from '@/stores/settings-catalog.store';
import type { AiProvider, ChatDetail, DiceBiasMode } from '@/types/api.types';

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

const availableModels = computed(() => catalogStore.getActiveModels(selectedProvider.value));

watch(selectedProvider, () => {
  const models = availableModels.value;
  if (models.length > 0 && !models.some((model) => model.modelKey === selectedModelKey.value)) {
    selectedModelKey.value = models[0]!.modelKey;
  }
});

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
      <div class="w-full max-w-lg rounded-lg border border-outline-variant bg-surface-container shadow-2xl overflow-hidden">
        <header class="px-5 py-4 border-b border-outline-variant flex items-center justify-between">
          <div>
            <h3 class="font-headline text-headline-md text-on-surface">Ajustes del modelo en caliente</h3>
            <p class="text-body-sm text-on-surface-variant">Cambia proveedor, modelo o límites sin reiniciar la partida.</p>
          </div>
          <button
            type="button"
            class="p-1.5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
            @click="emit('close')"
          >
            <span class="material-symbols-outlined text-[20px]">close</span>
          </button>
        </header>

        <div class="p-5 flex flex-col gap-4">
          <!-- Provider -->
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1.5">Proveedor de IA</label>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="provider in catalogStore.providers"
                :key="provider.provider"
                type="button"
                class="px-3.5 py-2.5 rounded-md border text-left transition-colors"
                :class="
                  selectedProvider === provider.provider
                    ? 'border-primary bg-primary/10 text-on-surface'
                    : 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:text-on-surface'
                "
                @click="selectedProvider = provider.provider"
              >
                <p class="text-title-sm">{{ provider.displayName }}</p>
                <p class="text-[11px] opacity-80">
                  {{ provider.requiresApiKey ? 'Requiere API key BYOK' : 'Local sin clave' }}
                </p>
              </button>
            </div>
          </div>

          <!-- Model -->
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1.5">Modelo activo</label>
            <select
              v-model="selectedModelKey"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2.5 text-body-md text-on-surface focus:outline-none focus:border-primary"
            >
              <option v-for="model in availableModels" :key="model.modelKey" :value="model.modelKey">
                {{ model.displayName }} ({{ Math.round(model.contextWindowTokens / 1000) }}K)
              </option>
            </select>
          </div>

          <!-- Max Output Tokens -->
          <div>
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
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="bias in BIAS_OPTIONS"
                :key="bias"
                type="button"
                class="px-3 py-2 rounded-sm border text-label-md transition-colors"
                :class="
                  diceBiasMode === bias
                    ? 'border-secondary bg-secondary/15 text-secondary'
                    : 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:text-on-surface'
                "
                @click="diceBiasMode = bias"
              >
                {{ getDiceBiasLabel(bias) }}
              </button>
            </div>
          </div>
        </div>

        <footer class="px-5 py-3.5 border-t border-outline-variant flex items-center justify-end gap-2.5 bg-surface-container-lowest">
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
