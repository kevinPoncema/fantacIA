<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { chatsApi } from '@/api/chats.api';
import { ApiClientError } from '@/api/http-client';
import { useToastStore } from '@/stores/toast.store';
import { useCharactersStore } from '@/stores/world.store';
import type { ChatCharacterRole, ChatCharacterSummary } from '@/types/api.types';
import CharacterAvatar from './CharacterAvatar.vue';

const props = defineProps<{
  chatId: string;
  characters: ChatCharacterSummary[];
}>();

const emit = defineEmits<{
  updated: [];
}>();

const toastStore = useToastStore();
const charactersStore = useCharactersStore();

const isAddingOpen = ref(false);
const selectedCharacterId = ref('');
const selectedRole = ref<ChatCharacterRole>('companion');

const editingLinkId = ref<string | null>(null);
const editRole = ref<ChatCharacterRole>('primary');
const editLocalNotes = ref('');
const isSavingEdit = ref(false);

const ROLE_LABELS: Record<ChatCharacterRole, string> = {
  game_master: 'Maestro de Juego',
  primary: 'Principal',
  companion: 'Acompañante',
};

const activeCharactersCount = computed(
  () => props.characters.filter((entry) => entry.isActiveInScene).length,
);

function getLinkId(entry: ChatCharacterSummary): string {
  return entry.id ?? entry.chatCharacterId ?? '';
}

function isLastActiveCharacter(entry: ChatCharacterSummary): boolean {
  return entry.isActiveInScene && activeCharactersCount.value <= 1;
}

function startEditing(entry: ChatCharacterSummary): void {
  const linkId = getLinkId(entry);
  if (!linkId) return;
  editingLinkId.value = linkId;
  editRole.value = entry.roleInChat;
  editLocalNotes.value = entry.localNotes ?? '';
}

function cancelEditing(): void {
  editingLinkId.value = null;
}

async function saveSceneEdit(entry: ChatCharacterSummary): Promise<void> {
  const linkId = getLinkId(entry);
  if (!linkId) return;
  isSavingEdit.value = true;
  try {
    await chatsApi.updateCharacter(props.chatId, linkId, {
      roleInChat: editRole.value,
      localNotes: editLocalNotes.value.trim() || null,
    });
    toastStore.success('Ajustes del personaje en escena guardados.');
    editingLinkId.value = null;
    emit('updated');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo actualizar el personaje.');
  } finally {
    isSavingEdit.value = false;
  }
}

async function toggleActive(entry: ChatCharacterSummary): Promise<void> {
  const linkId = getLinkId(entry);
  if (!linkId) return;
  if (isLastActiveCharacter(entry)) {
    toastStore.warning('Debe haber al menos un personaje activo en la escena.');
    return;
  }
  try {
    await chatsApi.updateCharacter(props.chatId, linkId, {
      isActiveInScene: !entry.isActiveInScene,
    });
    emit('updated');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo actualizar la escena.');
  }
}

async function handleAddCharacter(): Promise<void> {
  if (!selectedCharacterId.value) return;
  try {
    await chatsApi.addCharacter(props.chatId, {
      characterId: selectedCharacterId.value,
      roleInChat: selectedRole.value,
      isActiveInScene: true,
    });
    toastStore.success('Personaje añadido a la escena.');
    isAddingOpen.value = false;
    selectedCharacterId.value = '';
    emit('updated');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo añadir el personaje.');
  }
}

async function handleRemoveCharacter(entry: ChatCharacterSummary): Promise<void> {
  const linkId = getLinkId(entry);
  if (!linkId) return;
  if (isLastActiveCharacter(entry)) {
    toastStore.warning('Debe haber al menos un personaje activo en la escena.');
    return;
  }
  try {
    await chatsApi.removeCharacter(props.chatId, linkId);
    toastStore.info('Personaje desvinculado de la conversación.');
    emit('updated');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo desvincular.');
  }
}

