<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  enrichModelsForProvider,
  sortEnrichedModels,
  type EnrichedAiModel,
  type ModelSortMode,
} from '@/composables/useModelMetadata';
import { useCatalogStore } from '@/stores/settings-catalog.store';
import type { AiProvider } from '@/types/api.types';

const props = withDefaults(
  defineProps<{
    provider: AiProvider;
    modelKey: string;
    compact?: boolean;
  }>(),
  {
    compact: false,
  },
);

const emit = defineEmits<{
  'update:provider': [value: AiProvider];
  'update:modelKey': [value: string];
}>();

const catalogStore = useCatalogStore();
const sortMode = ref<ModelSortMode>('intelligence');

const orderedProviders = computed(() =>
  [...catalogStore.providers].sort((first, second) => {
    if (first.provider === 'openrouter') return -1;
    if (second.provider === 'openrouter') return 1;
    return first.displayName.localeCompare(second.displayName);
  }),
);

const enrichedModels = computed(() => {
  const rawModels = catalogStore.getActiveModels(props.provider);
  return enrichModelsForProvider(props.provider, rawModels);
});

const freeModels = computed(() =>
  sortEnrichedModels(
    enrichedModels.value.filter((model) => model.guidance.isFree && !model.guidance.isLocal),
    'intelligence',
  ),
);

const paidModels = computed(() =>
  sortEnrichedModels(
    enrichedModels.value.filter((model) => !model.guidance.isFree && !model.guidance.isLocal),
    sortMode.value,
  ),
);

const localModels = computed(() =>
  sortEnrichedModels(
    enrichedModels.value.filter((model) => model.guidance.isLocal),
    sortMode.value,
  ),
);

const TIER_BADGE_CLASSES: Record<EnrichedAiModel['guidance']['intelligenceTier'], string> = {
  peak: 'border-secondary/45 bg-secondary/15 text-secondary',
  high: 'border-primary/40 bg-primary/15 text-primary',
  medium: 'border-outline-variant bg-surface-container-high text-on-surface',
  light: 'border-outline-variant bg-surface-container-lowest text-on-surface-variant',
};

function selectProvider(nextProvider: AiProvider): void {
  if (nextProvider === props.provider) return;
  emit('update:provider', nextProvider);
  const nextModels = enrichModelsForProvider(
    nextProvider,
    catalogStore.getActiveModels(nextProvider),
  );
  if (nextModels.length > 0 && !nextModels.some((model) => model.modelKey === props.modelKey)) {
    const ordered = sortEnrichedModels(nextModels, sortMode.value);
    emit('update:modelKey', ordered[0]!.modelKey);
  }
}

