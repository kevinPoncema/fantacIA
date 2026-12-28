<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ApiClientError } from '@/api/http-client';
import { backupApi } from '@/api/media-backup.api';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import { useAuthStore } from '@/stores/auth.store';
import { useToastStore } from '@/stores/toast.store';
import { useCharactersStore, useTagsStore } from '@/stores/world.store';
import type { CharacterStatus, ChatMode } from '@/types/api.types';

const PAGE_SIZE = 12;

const authStore = useAuthStore();
const charactersStore = useCharactersStore();
const tagsStore = useTagsStore();
const toastStore = useToastStore();

const scopeFilter = ref<'all' | 'public' | 'mine'>('all');
const statusFilter = ref<CharacterStatus>('active');
const modeFilter = ref<'' | ChatMode>('');
const selectedTagSlug = ref('');
const searchQuery = ref('');
const currentPage = ref(1);
const isImporting = ref(false);

const myCharactersInList = computed(() =>
  charactersStore.characters.filter((entry) => entry.creatorId === authStore.user?.id),
);

const communityCharactersInList = computed(() =>
  charactersStore.characters.filter((entry) => entry.creatorId !== authStore.user?.id),
);

async function fetchCatalog(): Promise<void> {
  try {
    await charactersStore.loadCharacters({
      scope: scopeFilter.value,
      status: scopeFilter.value === 'mine' ? statusFilter.value : 'active',
      suggestedMode: modeFilter.value || undefined,
      tag: selectedTagSlug.value || undefined,
      search: searchQuery.value.trim() || undefined,
      page: currentPage.value,
      limit: PAGE_SIZE,
    });
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo cargar el catálogo.');
  }
}

async function handleImportCharacter(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  isImporting.value = true;
  try {
    const result = await backupApi.importFile(file);
    await Promise.all([
      tagsStore.loadTags().catch(() => {}),
      fetchCatalog(),
    ]);
    const counts = result.importedCounts;
    toastStore.success(
      `Importación completada: ${counts.characters} personaje(s), ${counts.lorebookEntries} regla(s) de lorebook.`,
    );
  } catch (error) {
    toastStore.error(
      error instanceof ApiClientError
        ? error.message
        : 'No se pudo importar el archivo JSON.',
    );
  } finally {
    isImporting.value = false;
    input.value = '';
  }
}

watch([scopeFilter, statusFilter, modeFilter, selectedTagSlug], () => {
  currentPage.value = 1;
  void fetchCatalog();
});

watch(currentPage, () => {
  void fetchCatalog();
});

let searchTimer: number | undefined;
watch(searchQuery, () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    currentPage.value = 1;
    void fetchCatalog();
  }, 260);
});

onMounted(() => {
  void tagsStore.loadTags().catch(() => {});
  void fetchCatalog();
});
</script>

