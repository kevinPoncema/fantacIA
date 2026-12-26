<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiClientError } from '@/api/http-client';
import { backupApi } from '@/api/media-backup.api';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import ConfirmModal from '@/components/ConfirmModal.vue';
import { useAuthStore } from '@/stores/auth.store';
import { useToastStore } from '@/stores/toast.store';
import { useCharactersStore } from '@/stores/world.store';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const charactersStore = useCharactersStore();
const toastStore = useToastStore();

const characterId = computed(() => String(route.params.characterId));
const character = computed(() => charactersStore.activeCharacter);
const isCreator = computed(() => character.value?.creatorId === authStore.user?.id);
const showArchiveModal = ref(false);
const isUpdatingStatus = ref(false);

async function loadData(): Promise<void> {
  try {
    await Promise.all([
      charactersStore.loadCharacterDetail(characterId.value),
      charactersStore.loadLorebook(characterId.value).catch(() => {}),
    ]);
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo cargar el personaje.');
    await router.push('/explore');
  }
}

async function handleExport(): Promise<void> {
  if (!character.value) return;
  try {
    const slug = character.value.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    await backupApi.exportCharacter(character.value.id, slug || 'personaje');
    toastStore.success('Personaje exportado en JSON.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo exportar.');
  }
}

async function confirmArchive(): Promise<void> {
  if (!character.value) return;
  isUpdatingStatus.value = true;
  try {
    await charactersStore.archiveCharacter(character.value.id);
    toastStore.success('Personaje archivado. Seguirá disponible en chats existentes.');
    showArchiveModal.value = false;
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo archivar.');
  } finally {
    isUpdatingStatus.value = false;
  }
}

async function handleRestore(): Promise<void> {
  if (!character.value) return;
  isUpdatingStatus.value = true;
  try {
    await charactersStore.restoreCharacter(character.value.id);
    toastStore.success('Personaje restaurado al catálogo activo.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo restaurar.');
  } finally {
    isUpdatingStatus.value = false;
  }
}

onMounted(loadData);
</script>

