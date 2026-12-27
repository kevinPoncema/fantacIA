<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { charactersApi } from '@/api/world.api';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import { useTagsStore } from '@/stores/world.store';
import type { CharacterRecord } from '@/types/api.types';

const props = withDefaults(
  defineProps<{
    open: boolean;
    selectedIds: string[];
    maxSelection?: number;
    title?: string;
  }>(),
  {
    maxSelection: 5,
    title: 'Seleccionar personajes',
  },
);

const emit = defineEmits<{
  close: [];
  toggle: [character: CharacterRecord];
}>();

const tagsStore = useTagsStore();

const searchQuery = ref('');
const scopeFilter = ref<'all' | 'public' | 'mine'>('all');
const selectedTagSlug = ref('');
const results = ref<CharacterRecord[]>([]);
const isSearching = ref(false);

const canSelectMore = computed(() => props.selectedIds.length < props.maxSelection);

let searchTimer: number | undefined;

async function executeSearch(): Promise<void> {
  isSearching.value = true;
  try {
    const response = await charactersApi.list({
      scope: scopeFilter.value,
      status: 'active',
      tag: selectedTagSlug.value || undefined,
      search: searchQuery.value.trim() || undefined,
      limit: 30,
    });
    results.value = response.items;
  } catch {
    results.value = [];
  } finally {
    isSearching.value = false;
  }
}

function scheduleSearch(): void {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    void executeSearch();
  }, 200);
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    void tagsStore.loadTags().catch(() => {});
    void executeSearch();
  },
);

watch([scopeFilter, selectedTagSlug], () => {
  if (props.open) {
    void executeSearch();
  }
});

watch(searchQuery, () => {
  if (props.open) {
    scheduleSearch();
  }
});

function isSelected(characterId: string): boolean {
  return props.selectedIds.includes(characterId);
}

function handleToggle(character: CharacterRecord): void {
  if (!isSelected(character.id) && !canSelectMore.value) {
    return;
  }
  emit('toggle', character);
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        @click.self="emit('close')"
      >
        <div class="modal-surface w-full max-w-2xl rounded-lg border border-outline-variant bg-surface-container shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <!-- Header -->
        <header class="px-5 py-4 border-b border-outline-variant flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 class="font-headline text-headline-md text-on-surface">{{ title }}</h3>
            <p class="text-body-sm text-on-surface-variant">
              Seleccionados:
              <strong class="font-mono text-secondary">{{ selectedIds.length }} / {{ maxSelection }}</strong>
            </p>
          </div>
          <button
            type="button"
            class="p-1.5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
            aria-label="Cerrar selector"
            @click="emit('close')"
          >
            <span class="material-symbols-outlined text-[20px]">close</span>
          </button>
        </header>

        <!-- Dynamic Search & Filters -->
        <div class="p-4 border-b border-outline-variant/60 bg-surface-container-lowest flex flex-col gap-3 shrink-0">
          <div class="relative">
            <span class="material-symbols-outlined text-[18px] text-outline absolute left-3 top-1/2 -translate-y-1/2">
              search
            </span>
            <input
              v-model="searchQuery"
              type="search"
              autofocus
              placeholder="Buscar personaje por nombre o introducción..."
              class="w-full rounded-sm border border-outline-variant bg-surface-container pl-9 pr-3 py-2.5 text-body-sm text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
            />
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <button
              v-for="tab in [
                { value: 'all', label: 'Todos' },
                { value: 'public', label: 'Comunidad' },
                { value: 'mine', label: 'Mis personajes' },
              ]"
              :key="tab.value"
              type="button"
              class="px-3 py-1 rounded-full border text-label-sm transition-colors"
              :class="
                scopeFilter === tab.value
                  ? 'border-primary bg-primary/15 text-primary'
                  : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
              "
              @click="scopeFilter = tab.value as 'all' | 'public' | 'mine'"
            >
              {{ tab.label }}
            </button>

            <template v-if="tagsStore.tags.length > 0">
              <span class="mx-1 h-4 w-px bg-outline-variant" />
              <button
                type="button"
                class="px-2.5 py-1 rounded-xs border text-[11px] transition-colors"
                :class="
                  selectedTagSlug === ''
                    ? 'border-secondary bg-secondary/15 text-secondary'
                    : 'border-outline-variant bg-surface-container text-on-surface-variant'
                "
                @click="selectedTagSlug = ''"
              >
                Todas
              </button>
              <button
                v-for="tag in tagsStore.tags"
                :key="tag.id"
                type="button"
                class="px-2.5 py-1 rounded-xs border text-[11px] transition-colors"
                :class="
                  selectedTagSlug === tag.slug
                    ? 'border-secondary bg-secondary/15 text-secondary'
                    : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
                "
                @click="selectedTagSlug = selectedTagSlug === tag.slug ? '' : tag.slug"
              >
                #{{ tag.name }}
              </button>
            </template>
          </div>
        </div>

        <!-- Results -->
        <div class="flex-1 overflow-y-auto p-4">
          <div v-if="isSearching" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div
              v-for="skeleton in 4"
              :key="skeleton"
              class="h-20 rounded-md border border-outline-variant bg-surface-container-lowest animate-pulse"
            />
          </div>

          <div
            v-else-if="results.length === 0"
            class="py-10 text-center text-body-sm text-on-surface-variant"
          >
            <span class="material-symbols-outlined text-[36px] opacity-50">search_off</span>
            <p class="mt-2">No se encontraron personajes con ese criterio.</p>
          </div>

          <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              v-for="character in results"
              :key="character.id"
              type="button"
              class="rounded-md border p-3 flex items-start gap-3 text-left transition-all"
              :class="[
                isSelected(character.id)
                  ? 'border-secondary bg-secondary/10'
                  : canSelectMore
                    ? 'border-outline-variant bg-surface-container-lowest hover:border-outline-focus hover:bg-surface-container-high'
                    : 'border-outline-variant/60 bg-surface-container-lowest opacity-50 cursor-not-allowed',
              ]"
              @click="handleToggle(character)"
            >
              <CharacterAvatar :src="character.avatarUrl" :name="character.name" size="sm" />
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-title-sm text-on-surface truncate">{{ character.name }}</p>
                  <span
                    v-if="isSelected(character.id)"
                    class="material-symbols-outlined text-secondary text-[18px] shrink-0"
                  >
                    check_circle
                  </span>
                </div>
                <p class="mt-0.5 text-[11px] text-on-surface-variant line-clamp-2">
                  {{ character.introduction }}
                </p>
              </div>
            </button>
          </div>
        </div>

        <!-- Footer -->
        <footer class="px-5 py-3 border-t border-outline-variant bg-surface-container-lowest flex items-center justify-between gap-3 shrink-0">
          <RouterLink
            to="/characters/new"
            class="text-label-md text-primary hover:underline inline-flex items-center gap-1"
          >
            <span class="material-symbols-outlined text-[16px]">add</span>
            Crear personaje nuevo
          </RouterLink>
          <button
            type="button"
            class="px-4 py-2 rounded-sm bg-primary-container hover:bg-primary text-white text-label-md font-medium"
            @click="emit('close')"
          >
            Listo
          </button>
        </footer>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>
