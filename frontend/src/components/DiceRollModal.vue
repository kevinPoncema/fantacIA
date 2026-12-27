<script setup lang="ts">
import { ref } from 'vue';
import { ApiClientError } from '@/api/http-client';
import { getDiceBiasDescription, getDiceBiasLabel, getDiceOutcomeLabel } from '@/composables/useFormatters';
import { useRoleplayStore } from '@/stores/chat.store';
import { useToastStore } from '@/stores/toast.store';
import type { DiceBiasMode, GameAttribute, SignedDiceRollResponse } from '@/types/api.types';

const props = defineProps<{
  open: boolean;
  chatId: string;
  diceBiasMode: DiceBiasMode;
  attributes: GameAttribute[];
}>();

const emit = defineEmits<{
  close: [];
  attached: [roll: SignedDiceRollResponse];
}>();

const roleplayStore = useRoleplayStore();
const toastStore = useToastStore();

const DICE_SIDES = [4, 6, 8, 10, 12, 20, 100];
const selectedSides = ref(20);
const selectedAttributeKey = ref('');
const difficulty = ref<number | null>(12);
const reason = ref('');
const isAnimating = ref(false);
const latestResult = ref<SignedDiceRollResponse | null>(null);

const OUTCOME_CLASSES = {
  success: 'border-tertiary/50 bg-tertiary/15 text-tertiary',
  partial_success: 'border-warning/50 bg-warning/15 text-warning',
  failure: 'border-error/50 bg-error/15 text-error',
};

async function executeRoll(): Promise<void> {
  try {
    isAnimating.value = true;
    const response = await roleplayStore.rollDice(props.chatId, {
      sides: selectedSides.value,
      attributeKey: selectedAttributeKey.value || null,
      difficulty: difficulty.value || null,
      reason: reason.value.trim() || null,
    });
    latestResult.value = response;
    window.setTimeout(() => {
      isAnimating.value = false;
    }, 420);
  } catch (error) {
    isAnimating.value = false;
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo lanzar el dado.');
  }
}

function attachToNextTurn(): void {
  if (!latestResult.value) return;
  emit('attached', latestResult.value);
  emit('close');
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
      <div class="w-full max-w-md rounded-lg border border-outline-variant bg-surface-container shadow-2xl overflow-hidden">
        <header class="px-5 py-4 border-b border-outline-variant flex items-center justify-between">
          <div class="flex items-center gap-2.5">
            <span class="material-symbols-outlined text-secondary text-[22px]">casino</span>
            <div>
              <h3 class="font-headline text-headline-md text-on-surface">Tirada de dado</h3>
              <p class="text-[11px] text-on-surface-variant">
                Modo <strong class="text-secondary">{{ getDiceBiasLabel(diceBiasMode) }}</strong>: {{ getDiceBiasDescription(diceBiasMode) }}
              </p>
            </div>
          </div>
          <button type="button" class="p-1 text-on-surface-variant hover:text-on-surface" @click="emit('close')">
            <span class="material-symbols-outlined">close</span>
          </button>
        </header>

        <div class="p-5 flex flex-col gap-4">
          <!-- Dice sides -->
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1.5">Tipo de dado</label>
            <div class="grid grid-cols-7 gap-1.5">
              <button
                v-for="sides in DICE_SIDES"
                :key="sides"
                type="button"
                class="py-2 rounded-sm border font-mono text-mono-sm transition-colors"
                :class="
                  selectedSides === sides
                    ? 'border-secondary bg-secondary/20 text-secondary font-semibold'
                    : 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:text-on-surface'
                "
                @click="selectedSides = sides"
              >
                d{{ sides }}
              </button>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-label-md text-on-surface-variant mb-1">Atributo (opcional)</label>
              <select
                v-model="selectedAttributeKey"
                class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-2 text-body-sm text-on-surface"
              >
                <option value="">Sin modificador</option>
                <option v-for="attr in attributes" :key="attr.key" :value="attr.key">
                  {{ attr.name }} ({{ attr.currentValue >= 0 ? '+' : '' }}{{ attr.currentValue }})
                </option>
              </select>
            </div>
            <div>
              <label class="block text-label-md text-on-surface-variant mb-1">Dificultad (DC)</label>
              <input
                v-model.number="difficulty"
                type="number"
                min="1"
                max="100"
                class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-2 text-body-sm font-mono text-on-surface"
              />
            </div>
          </div>

          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Motivo de la tirada (opcional)</label>
            <input
              v-model="reason"
              type="text"
              placeholder="Ej. Detectar si el tabernero oculta algo"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
            />
          </div>

          <!-- Result Display -->
          <div
            v-if="latestResult"
            class="rounded-lg border p-4 text-center flex flex-col items-center gap-1.5"
            :class="OUTCOME_CLASSES[latestResult.diceRoll.outcome]"
          >
            <div
              class="w-16 h-16 rounded-xl border-2 border-current flex items-center justify-center font-mono text-2xl font-bold tabular-nums"
              :class="isAnimating ? 'animate-dice-tumble' : ''"
            >
              {{ latestResult.diceRoll.total }}
            </div>
            <p class="font-headline text-title-lg mt-1">
              {{ getDiceOutcomeLabel(latestResult.diceRoll.outcome) }}
            </p>
            <p class="font-mono text-[11px] opacity-85">
              Dados: [{{ latestResult.diceRoll.rawRolls.join(', ') }}]
              → {{ latestResult.diceRoll.chosenRoll }}
              <template v-if="latestResult.diceRoll.modifier !== 0">
                {{ latestResult.diceRoll.modifier > 0 ? '+' : '' }}{{ latestResult.diceRoll.modifier }}
              </template>
              <template v-if="latestResult.diceRoll.difficulty">
                vs DC {{ latestResult.diceRoll.difficulty }}
              </template>
            </p>
          </div>
        </div>

        <footer class="px-5 py-3.5 border-t border-outline-variant flex items-center justify-end gap-2.5 bg-surface-container-lowest">
          <button
            type="button"
            class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high text-label-lg text-on-surface hover:bg-surface-bright"
            :disabled="roleplayStore.isRolling"
            @click="executeRoll"
          >
            {{ roleplayStore.isRolling ? 'Tirando...' : latestResult ? 'Tirar de nuevo' : 'Lanzar dado' }}
          </button>
          <button
            v-if="latestResult"
            type="button"
            class="px-4 py-2 rounded-sm bg-secondary hover:bg-secondary/90 text-on-secondary text-label-lg font-semibold"
            @click="attachToNextTurn"
          >
            Usar en el turno
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