<template>
  <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
    <!-- Header -->
    <header class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div>
        <h1 class="font-headline text-display-lg-mobile sm:text-display-lg text-on-surface">
          Explorar catálogo
        </h1>
        <p class="mt-1 text-body-md text-on-surface-variant">
          Descubre personajes de la comunidad y administra tus propias creaciones.
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <label
          class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-sm border border-outline-variant bg-surface-container hover:bg-surface-container-high text-on-surface text-label-lg transition-colors min-h-[44px] cursor-pointer"
          :class="{ 'opacity-60 pointer-events-none': isImporting }"
        >
          <span class="material-symbols-outlined text-[20px]">upload_file</span>
          {{ isImporting ? 'Importando...' : 'Importar personaje' }}
          <input
            type="file"
            accept="application/json,.json"
            class="sr-only"
            :disabled="isImporting"
            @change="handleImportCharacter"
          />
        </label>
        <RouterLink
          to="/characters/new"
          class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium transition-colors min-h-[44px]"
        >
          <span class="material-symbols-outlined text-[20px]">person_add</span>
          Crear personaje
        </RouterLink>
      </div>
    </header>

    <!-- Controls -->
    <section class="mt-6 flex flex-col gap-3">
      <div class="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <!-- Scope tabs -->
        <div class="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          <button
            v-for="tab in [
              { value: 'all', label: 'Todos' },
              { value: 'public', label: 'Comunidad' },
              { value: 'mine', label: 'Mis personajes' },
            ]"
            :key="tab.value"
            type="button"
            class="px-3.5 py-1.5 rounded-full border text-label-md whitespace-nowrap transition-colors"
            :class="
              scopeFilter === tab.value
                ? 'border-primary bg-primary/15 text-primary'
                : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
            "
            @click="scopeFilter = tab.value as 'all' | 'public' | 'mine'"
          >
            {{ tab.label }}
          </button>

          <select
            v-if="scopeFilter === 'mine'"
            v-model="statusFilter"
            class="ml-1 rounded-full border border-outline-variant bg-surface-container px-3 py-1.5 text-label-md text-on-surface"
          >
            <option value="active">Activos</option>
            <option value="archived">Archivados</option>
          </select>
        </div>

        <!-- Search + Mode -->
        <div class="flex items-center gap-2">
          <select
            v-model="modeFilter"
            class="rounded-sm border border-outline-variant bg-surface-container px-3 py-2 text-body-sm text-on-surface"
          >
            <option value="">Todos los modos</option>
            <option value="standard_chat">Chat convencional</option>
            <option value="roleplay_game">Rol Game (GM)</option>
          </select>

          <div class="relative flex-1 sm:w-64">
            <span class="material-symbols-outlined text-[18px] text-outline absolute left-3 top-1/2 -translate-y-1/2">
              search
            </span>
            <input
              v-model="searchQuery"
              type="search"
              placeholder="Buscar personaje..."
              class="w-full rounded-sm border border-outline-variant bg-surface-container pl-9 pr-3 py-2 text-body-sm text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
            />
          </div>
        </div>
      </div>

      <!-- Tag chips -->
      <div v-if="tagsStore.tags.length > 0" class="flex flex-wrap items-center gap-1.5 pb-1">
        <button
          type="button"
          class="px-2.5 py-1 rounded-xs border text-[12px] whitespace-nowrap transition-colors"
          :class="
            selectedTagSlug === ''
              ? 'border-secondary bg-secondary/15 text-secondary'
              : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:text-on-surface'
          "
          @click="selectedTagSlug = ''"
        >
          Todas las etiquetas
        </button>
        <button
          v-for="tag in tagsStore.tags"
          :key="tag.id"
          type="button"
          class="px-2.5 py-1 rounded-xs border text-[12px] whitespace-nowrap transition-colors"
          :class="
            selectedTagSlug === tag.slug
              ? 'border-secondary bg-secondary/15 text-secondary'
              : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:text-on-surface'
          "
          @click="selectedTagSlug = selectedTagSlug === tag.slug ? '' : tag.slug"
        >
          #{{ tag.name }}
        </button>
      </div>
    </section>

    <!-- Loading -->
    <div v-if="charactersStore.isLoading" class="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      <div
        v-for="skeleton in 8"
        :key="skeleton"
        class="h-64 rounded-lg border border-outline-variant bg-surface-container animate-pulse"
      />
    </div>

    <!-- Empty -->
    <div
      v-else-if="charactersStore.characters.length === 0"
      class="mt-10 rounded-lg border border-dashed border-outline-variant bg-surface-container/50 p-10 text-center"
    >
      <span class="material-symbols-outlined text-[42px] text-on-surface-variant/60">search_off</span>
      <h2 class="mt-3 font-headline text-headline-md text-on-surface">No se encontraron personajes</h2>
      <p class="mt-1 text-body-md text-on-surface-variant">
        Ajusta los filtros o crea tu primer personaje con Lorebook personalizado.
      </p>
    </div>

    <!-- Grouped View when scope === 'all' (Mine first, then Community) -->
    <div v-else-if="scopeFilter === 'all'" class="mt-6 flex flex-col gap-8">
      <section v-if="myCharactersInList.length > 0" class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <h2 class="font-headline text-headline-md text-on-surface flex items-center gap-2">
            <span class="material-symbols-outlined text-secondary text-[22px]">star</span>
            Tus personajes
          </h2>
          <span class="font-mono text-mono-sm text-on-surface-variant">{{ myCharactersInList.length }}</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          <RouterLink
            v-for="character in myCharactersInList"
            :key="character.id"
            :to="`/characters/${character.id}`"
            class="t-card group rounded-lg border border-secondary/35 bg-surface-container hover:border-secondary hover:bg-surface-container-high overflow-hidden flex flex-col"
          >
            <div class="p-4 flex items-start gap-3">
              <CharacterAvatar
                :src="character.avatarUrl"
                :name="character.name"
                size="lg"
                :accent="character.suggestedMode === 'roleplay_game' ? 'secondary' : 'primary'"
              />
              <div class="flex-1 min-w-0">
                <h3 class="font-headline text-title-lg text-on-surface truncate group-hover:text-secondary transition-colors">
                  {{ character.name }}
                </h3>
                <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span
                    class="px-2 py-0.5 rounded-full text-[10px] font-medium border"
                    :class="
                      character.suggestedMode === 'roleplay_game'
                        ? 'border-secondary/35 bg-secondary/10 text-secondary'
                        : 'border-primary/35 bg-primary/10 text-primary'
                    "
                  >
                    {{ character.suggestedMode === 'roleplay_game' ? 'Rol Game' : 'Chat' }}
                  </span>
                  <span
                    v-if="character.visibility === 'private'"
                    class="px-1.5 py-0.5 rounded-full text-[10px] border border-outline-variant text-on-surface-variant"
                  >
                    Privado
                  </span>
                </div>
              </div>
            </div>

            <p class="px-4 text-body-sm text-on-surface-variant line-clamp-3 leading-relaxed">
              {{ character.introduction }}
            </p>

            <div class="px-4 py-3 mt-auto border-t border-outline-variant/60 flex flex-wrap gap-1.5">
              <span
                v-for="tag in character.tags.slice(0, 3)"
                :key="tag.id"
                class="px-2 py-0.5 rounded-xs bg-surface-container-lowest border border-outline-variant text-[11px] text-on-surface-variant"
              >
                #{{ tag.name }}
              </span>
              <span v-if="character.tags.length === 0" class="text-[11px] text-outline italic">
                Sin etiquetas
              </span>
            </div>
          </RouterLink>
        </div>
      </section>

      <section v-if="communityCharactersInList.length > 0" class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <h2 class="font-headline text-headline-md text-on-surface flex items-center gap-2">
            <span class="material-symbols-outlined text-primary text-[22px]">public</span>
            De la comunidad
          </h2>
          <span class="font-mono text-mono-sm text-on-surface-variant">
            {{ communityCharactersInList.length }}
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          <RouterLink
            v-for="character in communityCharactersInList"
            :key="character.id"
            :to="`/characters/${character.id}`"
            class="t-card group rounded-lg border border-outline-variant bg-surface-container hover:border-outline-focus hover:bg-surface-container-high overflow-hidden flex flex-col"
          >
            <div class="p-4 flex items-start gap-3">
              <CharacterAvatar
                :src="character.avatarUrl"
                :name="character.name"
                size="lg"
                :accent="character.suggestedMode === 'roleplay_game' ? 'secondary' : 'primary'"
              />
              <div class="flex-1 min-w-0">
                <h3 class="font-headline text-title-lg text-on-surface truncate group-hover:text-primary transition-colors">
                  {{ character.name }}
                </h3>
                <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span
                    class="px-2 py-0.5 rounded-full text-[10px] font-medium border"
                    :class="
                      character.suggestedMode === 'roleplay_game'
                        ? 'border-secondary/35 bg-secondary/10 text-secondary'
                        : 'border-primary/35 bg-primary/10 text-primary'
                    "
                  >
                    {{ character.suggestedMode === 'roleplay_game' ? 'Rol Game' : 'Chat' }}
                  </span>
                </div>
              </div>
            </div>

            <p class="px-4 text-body-sm text-on-surface-variant line-clamp-3 leading-relaxed">
              {{ character.introduction }}
            </p>

            <div class="px-4 py-3 mt-auto border-t border-outline-variant/60 flex flex-wrap gap-1.5">
              <span
                v-for="tag in character.tags.slice(0, 3)"
                :key="tag.id"
                class="px-2 py-0.5 rounded-xs bg-surface-container-lowest border border-outline-variant text-[11px] text-on-surface-variant"
              >
                #{{ tag.name }}
              </span>
              <span v-if="character.tags.length === 0" class="text-[11px] text-outline italic">
                Sin etiquetas
              </span>
            </div>
          </RouterLink>
        </div>
      </section>
    </div>

    <!-- Flat Grid for 'public' or 'mine' -->
    <div v-else class="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      <RouterLink
        v-for="character in charactersStore.characters"
        :key="character.id"
        :to="`/characters/${character.id}`"
        class="group rounded-lg border border-outline-variant bg-surface-container hover:border-outline-focus hover:bg-surface-container-high transition-all overflow-hidden flex flex-col"
      >
        <div class="p-4 flex items-start gap-3">
          <CharacterAvatar
            :src="character.avatarUrl"
            :name="character.name"
            size="lg"
            :accent="character.suggestedMode === 'roleplay_game' ? 'secondary' : 'primary'"
          />
          <div class="flex-1 min-w-0">
            <h3 class="font-headline text-title-lg text-on-surface truncate group-hover:text-primary transition-colors">
              {{ character.name }}
            </h3>
            <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span
                class="px-2 py-0.5 rounded-full text-[10px] font-medium border"
                :class="
                  character.suggestedMode === 'roleplay_game'
                    ? 'border-secondary/35 bg-secondary/10 text-secondary'
                    : 'border-primary/35 bg-primary/10 text-primary'
                "
              >
                {{ character.suggestedMode === 'roleplay_game' ? 'Rol Game' : 'Chat' }}
              </span>
              <span
                v-if="character.visibility === 'private'"
                class="px-1.5 py-0.5 rounded-full text-[10px] border border-outline-variant text-on-surface-variant"
              >
                Privado
              </span>
              <span
                v-if="character.status === 'archived'"
                class="px-1.5 py-0.5 rounded-full text-[10px] border border-warning/40 bg-warning/10 text-warning"
              >
                Archivado
              </span>
            </div>
          </div>
        </div>

        <p class="px-4 text-body-sm text-on-surface-variant line-clamp-3 leading-relaxed">
          {{ character.introduction }}
        </p>

        <div class="px-4 py-3 mt-auto border-t border-outline-variant/60 flex flex-wrap gap-1.5">
          <span
            v-for="tag in character.tags.slice(0, 3)"
            :key="tag.id"
            class="px-2 py-0.5 rounded-xs bg-surface-container-lowest border border-outline-variant text-[11px] text-on-surface-variant"
          >
            #{{ tag.name }}
          </span>
          <span v-if="character.tags.length === 0" class="text-[11px] text-outline italic">
            Sin etiquetas
          </span>
        </div>
      </RouterLink>
    </div>

    <!-- Pagination -->
    <nav
      v-if="!charactersStore.isLoading && charactersStore.paginationMeta.totalPages > 1"
      class="mt-8 flex items-center justify-center gap-3"
      aria-label="Paginación del catálogo"
    >
      <button
        type="button"
        class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container hover:bg-surface-container-high text-label-md text-on-surface disabled:opacity-40"
        :disabled="currentPage <= 1"
        @click="currentPage--"
      >
        Anterior
      </button>
      <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">
        Página {{ charactersStore.paginationMeta.page }} de {{ charactersStore.paginationMeta.totalPages }} · {{ charactersStore.paginationMeta.total }} en total
      </span>
      <button
        type="button"
        class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container hover:bg-surface-container-high text-label-md text-on-surface disabled:opacity-40"
        :disabled="currentPage >= charactersStore.paginationMeta.totalPages"
        @click="currentPage++"
      >
        Siguiente
      </button>
    </nav>
  </div>
</template>
