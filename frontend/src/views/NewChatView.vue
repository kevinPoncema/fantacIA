<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { characterChatApi, roleplayApi } from '@/api/chats.api';
import { ApiClientError } from '@/api/http-client';
import { charactersApi } from '@/api/world.api';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import CharacterPickerModal from '@/components/CharacterPickerModal.vue';
import ModelPicker from '@/components/ModelPicker.vue';
import { getDiceBiasDescription, getDiceBiasLabel } from '@/composables/useFormatters';
import { isChatModelEntry } from '@/composables/useModelMetadata';
import { useCatalogStore, useSettingsStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import { usePersonasStore } from '@/stores/world.store';
import type {
  AiProvider,
  CharacterRecord,
  ChatMode,
  DiceBiasMode,
  GameAttribute,
} from '@/types/api.types';

type NarrativeRole = 'ally' | 'antagonist' | 'villain';

interface SelectedParticipantEntry {
  character: CharacterRecord;
  narrativeRole: NarrativeRole;
}

const MAX_ROLEPLAY_CHARACTERS = 5;
const NARRATIVE_ROLE_LABELS: Record<NarrativeRole, string> = {
  ally: 'Aliado',
  antagonist: 'Antagonista',
  villain: 'Villano',
};

const NARRATIVE_ROLE_STYLES: Record<NarrativeRole, string> = {
  ally: 'border-tertiary/40 bg-tertiary/10 text-tertiary',
  antagonist: 'border-warning/40 bg-warning/10 text-warning',
  villain: 'border-error/40 bg-error/10 text-error',
};

const route = useRoute();
const router = useRouter();
const personasStore = usePersonasStore();
const catalogStore = useCatalogStore();
const settingsStore = useSettingsStore();
const toastStore = useToastStore();

const mode = ref<ChatMode>(
  route.query.mode === 'roleplay_game' ? 'roleplay_game' : 'standard_chat',
);
const title = ref('');
const selectedParticipants = ref<SelectedParticipantEntry[]>([]);
const selectedPersonaId = ref('');
const activeProvider = ref<AiProvider>('openrouter');
const activeModelKey = ref('');
const maxOutputTokens = ref(600);
const diceBiasMode = ref<DiceBiasMode>('favorable');
const includeWelcomeMessage = ref(true);
const showCharacterPicker = ref(false);

// Initial RPG state & scenario
const initialScenario = ref('');
const initialLocation = ref('');
const initialObjective = ref('');
const initialAttributes = ref<GameAttribute[]>([
  { key: 'health', name: 'Vida', description: 'Vitalidad física', currentValue: 20, maxValue: 20 },
  { key: 'wits', name: 'Ingenio', description: 'Astucia y percepción', currentValue: 2, maxValue: null },
]);
const isCreating = ref(false);

const selectedCharacterIds = computed(() =>
  selectedParticipants.value.map((entry) => entry.character.id),
);

const maxSelectableCount = computed(() =>
  mode.value === 'roleplay_game' ? MAX_ROLEPLAY_CHARACTERS : 5,
);

function toggleCharacter(character: CharacterRecord): void {
  const existingIndex = selectedParticipants.value.findIndex(
    (entry) => entry.character.id === character.id,
  );
  if (existingIndex !== -1) {
    selectedParticipants.value.splice(existingIndex, 1);
    return;
  }
  if (selectedParticipants.value.length >= maxSelectableCount.value) {
    toastStore.warning(`Puedes seleccionar hasta ${maxSelectableCount.value} personajes principales.`);
    return;
  }
  selectedParticipants.value.push({
    character,
    narrativeRole: 'ally',
  });
}

function removeParticipant(characterId: string): void {
  selectedParticipants.value = selectedParticipants.value.filter(
    (entry) => entry.character.id !== characterId,
  );
}

function buildParticipantLocalNotes(
  entry: SelectedParticipantEntry,
  index: number,
): string | null {
  const parts: string[] = [
    `Rol narrativo en la partida: ${NARRATIVE_ROLE_LABELS[entry.narrativeRole]}.`,
  ];
  if (index === 0 && initialScenario.value.trim()) {
    parts.push(`Escenario inicial: ${initialScenario.value.trim()}`);
  }
  return parts.join('\n');
}

async function handleCreate(): Promise<void> {
  if (selectedParticipants.value.length === 0) {
    toastStore.warning('Selecciona al menos un personaje para iniciar.');
    return;
  }
  if (!activeModelKey.value) {
    toastStore.warning('Selecciona un modelo de IA.');
    return;
  }
  if (mode.value === 'roleplay_game' && !initialScenario.value.trim()) {
    toastStore.warning('Describe el escenario inicial de la aventura.');
    return;
  }

  isCreating.value = true;
  try {
    if (mode.value === 'standard_chat') {
      const created = await characterChatApi.create({
        title: title.value.trim() || undefined,
        characterIds: selectedCharacterIds.value,
        personaId: selectedPersonaId.value || null,
        activeProvider: activeProvider.value,
        activeModelKey: activeModelKey.value,
        maxOutputTokens: maxOutputTokens.value,
        includeWelcomeMessage: includeWelcomeMessage.value,
      });
      toastStore.success('Chat creado correctamente.');
      await router.push(`/chats/${created.id}/chat`);
    } else {
      const created = await roleplayApi.create({
        title: title.value.trim() || undefined,
        personaId: selectedPersonaId.value || null,
        participants: selectedParticipants.value.map((entry, index) => ({
          characterId: entry.character.id,
          roleInChat: index === 0 ? 'game_master' : 'companion',
          isActiveInScene: true,
          localNotes: buildParticipantLocalNotes(entry, index),
        })),
        activeProvider: activeProvider.value,
        activeModelKey: activeModelKey.value,
        maxOutputTokens: maxOutputTokens.value,
        diceBiasMode: diceBiasMode.value,
        includeWelcomeMessage: includeWelcomeMessage.value,
        initialGameState: {
          location: initialLocation.value.trim() || null,
          currentObjective:
            initialObjective.value.trim() ||
            initialScenario.value.trim().slice(0, 180) ||
            null,
          attributes: initialAttributes.value,
          inventory: [],
          npcNotes: [],
          activeStatuses: [],
        },
      });
      toastStore.success('Partida de rol iniciada.');
      await router.push(`/chats/${created.id}/roleplay`);
    }
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo crear la partida.');
  } finally {
    isCreating.value = false;
  }
}

onMounted(async () => {
  await Promise.all([
    personasStore.loadPersonas().catch(() => {}),
    catalogStore.loadCatalog(),
    settingsStore.loadSettings().catch(() => {}),
  ]);

  if (typeof route.query.characterId === 'string') {
    try {
      const preselected = await charactersApi.get(route.query.characterId);
      selectedParticipants.value = [{ character: preselected, narrativeRole: 'ally' }];
    } catch {
      // Ignore invalid preselected query id
    }
  }

  const preferred = settingsStore.findCredential('openrouter')?.preferredModelKey;
  const openrouterModels = catalogStore.getActiveModels('openrouter').filter(isChatModelEntry);
  if (preferred && openrouterModels.some((model) => model.modelKey === preferred)) {
    activeModelKey.value = preferred;
  } else if (openrouterModels.length > 0) {
    activeModelKey.value = openrouterModels[0]!.modelKey;
  }
});
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
    <header class="mb-6">
      <h1 class="font-headline text-display-lg-mobile sm:text-display-lg text-on-surface">
        Nueva partida o chat
      </h1>
      <p class="mt-1 text-body-md text-on-surface-variant">
        El modo se congela al crear la conversación; el proveedor y el modelo pueden cambiarse en caliente.
      </p>
    </header>

    <form class="flex flex-col gap-6" @submit.prevent="handleCreate">
      <!-- Mode Selector -->
      <section class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          class="rounded-lg border p-4 text-left transition-all"
          :class="
            mode === 'standard_chat'
              ? 'border-primary bg-primary/10 shadow-sm'
              : 'border-outline-variant bg-surface-container hover:border-outline-focus'
          "
          @click="mode = 'standard_chat'"
        >
          <div class="flex items-center gap-2 text-primary">
            <span class="material-symbols-outlined">chat_bubble</span>
            <span class="font-headline text-headline-md text-on-surface">Chat convencional</span>
          </div>
          <p class="mt-1.5 text-body-sm text-on-surface-variant">
            Diálogo directo e inmersivo con uno o más personajes activos.
          </p>
        </button>

        <button
          type="button"
          class="rounded-lg border p-4 text-left transition-all"
          :class="
            mode === 'roleplay_game'
              ? 'border-secondary bg-secondary/10 shadow-sm'
              : 'border-outline-variant bg-surface-container hover:border-outline-focus'
          "
          @click="mode = 'roleplay_game'"
        >
          <div class="flex items-center gap-2 text-secondary">
            <span class="material-symbols-outlined">casino</span>
            <span class="font-headline text-headline-md text-on-surface">Rol Game (GM)</span>
          </div>
          <p class="mt-1.5 text-body-sm text-on-surface-variant">
            Maestro de Juego con escenario inicial, hasta 5 personajes principales, ficha viva y dados reales.
          </p>
        </button>
      </section>

      <!-- Basic Config -->
      <section class="rounded-lg border border-outline-variant bg-surface-container p-5 flex flex-col gap-4">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Título de la conversación (opcional)</label>
            <input
              v-model="title"
              maxlength="160"
              placeholder="Ej. Las Ruinas del Alba"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface"
            />
          </div>
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-label-md text-on-surface-variant">
                {{ mode === 'roleplay_game' ? 'Tu personaje (Persona)' : 'Tu identidad (Persona opcional)' }}
              </label>
              <RouterLink to="/personas" class="text-[11px] text-primary hover:underline">
                Gestionar
              </RouterLink>
            </div>
            <select
              v-model="selectedPersonaId"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface"
            >
              <option value="">Sin Persona vinculada</option>
              <option v-for="persona in personasStore.personas" :key="persona.id" :value="persona.id">
                {{ persona.name }} {{ persona.pronouns ? `(${persona.pronouns})` : '' }}
              </option>
            </select>
          </div>
        </div>

        <div class="pt-1 border-t border-outline-variant/60">
          <label class="block text-label-md text-on-surface-variant mb-2.5">
            Proveedor y modelo de IA
          </label>
          <ModelPicker
            v-model:provider="activeProvider"
            v-model:model-key="activeModelKey"
          />
        </div>

        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
          <div class="flex-1">
            <div class="flex justify-between text-label-md mb-1">
              <span class="text-on-surface-variant">Límite de tokens por respuesta</span>
              <span class="font-mono text-primary">{{ maxOutputTokens }}</span>
            </div>
            <input v-model.number="maxOutputTokens" type="range" min="150" max="2000" step="50" class="w-full accent-primary" />
          </div>

          <label class="flex items-center gap-2 text-body-sm text-on-surface cursor-pointer shrink-0">
            <input v-model="includeWelcomeMessage" type="checkbox" class="rounded accent-primary" />
            <span>Incluir mensaje de bienvenida</span>
          </label>
        </div>
      </section>

      <!-- Dynamic Character Selection -->
      <section class="rounded-lg border border-outline-variant bg-surface-container p-5 flex flex-col gap-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="font-headline text-headline-md text-on-surface">
              {{
                mode === 'roleplay_game'
                  ? `Personajes principales (${selectedParticipants.length} / ${MAX_ROLEPLAY_CHARACTERS})`
                  : `Personajes seleccionados (${selectedParticipants.length})`
              }}
            </h2>
            <p class="text-body-sm text-on-surface-variant">
              {{
                mode === 'roleplay_game'
                  ? 'Agrega hasta 5 personajes y asigna su rol narrativo (Aliado, Antagonista o Villano).'
                  : 'Busca y elige los personajes que participarán en esta conversación.'
              }}
            </p>
          </div>

          <button
            type="button"
            class="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-sm border border-primary/45 bg-primary/10 text-primary hover:bg-primary/20 text-label-md font-medium shrink-0"
            @click="showCharacterPicker = true"
          >
            <span class="material-symbols-outlined text-[18px]">search</span>
            Buscar y seleccionar
          </button>
        </div>

        <div
          v-if="selectedParticipants.length === 0"
          class="rounded-md border border-dashed border-outline-variant bg-surface-container-lowest p-6 text-center text-body-sm text-on-surface-variant"
        >
          Aún no has seleccionado personajes. Usa <strong class="text-on-surface">Buscar y seleccionar</strong> para abrir el buscador dinámico.
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div
            v-for="entry in selectedParticipants"
            :key="entry.character.id"
            class="rounded-md border border-outline-variant bg-surface-container-lowest p-3 flex flex-col gap-2.5"
          >
            <div class="flex items-center gap-3">
              <CharacterAvatar :src="entry.character.avatarUrl" :name="entry.character.name" size="sm" />
              <div class="flex-1 min-w-0">
                <p class="text-title-sm text-on-surface truncate">{{ entry.character.name }}</p>
                <p class="text-[11px] text-on-surface-variant truncate">
                  {{ entry.character.introduction }}
                </p>
              </div>
              <button
                type="button"
                class="p-1 rounded-sm text-on-surface-variant hover:text-error hover:bg-error/10 shrink-0"
                title="Quitar personaje"
                @click="removeParticipant(entry.character.id)"
              >
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div v-if="mode === 'roleplay_game'" class="grid grid-cols-3 gap-1.5">
              <button
                v-for="role in (['ally', 'antagonist', 'villain'] as NarrativeRole[])"
                :key="role"
                type="button"
                class="py-1 rounded-xs border text-[11px] font-medium transition-colors"
                :class="
                  entry.narrativeRole === role
                    ? NARRATIVE_ROLE_STYLES[role]
                    : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
                "
                @click="entry.narrativeRole = role"
              >
                {{ NARRATIVE_ROLE_LABELS[role] }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- RPG Initial Scenario & State -->
      <section
        v-if="mode === 'roleplay_game'"
        class="rounded-lg border border-secondary/35 bg-surface-container p-5 flex flex-col gap-4"
      >
        <h2 class="font-headline text-headline-md text-secondary">Configuración inicial de Rol Game</h2>

        <div>
          <label class="block text-label-md text-on-surface-variant mb-1">
            Escenario inicial <span class="text-secondary">*</span>
          </label>
          <textarea
            v-model="initialScenario"
            required
            rows="4"
            placeholder="Describe cómo comienza la aventura: el ambiente, la situación inmediata, el conflicto y el papel de tu personaje..."
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:border-secondary resize-y"
          />
        </div>

        <div>
          <label class="block text-label-md text-on-surface-variant mb-1.5">Sesgo del dado</label>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              v-for="bias in (['fair', 'favorable', 'epic'] as DiceBiasMode[])"
              :key="bias"
              type="button"
              class="p-3 rounded-sm border text-left transition-colors"
              :class="
                diceBiasMode === bias
                  ? 'border-secondary bg-secondary/15 text-secondary'
                  : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:text-on-surface'
              "
              @click="diceBiasMode = bias"
            >
              <p class="text-label-md font-semibold">{{ getDiceBiasLabel(bias) }}</p>
              <p class="mt-1 text-[11px] leading-snug opacity-85">
                {{ getDiceBiasDescription(bias) }}
              </p>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Ubicación inicial</label>
            <input
              v-model="initialLocation"
              placeholder="Ej. Posada del Roble"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
            />
          </div>
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Objetivo inicial</label>
            <input
              v-model="initialObjective"
              placeholder="Ej. Encontrar la llave del santuario"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
            />
          </div>
        </div>
      </section>

      <div class="flex justify-end gap-3">
        <RouterLink
          to="/chats"
          class="px-4 py-2.5 rounded-sm border border-outline-variant bg-surface-container-high text-label-lg text-on-surface"
        >
          Cancelar
        </RouterLink>
        <button
          type="submit"
          class="px-6 py-2.5 rounded-sm text-white text-label-lg font-medium min-h-[44px] disabled:opacity-50"
          :class="mode === 'roleplay_game' ? 'bg-secondary text-on-secondary hover:bg-secondary/90' : 'bg-primary-container hover:bg-primary'"
          :disabled="isCreating || selectedParticipants.length === 0"
        >
          {{ isCreating ? 'Creando...' : mode === 'roleplay_game' ? 'Comenzar aventura' : 'Iniciar conversación' }}
        </button>
      </div>
    </form>

    <CharacterPickerModal
      :open="showCharacterPicker"
      :selected-ids="selectedCharacterIds"
      :max-selection="maxSelectableCount"
      :title="mode === 'roleplay_game' ? 'Seleccionar hasta 5 personajes principales' : 'Seleccionar personajes'"
      @close="showCharacterPicker = false"
      @toggle="toggleCharacter"
    />
  </div>
</template>