<template>
  <div v-if="character" class="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
    <button
      type="button"
      class="inline-flex items-center gap-1.5 text-body-sm text-on-surface-variant hover:text-on-surface mb-5"
      @click="router.push('/explore')"
    >
      <span class="material-symbols-outlined text-[18px]">arrow_back</span>
      Volver al catálogo
    </button>

    <!-- Hero Card -->
    <section class="rounded-lg border border-outline-variant bg-surface-container p-6 sm:p-8 flex flex-col sm:flex-row gap-6">
      <CharacterAvatar
        :src="character.avatarUrl"
        :name="character.name"
        size="xl"
        :accent="character.suggestedMode === 'roleplay_game' ? 'secondary' : 'primary'"
      />

      <div class="flex-1 min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span
            class="px-2.5 py-0.5 rounded-full text-label-sm border font-medium"
            :class="
              character.suggestedMode === 'roleplay_game'
                ? 'border-secondary/40 bg-secondary/15 text-secondary'
                : 'border-primary/40 bg-primary/15 text-primary'
            "
          >
            {{ character.suggestedMode === 'roleplay_game' ? 'Rol Game (GM)' : 'Chat convencional' }}
          </span>
          <span class="px-2.5 py-0.5 rounded-full text-label-sm border border-outline-variant text-on-surface-variant">
            {{ character.visibility === 'public' ? 'Público' : 'Privado' }}
          </span>
          <span
            v-if="character.status === 'archived'"
            class="px-2.5 py-0.5 rounded-full text-label-sm border border-warning/40 bg-warning/10 text-warning"
          >
            Archivado
          </span>
        </div>

        <h1 class="mt-2 font-headline text-display-lg-mobile sm:text-display-lg text-on-surface">
          {{ character.name }}
        </h1>
        <p class="mt-2 text-body-lg text-on-surface-variant leading-relaxed">
          {{ character.introduction }}
        </p>

        <div v-if="character.tags.length > 0" class="mt-4 flex flex-wrap gap-1.5">
          <span
            v-for="tag in character.tags"
            :key="tag.id"
            class="px-2.5 py-1 rounded-xs border border-outline-variant bg-surface-container-lowest text-body-sm text-on-surface-variant"
          >
            #{{ tag.name }}
          </span>
        </div>

        <div class="mt-6 flex flex-wrap items-center gap-2.5">
          <RouterLink
            v-if="character.status === 'active'"
            :to="`/chats/new?characterId=${character.id}&mode=${character.suggestedMode}`"
            class="inline-flex items-center gap-2 px-5 py-2.5 rounded-sm text-white text-label-lg font-medium transition-colors min-h-[44px]"
            :class="
              character.suggestedMode === 'roleplay_game'
                ? 'bg-secondary text-on-secondary hover:bg-secondary/90'
                : 'bg-primary-container hover:bg-primary'
            "
          >
            <span class="material-symbols-outlined text-[20px]">
              {{ character.suggestedMode === 'roleplay_game' ? 'casino' : 'chat' }}
            </span>
            {{ character.suggestedMode === 'roleplay_game' ? 'Iniciar partida' : 'Iniciar chat' }}
          </RouterLink>

          <RouterLink
            v-if="isCreator"
            :to="`/characters/${character.id}/edit`"
            class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-lg text-on-surface min-h-[44px]"
          >
            <span class="material-symbols-outlined text-[18px]">edit</span>
            Editar
          </RouterLink>

          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-lg text-on-surface min-h-[44px]"
            @click="handleExport"
          >
            <span class="material-symbols-outlined text-[18px]">download</span>
            Exportar JSON
          </button>

          <button
            v-if="isCreator && character.status === 'active'"
            type="button"
            class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-sm border border-warning/40 text-warning hover:bg-warning/10 text-label-lg min-h-[44px]"
            @click="showArchiveModal = true"
          >
            <span class="material-symbols-outlined text-[18px]">archive</span>
            Archivar
          </button>

          <button
            v-if="isCreator && character.status === 'archived'"
            type="button"
            class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-sm border border-tertiary/40 text-tertiary hover:bg-tertiary/10 text-label-lg min-h-[44px]"
            :disabled="isUpdatingStatus"
            @click="handleRestore"
          >
            <span class="material-symbols-outlined text-[18px]">unarchive</span>
            Restaurar
          </button>
        </div>
      </div>
    </section>

    <!-- Details Grid -->
    <div class="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
      <section class="rounded-lg border border-outline-variant bg-surface-container p-5">
        <h2 class="font-headline text-headline-md text-on-surface">Personalidad / Dirección IA</h2>
        <p class="mt-3 text-body-md text-on-surface-variant whitespace-pre-wrap leading-relaxed">
          {{ character.personality }}
        </p>
      </section>

      <section class="rounded-lg border border-outline-variant bg-surface-container p-5">
        <h2 class="font-headline text-headline-md text-on-surface">Mensaje de bienvenida</h2>
        <p class="mt-3 text-body-md text-on-surface whitespace-pre-wrap leading-relaxed italic border-l-2 border-primary/50 pl-4">
          {{ character.welcomeMessage }}
        </p>
      </section>
    </div>

    <!-- Lorebook Entries -->
    <section class="mt-6 rounded-lg border border-outline-variant bg-surface-container p-5">
      <div class="flex items-center justify-between">
        <h2 class="font-headline text-headline-md text-on-surface">
          Reglas de mundo (Lorebook)
        </h2>
        <span class="font-mono text-mono-sm text-on-surface-variant">
          {{ charactersStore.activeLorebookEntries.length }} entradas
        </span>
      </div>

      <div
        v-if="charactersStore.activeLorebookEntries.length === 0"
        class="mt-4 text-body-sm text-on-surface-variant italic"
      >
        Este personaje no tiene reglas de mundo configuradas.
      </div>

      <div v-else class="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
        <article
          v-for="entry in charactersStore.activeLorebookEntries"
          :key="entry.id"
          class="rounded-md border border-outline-variant bg-surface-container-lowest p-4"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-title-md text-on-surface">{{ entry.title }}</h3>
            <span class="font-mono text-[11px] text-secondary">P:{{ entry.priority }}</span>
          </div>
          <p class="mt-1.5 text-body-sm text-on-surface-variant leading-relaxed">
            {{ entry.content }}
          </p>
          <div v-if="entry.keywords.length > 0" class="mt-2.5 flex flex-wrap gap-1">
            <span
              v-for="keyword in entry.keywords"
              :key="keyword"
              class="px-2 py-0.5 rounded-xs bg-surface-container-high text-[11px] text-on-surface-variant font-mono"
            >
              {{ keyword }}
            </span>
          </div>
        </article>
      </div>
    </section>

    <ConfirmModal
      :open="showArchiveModal"
      title="Archivar personaje"
      message="El personaje dejará de aparecer para nuevos chats, pero se mantendrá intacto en todas las conversaciones existentes."
      confirm-label="Archivar"
      tone="warning"
      :is-busy="isUpdatingStatus"
      @cancel="showArchiveModal = false"
      @confirm="confirmArchive"
    />
  </div>
</template>
