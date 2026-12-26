<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { characterChatApi, roleplayApi } from '@/api/chats.api';
import { ApiClientError } from '@/api/http-client';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import { getDiceBiasLabel } from '@/composables/useFormatters';
import { useCatalogStore, useSettingsStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import { useCharactersStore, usePersonasStore } from '@/stores/world.store';
import type { AiProvider, ChatMode, DiceBiasMode, GameAttribute } from '@/types/api.types';

const route = useRoute();
const router = useRouter();
const charactersStore = useCharactersStore();
const personasStore = usePersonasStore();
const catalogStore = useCatalogStore();
const settingsStore = useSettingsStore();
const toastStore = useToastStore();

const mode = ref<ChatMode>(
  route.query.mode === 'roleplay_game' ? 'roleplay_game' : 'standard_chat',
);
const title = ref('');
const selectedCharacterIds = ref<string[]>(
  typeof route.query.characterId === 'string' ? [route.query.characterId] : [],
);
const selectedPersonaId = ref('');
const activeProvider = ref<AiProvider>('openrouter');
const activeModelKey = ref('');
const maxOutputTokens = ref(600);
const diceBiasMode = ref<DiceBiasMode>('favorable');
const includeWelcomeMessage = ref(true);

// Initial RPG state
const initialLocation = ref('');
const initialObjective = ref('');
const initialAttributes = ref<GameAttribute[]>([
  { key: 'health', name: 'Vida', description: 'Vitalidad física', currentValue: 20, maxValue: 20 },
  { key: 'wits', name: 'Ingenio', description: 'Astucia y percepción', currentValue: 2, maxValue: null },
]);
const isCreating = ref(false);

const availableModels = computed(() => catalogStore.getActiveModels(activeProvider.value));

watch(activeProvider, () => {
  const models = availableModels.value;
  if (models.length > 0) {
    activeModelKey.value = models[0]!.modelKey;
  }
});

function toggleCharacter(characterId: string): void {
  const index = selectedCharacterIds.value.indexOf(characterId);
  if (index === -1) {
    selectedCharacterIds.value.push(characterId);
  } else {
    selectedCharacterIds.value.splice(index, 1);
  }
}

async function handleCreate(): Promise<void> {
  if (selectedCharacterIds.value.length === 0) {
    toastStore.warning('Selecciona al menos un personaje para iniciar.');
    return;
  }
  if (!activeModelKey.value) {
    toastStore.warning('Selecciona un modelo de IA.');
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
        participants: selectedCharacterIds.value.map((characterId, index) => ({
          characterId,
          roleInChat: index === 0 ? 'game_master' : 'companion',
          isActiveInScene: true,
          localNotes: null,
        })),
        activeProvider: activeProvider.value,
        activeModelKey: activeModelKey.value,
        maxOutputTokens: maxOutputTokens.value,
        diceBiasMode: diceBiasMode.value,
        includeWelcomeMessage: includeWelcomeMessage.value,
        initialGameState: {
          location: initialLocation.value.trim() || null,
          currentObjective: initialObjective.value.trim() || null,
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
    charactersStore.loadCharacters({ scope: 'all', status: 'active', limit: 60 }),
    personasStore.loadPersonas().catch(() => {}),
    catalogStore.loadCatalog(),
    settingsStore.loadSettings().catch(() => {}),
  ]);

  const preferred = settingsStore.findCredential('openrouter')?.preferredModelKey;
  const openrouterModels = catalogStore.getActiveModels('openrouter');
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
            Maestro de Juego con ficha viva, inventario, NPCs y tiradas de dado reales.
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
            <label class="block text-label-md text-on-surface-variant mb-1">Tu identidad (Persona opcional)</label>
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

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Proveedor IA</label>
            <select
              v-model="activeProvider"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2.5 text-body-sm text-on-surface"
            >
              <option v-for="provider in catalogStore.providers" :key="provider.provider" :value="provider.provider">
                {{ provider.displayName }}
              </option>
            </select>
          </div>

          <div class="sm:col-span-2">
            <label class="block text-label-md text-on-surface-variant mb-1">Modelo inicial</label>
            <select
              v-model="activeModelKey"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2.5 text-body-sm text-on-surface"
            >
              <option v-for="model in availableModels" :key="model.modelKey" :value="model.modelKey">
                {{ model.displayName }} ({{ Math.round(model.contextWindowTokens / 1000) }}K)
              </option>
            </select>
          </div>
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

      <!-- Character Selection -->
      <section class="rounded-lg border border-outline-variant bg-surface-container p-5">
        <div class="flex items-center justify-between mb-3">
          <h2 class="font-headline text-headline-md text-on-surface">
            Selecciona personajes ({{ selectedCharacterIds.length }})
          </h2>
          <RouterLink to="/characters/new" class="text-label-md text-primary hover:underline">
            + Crear nuevo
          </RouterLink>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
          <button
            v-for="character in charactersStore.characters"
            :key="character.id"
            type="button"
            class="rounded-md border p-3 flex items-center gap-3 text-left transition-colors"
            :class="
              selectedCharacterIds.includes(character.id)
                ? mode === 'roleplay_game'
                  ? 'border-secondary bg-secondary/10'
                  : 'border-primary bg-primary/10'
                : 'border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high'
            "
            @click="toggleCharacter(character.id)"
          >
            <CharacterAvatar :src="character.avatarUrl" :name="character.name" size="sm" />
            <div class="flex-1 min-w-0">
              <p class="text-title-sm text-on-surface truncate">{{ character.name }}</p>
              <p class="text-[11px] text-on-surface-variant truncate">
                {{ character.suggestedMode === 'roleplay_game' ? 'Rol Game' : 'Chat' }}
              </p>
            </div>
            <span
              v-if="selectedCharacterIds.includes(character.id)"
              class="material-symbols-outlined text-[18px]"
              :class="mode === 'roleplay_game' ? 'text-secondary' : 'text-primary'"
            >
              check_circle
            </span>
          </button>
        </div>
      </section>

      <!-- RPG Initial State -->
      <section
        v-if="mode === 'roleplay_game'"
        class="rounded-lg border border-secondary/35 bg-surface-container p-5 flex flex-col gap-4"
      >
        <h2 class="font-headline text-headline-md text-secondary">Configuración inicial de Rol Game</h2>

        <div>
          <label class="block text-label-md text-on-surface-variant mb-1.5">Sesgo del dado</label>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="bias in (['fair', 'favorable', 'epic'] as DiceBiasMode[])"
              :key="bias"
              type="button"
              class="py-2 rounded-sm border text-label-md transition-colors"
              :class="
                diceBiasMode === bias
                  ? 'border-secondary bg-secondary/20 text-secondary font-medium'
                  : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant'
              "
              @click="diceBiasMode = bias"
            >
              {{ getDiceBiasLabel(bias) }}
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
          :disabled="isCreating || selectedCharacterIds.length === 0"
        >
          {{ isCreating ? 'Creando...' : mode === 'roleplay_game' ? 'Comenzar aventura' : 'Iniciar conversación' }}
        </button>
      </div>
    </form>
  </div>
</template>
