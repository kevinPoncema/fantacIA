<script setup lang="ts">
import { ref, watch } from 'vue';
import { ApiClientError } from '@/api/http-client';
import { useRoleplayStore } from '@/stores/chat.store';
import { useToastStore } from '@/stores/toast.store';
import type { GameAttribute, GameInventoryItem, GameNpcNote, GameStateRecord } from '@/types/api.types';

const props = defineProps<{
  chatId: string;
  gameState: GameStateRecord;
}>();

const roleplayStore = useRoleplayStore();
const toastStore = useToastStore();

const isEditing = ref(false);
const isSaving = ref(false);

const draftLocation = ref('');
const draftObjective = ref('');
const draftAttributes = ref<GameAttribute[]>([]);
const draftInventory = ref<GameInventoryItem[]>([]);
const draftNpcNotes = ref<GameNpcNote[]>([]);
const draftStatusesText = ref('');

function syncDraftFromProps(): void {
  draftLocation.value = props.gameState.location ?? '';
  draftObjective.value = props.gameState.currentObjective ?? '';
  draftAttributes.value = props.gameState.attributes.map((item) => ({ ...item }));
  draftInventory.value = props.gameState.inventory.map((item) => ({ ...item }));
  draftNpcNotes.value = props.gameState.npcNotes.map((item) => ({ ...item }));
  draftStatusesText.value = props.gameState.activeStatuses.join(', ');
}

watch(() => props.gameState, syncDraftFromProps, { immediate: true, deep: true });

function getAttributePercent(attr: GameAttribute): number {
  if (!attr.maxValue || attr.maxValue <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((attr.currentValue / attr.maxValue) * 100)));
}

function addAttribute(): void {
  draftAttributes.value.push({
    key: `attr_${Date.now().toString(36)}`,
    name: 'Nuevo atributo',
    description: null,
    currentValue: 1,
    maxValue: null,
  });
}

function addInventoryItem(): void {
  draftInventory.value.push({
    name: 'Objeto',
    quantity: 1,
    description: null,
    numericProps: null,
  });
}

function addNpcNote(): void {
  draftNpcNotes.value.push({ name: 'NPC', note: '' });
}