function selectModel(model: EnrichedAiModel): void {
  emit('update:modelKey', model.modelKey);
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- Provider Tabs (OpenRouter primary, Ollama secondary) -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div
        class="grid gap-1.5 p-1 rounded-md bg-surface-container-lowest border border-outline-variant sm:w-auto"
        :class="orderedProviders.length > 1 ? 'grid-cols-2' : 'grid-cols-1'"
      >
        <button
          v-for="entry in orderedProviders"
          :key="entry.provider"
          type="button"
          class="px-3 py-1.5 rounded-sm text-label-md font-medium transition-colors inline-flex items-center justify-center gap-1.5"
          :class="
            provider === entry.provider
              ? entry.provider === 'openrouter'
                ? 'bg-primary-container/20 text-primary border border-primary/40'
                : 'bg-tertiary/15 text-tertiary border border-tertiary/40'
              : 'text-on-surface-variant hover:text-on-surface border border-transparent'
          "
          @click="selectProvider(entry.provider)"
        >
          <span class="material-symbols-outlined text-[16px]">
            {{ entry.provider === 'openrouter' ? 'cloud' : 'computer' }}
          </span>
          {{ entry.displayName }}
        </button>
      </div>

      <!-- Sort Toggle (Intelligence vs Cost) -->
      <div
        v-if="provider === 'openrouter'"
        class="flex items-center gap-1.5 text-[12px]"
      >
        <span class="text-on-surface-variant">Ordenar:</span>
        <div class="inline-flex rounded-sm border border-outline-variant bg-surface-container-lowest p-0.5">
          <button
            type="button"
            class="px-2.5 py-1 rounded-xs transition-colors"
            :class="
              sortMode === 'intelligence'
                ? 'bg-surface-container-high text-secondary font-medium'
                : 'text-on-surface-variant hover:text-on-surface'
            "
            @click="sortMode = 'intelligence'"
          >
            Inteligencia
          </button>
          <button
            type="button"
            class="px-2.5 py-1 rounded-xs transition-colors"
            :class="
              sortMode === 'cost'
                ? 'bg-surface-container-high text-tertiary font-medium'
                : 'text-on-surface-variant hover:text-on-surface'
            "
            @click="sortMode = 'cost'"
          >
            Costo
          </button>
        </div>
      </div>
    </div>

    <!-- Model Sections Container -->
    <div
      class="flex flex-col gap-4 overflow-y-auto pr-1"
      :class="compact ? 'max-h-[340px]' : ''"
    >
      <!-- OpenRouter Free Section -->
      <section v-if="provider === 'openrouter' && freeModels.length > 0" class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <h4 class="text-label-sm uppercase tracking-wider text-tertiary font-semibold flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[15px]">redeem</span>
            Modelos gratis de OpenRouter (:free)
          </h4>
          <span class="text-[11px] text-on-surface-variant">Cuota diaria variable</span>
        </div>

        <div class="grid grid-cols-1 gap-2" :class="!compact ? 'sm:grid-cols-2' : ''">
          <button
            v-for="model in freeModels"
            :key="model.modelKey"
            type="button"
            class="rounded-md border p-3 text-left transition-all flex flex-col gap-1.5"
            :class="
              modelKey === model.modelKey
                ? 'border-tertiary bg-tertiary/10 shadow-sm'
                : 'border-outline-variant bg-surface-container-lowest hover:border-tertiary/50 hover:bg-surface-container-high'
            "
            @click="selectModel(model)"
          >
            <div class="flex items-start justify-between gap-2">
              <p class="text-title-sm text-on-surface leading-snug">{{ model.displayName }}</p>
              <span class="px-1.5 py-0.5 rounded-xs border border-tertiary/40 bg-tertiary/15 text-tertiary font-mono text-[10px] font-semibold shrink-0">
                GRATIS
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <span
                class="px-1.5 py-0.5 rounded-xs border text-[10px] font-medium"
                :class="TIER_BADGE_CLASSES[model.guidance.intelligenceTier]"
              >
                Inteligencia: {{ model.guidance.intelligenceLabel }}
              </span>
              <span class="font-mono text-[10px] text-on-surface-variant">
                {{ model.formattedContextLabel }} ctx
              </span>
              <span class="font-mono text-[10px] text-tertiary">
                $0/1M
              </span>
            </div>

            <p class="text-[11px] text-on-surface-variant leading-snug">
              {{ model.guidance.recommendedRole }}
            </p>
          </button>
        </div>
      </section>

      <!-- OpenRouter Paid Section -->
      <section v-if="provider === 'openrouter' && paidModels.length > 0" class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <h4 class="text-label-sm uppercase tracking-wider text-on-surface-variant font-semibold flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[15px] text-secondary">bolt</span>
            Modelos de pago (BYOK) — {{ sortMode === 'intelligence' ? 'Mayor a menor inteligencia' : 'Más barato a más caro' }}
          </h4>
        </div>

        <div class="grid grid-cols-1 gap-2" :class="!compact ? 'sm:grid-cols-2' : ''">
          <button
            v-for="model in paidModels"
            :key="model.modelKey"
            type="button"
            class="rounded-md border p-3 text-left transition-all flex flex-col gap-1.5"
            :class="
              modelKey === model.modelKey
                ? 'border-primary bg-primary/10 shadow-sm'
                : 'border-outline-variant bg-surface-container-lowest hover:border-outline-focus hover:bg-surface-container-high'
            "
            @click="selectModel(model)"
          >
            <div class="flex items-start justify-between gap-2">
              <p class="text-title-sm text-on-surface leading-snug">{{ model.displayName }}</p>
              <span
                v-if="modelKey === model.modelKey"
                class="material-symbols-outlined text-primary text-[18px] shrink-0"
              >
                check_circle
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <span
                class="px-1.5 py-0.5 rounded-xs border text-[10px] font-medium"
                :class="TIER_BADGE_CLASSES[model.guidance.intelligenceTier]"
              >
                {{ model.guidance.intelligenceLabel }}
              </span>
              <span class="font-mono text-[10px] text-secondary tabular-nums">
                {{ model.formattedPriceLabel }}
              </span>
              <span class="font-mono text-[10px] text-on-surface-variant">
                {{ model.formattedContextLabel }} ctx
              </span>
            </div>

            <p class="text-[11px] text-on-surface-variant leading-snug">
              {{ model.guidance.recommendedRole }}
              <template v-if="model.guidance.cacheReadCostPerM !== null">
                · Caché ~${{ model.guidance.cacheReadCostPerM }}/1M
              </template>
            </p>
          </button>
        </div>

        <p class="text-[11px] text-outline leading-snug">
          Tarifas base orientativas (entrada / salida por 1M tokens USD). Las rutas reales dependen de tu configuración en OpenRouter.
        </p>
      </section>

      <!-- Ollama Local Section -->
      <section v-if="provider === 'ollama'" class="flex flex-col gap-2">
        <h4 class="text-label-sm uppercase tracking-wider text-tertiary font-semibold flex items-center gap-1.5">
          <span class="material-symbols-outlined text-[15px]">computer</span>
          Modelos locales (Ollama)
        </h4>
        <div class="grid grid-cols-1 gap-2">
          <button
            v-for="model in localModels"
            :key="model.modelKey"
            type="button"
            class="rounded-md border p-3 text-left transition-all flex flex-col gap-1.5"
            :class="
              modelKey === model.modelKey
                ? 'border-tertiary bg-tertiary/10 shadow-sm'
                : 'border-outline-variant bg-surface-container-lowest hover:border-tertiary/50 hover:bg-surface-container-high'
            "
            @click="selectModel(model)"
          >
            <div class="flex items-start justify-between gap-2">
              <p class="text-title-sm text-on-surface">{{ model.displayName }}</p>
              <span class="px-1.5 py-0.5 rounded-xs border border-tertiary/40 bg-tertiary/15 text-tertiary font-mono text-[10px] font-semibold">
                LOCAL
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-2 font-mono text-[10px] text-on-surface-variant">
              <span>{{ model.providerModelId }}</span>
              <span>· {{ model.formattedContextLabel }} ctx</span>
              <span class="text-tertiary">· $0</span>
            </div>
            <p class="text-[11px] text-on-surface-variant">{{ model.guidance.recommendedRole }}</p>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>