onMounted(() => {
  void charactersStore.loadCharacters({ scope: 'all', status: 'active', limit: 50 });
});
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex items-center justify-between gap-2">
      <p class="text-label-md text-on-surface-variant leading-snug">
        Siempre debe permanecer al menos un personaje activo.
      </p>
      <button
        type="button"
        class="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border border-outline-variant bg-surface-container-high hover:border-primary/50 text-label-sm text-on-surface transition-colors shrink-0"
        @click="isAddingOpen = !isAddingOpen"
      >
        <span class="material-symbols-outlined text-[15px]">person_add</span>
        Añadir
      </button>
    </div>

    <!-- Add Form -->
    <div
      v-if="isAddingOpen"
      class="rounded-md border border-outline-variant bg-surface-container-high p-3 flex flex-col gap-2.5"
    >
      <select
        v-model="selectedCharacterId"
        class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-2 text-body-sm text-on-surface"
      >
        <option value="">Selecciona un personaje...</option>
        <option
          v-for="candidate in charactersStore.characters"
          :key="candidate.id"
          :value="candidate.id"
        >
          {{ candidate.name }}
        </option>
      </select>
      <select
        v-model="selectedRole"
        class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-2 text-body-sm text-on-surface"
      >
        <option value="companion">Acompañante</option>
        <option value="primary">Principal</option>
        <option value="game_master">Maestro de Juego</option>
      </select>
      <button
        type="button"
        class="w-full py-1.5 rounded-sm bg-primary-container hover:bg-primary text-white text-label-md font-medium disabled:opacity-50"
        :disabled="!selectedCharacterId"
        @click="handleAddCharacter"
      >
        Vincular a escena
      </button>
    </div>

    <!-- Participant List -->
    <div
      v-for="entry in characters"
      :key="getLinkId(entry) || entry.characterId"
      class="rounded-md border border-outline-variant bg-surface-container p-3 flex flex-col gap-2.5"
      :class="!entry.isActiveInScene ? 'opacity-60' : ''"
    >
      <div class="flex items-center gap-2.5">
        <CharacterAvatar :src="entry.avatarUrl" :name="entry.name" size="sm" shape="circle" />
        <div class="flex-1 min-w-0">
          <p class="text-title-sm text-on-surface truncate">{{ entry.name }}</p>
          <p class="text-[11px] text-on-surface-variant">
            {{ ROLE_LABELS[entry.roleInChat] }}
            · {{ entry.isActiveInScene ? 'En escena' : 'En pausa' }}
          </p>
        </div>
        <div class="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            class="p-1.5 rounded-sm border border-transparent hover:border-outline-variant hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors"
            title="Editar rol y notas en escena"
            @click="startEditing(entry)"
          >
            <span class="material-symbols-outlined text-[17px]">tune</span>
          </button>
          <RouterLink
            :to="`/characters/${entry.characterId}/edit`"
            class="p-1.5 rounded-sm border border-transparent hover:border-outline-variant hover:bg-surface-container-high text-on-surface-variant hover:text-primary transition-colors"
            title="Editar ficha completa del personaje"
          >
            <span class="material-symbols-outlined text-[17px]">edit</span>
          </RouterLink>
          <button
            type="button"
            class="p-1.5 rounded-sm border border-outline-variant hover:bg-surface-container-high transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            :class="entry.isActiveInScene ? 'text-tertiary' : 'text-on-surface-variant'"
            :disabled="isLastActiveCharacter(entry)"
            :title="
              isLastActiveCharacter(entry)
                ? 'Debe haber al menos un personaje activo en la escena.'
                : entry.isActiveInScene
                  ? 'Pausar en escena'
                  : 'Activar en escena'
            "
            @click="toggleActive(entry)"
          >
            <span class="material-symbols-outlined text-[17px]">
              {{ entry.isActiveInScene ? 'visibility' : 'visibility_off' }}
            </span>
          </button>
          <button
            v-if="characters.length > 1"
            type="button"
            class="p-1.5 rounded-sm text-on-surface-variant hover:text-error hover:bg-error/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            :disabled="isLastActiveCharacter(entry)"
            :title="
              isLastActiveCharacter(entry)
                ? 'Debe haber al menos un personaje activo en la escena.'
                : 'Desvincular personaje'
            "
            @click="handleRemoveCharacter(entry)"
          >
            <span class="material-symbols-outlined text-[17px]">close</span>
          </button>
        </div>
      </div>

      <!-- Local Notes preview -->
      <p
        v-if="editingLinkId !== getLinkId(entry) && entry.localNotes"
        class="text-[11px] text-on-surface-variant bg-surface-container-lowest border border-outline-variant/60 rounded-sm px-2.5 py-1.5"
      >
        {{ entry.localNotes }}
      </p>

      <!-- Inline Scene Editor -->
      <div
        v-if="editingLinkId === getLinkId(entry)"
        class="pt-2 border-t border-outline-variant/60 flex flex-col gap-2"
      >
        <div>
          <label class="block text-[11px] text-on-surface-variant mb-1">Rol en la escena</label>
          <select
            v-model="editRole"
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-body-sm text-on-surface"
          >
            <option value="game_master">Maestro de Juego</option>
            <option value="primary">Principal</option>
            <option value="companion">Acompañante</option>
          </select>
        </div>
        <div>
          <label class="block text-[11px] text-on-surface-variant mb-1">Notas locales de escena</label>
          <textarea
            v-model="editLocalNotes"
            rows="2"
            placeholder="Adaptaciones propias de esta partida..."
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-body-sm text-on-surface resize-y"
          />
        </div>
        <div class="flex justify-end gap-1.5">
          <button
            type="button"
            class="px-2.5 py-1 rounded-sm text-label-sm text-on-surface-variant hover:text-on-surface"
            @click="cancelEditing"
          >
            Cancelar
          </button>
          <button
            type="button"
            class="px-3 py-1 rounded-sm bg-primary-container hover:bg-primary text-white text-label-sm font-medium disabled:opacity-50"
            :disabled="isSavingEdit"
            @click="saveSceneEdit(entry)"
          >
            {{ isSavingEdit ? '...' : 'Guardar' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