async function saveEdits(): Promise<void> {
  isSaving.value = true;
  try {
    await roleplayStore.saveGameState(props.chatId, {
      location: draftLocation.value.trim() || null,
      currentObjective: draftObjective.value.trim() || null,
      attributes: draftAttributes.value,
      inventory: draftInventory.value,
      npcNotes: draftNpcNotes.value,
      activeStatuses: draftStatusesText.value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    });
    toastStore.success('Ficha de partida actualizada.');
    isEditing.value = false;
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo guardar la ficha.');
  } finally {
    isSaving.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- Header Action -->
    <div class="flex items-center justify-between">
      <span class="text-label-sm uppercase tracking-wider text-secondary font-semibold">
        Ficha viva (GameState)
      </span>
      <button
        v-if="!isEditing"
        type="button"
        class="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border border-outline-variant bg-surface-container-high hover:border-secondary/50 text-label-sm text-on-surface"
        @click="isEditing = true"
      >
        <span class="material-symbols-outlined text-[14px]">edit</span>
        Editar
      </button>
      <div v-else class="flex items-center gap-1.5">
        <button
          type="button"
          class="px-2 py-1 rounded-sm text-label-sm text-on-surface-variant hover:text-on-surface"
          @click="isEditing = false; syncDraftFromProps()"
        >
          Cancelar
        </button>
        <button
          type="button"
          class="px-2.5 py-1 rounded-sm bg-secondary text-on-secondary text-label-sm font-medium disabled:opacity-50"
          :disabled="isSaving"
          @click="saveEdits"
        >
          {{ isSaving ? '...' : 'Guardar' }}
        </button>
      </div>
    </div>

    <!-- Read Mode -->
    <template v-if="!isEditing">
      <section class="rounded-md border border-outline-variant bg-surface-container p-3 flex flex-col gap-2">
        <div class="flex items-start gap-2">
          <span class="material-symbols-outlined text-secondary text-[18px] mt-0.5">location_on</span>
          <div class="min-w-0">
            <p class="text-[11px] uppercase tracking-wider text-on-surface-variant">Ubicación</p>
            <p class="text-body-md text-on-surface font-medium">
              {{ gameState.location || 'Sin definir' }}
            </p>
          </div>
        </div>
        <div class="flex items-start gap-2 pt-2 border-t border-outline-variant/60">
          <span class="material-symbols-outlined text-primary text-[18px] mt-0.5">flag</span>
          <div class="min-w-0">
            <p class="text-[11px] uppercase tracking-wider text-on-surface-variant">Objetivo actual</p>
            <p class="text-body-sm text-on-surface leading-relaxed">
              {{ gameState.currentObjective || 'Sin objetivo asignado' }}
            </p>
          </div>
        </div>
      </section>

      <!-- Attributes -->
      <section class="flex flex-col gap-2">
        <h4 class="text-label-sm uppercase tracking-wider text-on-surface-variant">Atributos</h4>
        <div v-if="gameState.attributes.length === 0" class="text-body-sm text-on-surface-variant italic">
          Sin atributos registrados.
        </div>
        <div
          v-for="attr in gameState.attributes"
          :key="attr.key"
          class="rounded-md border border-outline-variant bg-surface-container p-2.5"
        >
          <div class="flex items-center justify-between text-body-sm">
            <span class="font-medium text-on-surface">{{ attr.name }}</span>
            <span class="font-mono text-mono-sm text-secondary tabular-nums">
              {{ attr.currentValue }}<template v-if="attr.maxValue !== null"> / {{ attr.maxValue }}</template>
            </span>
          </div>
          <div
            v-if="attr.maxValue !== null && attr.maxValue > 0"
            class="mt-1.5 h-1.5 rounded-full bg-surface-container-highest overflow-hidden"
          >
            <div
              class="h-full rounded-full transition-all duration-300"
              :class="getAttributePercent(attr) > 35 ? 'bg-tertiary' : 'bg-error'"
              :style="{ width: `${getAttributePercent(attr)}%` }"
            />
          </div>
          <p v-if="attr.description" class="mt-1 text-[11px] text-on-surface-variant">
            {{ attr.description }}
          </p>
        </div>
      </section>

      <!-- Active Statuses -->
      <section v-if="gameState.activeStatuses.length > 0" class="flex flex-col gap-1.5">
        <h4 class="text-label-sm uppercase tracking-wider text-on-surface-variant">Estados activos</h4>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="status in gameState.activeStatuses"
            :key="status"
            class="px-2 py-0.5 rounded-full border border-warning/35 bg-warning/10 text-warning text-[11px]"
          >
            {{ status }}
          </span>
        </div>
      </section>

      <!-- Inventory -->
      <section class="flex flex-col gap-2">
        <h4 class="text-label-sm uppercase tracking-wider text-on-surface-variant">Inventario</h4>
        <div v-if="gameState.inventory.length === 0" class="text-body-sm text-on-surface-variant italic">
          Mochila vacía.
        </div>
        <div
          v-for="(item, idx) in gameState.inventory"
          :key="`${item.name}-${idx}`"
          class="rounded-md border border-outline-variant bg-surface-container p-2.5 flex items-start justify-between gap-2"
        >
          <div class="min-w-0">
            <p class="text-body-sm text-on-surface font-medium">{{ item.name }}</p>
            <p v-if="item.description" class="text-[11px] text-on-surface-variant">{{ item.description }}</p>
          </div>
          <span class="px-1.5 py-0.5 rounded-xs bg-surface-container-high font-mono text-[11px] text-on-surface tabular-nums shrink-0">
            ×{{ item.quantity }}
          </span>
        </div>
      </section>

      <!-- NPC Notes -->
      <section v-if="gameState.npcNotes.length > 0" class="flex flex-col gap-2">
        <h4 class="text-label-sm uppercase tracking-wider text-on-surface-variant">NPCs conocidos</h4>
        <div
          v-for="(npc, idx) in gameState.npcNotes"
          :key="`${npc.name}-${idx}`"
          class="rounded-md border border-outline-variant bg-surface-container p-2.5"
        >
          <p class="text-body-sm text-on-surface font-medium">{{ npc.name }}</p>
          <p class="text-[11px] text-on-surface-variant mt-0.5">{{ npc.note }}</p>
        </div>
      </section>
    </template>

    <!-- Edit Mode -->
    <template v-else>
      <div class="flex flex-col gap-3">
        <div>
          <label class="text-[11px] text-on-surface-variant">Ubicación</label>
          <input
            v-model="draftLocation"
            class="mt-1 w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-body-sm text-on-surface"
          />
        </div>
        <div>
          <label class="text-[11px] text-on-surface-variant">Objetivo actual</label>
          <textarea
            v-model="draftObjective"
            rows="2"
            class="mt-1 w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-body-sm text-on-surface"
          />
        </div>
        <div>
          <label class="text-[11px] text-on-surface-variant">Estados activos (separados por coma)</label>
          <input
            v-model="draftStatusesText"
            class="mt-1 w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-body-sm text-on-surface"
            placeholder="Fatigado, Inspirado"
          />
        </div>

        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] uppercase tracking-wider text-on-surface-variant">Atributos</span>
            <button type="button" class="text-[11px] text-secondary hover:underline" @click="addAttribute">+ Añadir</button>
          </div>
          <div
            v-for="(attr, idx) in draftAttributes"
            :key="idx"
            class="grid grid-cols-12 gap-1.5 items-center"
          >
            <input v-model="attr.name" class="col-span-5 rounded-sm border border-outline-variant bg-surface-container-lowest px-2 py-1 text-body-sm" />
            <input v-model.number="attr.currentValue" type="number" class="col-span-3 rounded-sm border border-outline-variant bg-surface-container-lowest px-2 py-1 text-body-sm font-mono" />
            <input v-model.number="attr.maxValue" type="number" placeholder="Máx" class="col-span-3 rounded-sm border border-outline-variant bg-surface-container-lowest px-2 py-1 text-body-sm font-mono" />
            <button type="button" class="col-span-1 text-on-surface-variant hover:text-error" @click="draftAttributes.splice(idx, 1)">
              <span class="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] uppercase tracking-wider text-on-surface-variant">Inventario</span>
            <button type="button" class="text-[11px] text-secondary hover:underline" @click="addInventoryItem">+ Añadir</button>
          </div>
          <div
            v-for="(item, idx) in draftInventory"
            :key="idx"
            class="grid grid-cols-12 gap-1.5 items-center"
          >
            <input v-model="item.name" class="col-span-8 rounded-sm border border-outline-variant bg-surface-container-lowest px-2 py-1 text-body-sm" />
            <input v-model.number="item.quantity" type="number" min="1" class="col-span-3 rounded-sm border border-outline-variant bg-surface-container-lowest px-2 py-1 text-body-sm font-mono" />
            <button type="button" class="col-span-1 text-on-surface-variant hover:text-error" @click="draftInventory.splice(idx, 1)">
              <span class="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] uppercase tracking-wider text-on-surface-variant">NPCs</span>
            <button type="button" class="text-[11px] text-secondary hover:underline" @click="addNpcNote">+ Añadir</button>
          </div>
          <div
            v-for="(npc, idx) in draftNpcNotes"
            :key="idx"
            class="flex flex-col gap-1 p-2 rounded-sm border border-outline-variant"
          >
            <div class="flex items-center gap-1.5">
              <input v-model="npc.name" placeholder="Nombre" class="flex-1 rounded-sm border border-outline-variant bg-surface-container-lowest px-2 py-1 text-body-sm" />
              <button type="button" class="text-on-surface-variant hover:text-error" @click="draftNpcNotes.splice(idx, 1)">
                <span class="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
            <input v-model="npc.note" placeholder="Nota breve" class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2 py-1 text-body-sm" />
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
