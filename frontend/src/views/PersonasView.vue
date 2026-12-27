<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { ApiClientError } from '@/api/http-client';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import ConfirmModal from '@/components/ConfirmModal.vue';
import { useToastStore } from '@/stores/toast.store';
import { useCharactersStore, usePersonasStore } from '@/stores/world.store';
import type { CharacterStatus, PersonaRecord } from '@/types/api.types';

const personasStore = usePersonasStore();
const charactersStore = useCharactersStore();
const toastStore = useToastStore();

const activeTab = ref<'identities' | 'characters'>('identities');

// Personas (user identity in fiction)
const isModalOpen = ref(false);
const editingPersona = ref<PersonaRecord | null>(null);
const draftName = ref('');
const draftPronouns = ref('');
const draftDescription = ref('');
const isSaving = ref(false);
const personaToDelete = ref<PersonaRecord | null>(null);

// Created characters (other characters created by user)
const characterStatusFilter = ref<CharacterStatus>('active');
const characterPage = ref(1);

async function fetchMyCharacters(): Promise<void> {
  try {
    await charactersStore.loadCharacters({
      scope: 'mine',
      status: characterStatusFilter.value,
      page: characterPage.value,
      limit: 12,
    });
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudieron cargar tus personajes.');
  }
}

watch(characterStatusFilter, () => {
  characterPage.value = 1;
  void fetchMyCharacters();
});

watch(characterPage, () => {
  void fetchMyCharacters();
});

watch(activeTab, (tab) => {
  if (tab === 'characters') {
    void fetchMyCharacters();
  }
});

function openCreateModal(): void {
  editingPersona.value = null;
  draftName.value = '';
  draftPronouns.value = '';
  draftDescription.value = '';
  isModalOpen.value = true;
}

function openEditModal(persona: PersonaRecord): void {
  editingPersona.value = persona;
  draftName.value = persona.name;
  draftPronouns.value = persona.pronouns ?? '';
  draftDescription.value = persona.description ?? '';
  isModalOpen.value = true;
}

async function handleSave(): Promise<void> {
  if (!draftName.value.trim()) return;
  isSaving.value = true;
  try {
    const payload = {
      name: draftName.value.trim(),
      pronouns: draftPronouns.value.trim() || null,
      description: draftDescription.value.trim() || null,
    };
    if (editingPersona.value) {
      await personasStore.updatePersona(editingPersona.value.id, payload);
      toastStore.success('Identidad actualizada (los chats existentes conservan su copia original).');
    } else {
      await personasStore.createPersona(payload);
      toastStore.success('Identidad creada correctamente.');
    }
    isModalOpen.value = false;
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo guardar la identidad.');
  } finally {
    isSaving.value = false;
  }
}

async function confirmDelete(): Promise<void> {
  if (!personaToDelete.value) return;
  try {
    await personasStore.deletePersona(personaToDelete.value.id);
    toastStore.success('Identidad eliminada.');
    personaToDelete.value = null;
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo eliminar.');
  }
}

onMounted(() => {
  void personasStore.loadPersonas();
});
</script>

<template>
  <div class="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
    <header class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div>
        <h1 class="font-headline text-display-lg-mobile sm:text-display-lg text-on-surface">
          Mis Personas y personajes
        </h1>
        <p class="mt-1 text-body-md text-on-surface-variant">
          Gestiona <strong class="text-on-surface">tu identidad en la ficción</strong> y los <strong class="text-on-surface">personajes creados por ti</strong> para tus historias.
        </p>
      </div>

      <button
        v-if="activeTab === 'identities'"
        type="button"
        class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium min-h-[44px] shrink-0"
        @click="openCreateModal"
      >
        <span class="material-symbols-outlined text-[20px]">add</span>
        Nueva identidad
      </button>
      <RouterLink
        v-else
        to="/characters/new"
        class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-sm bg-secondary text-on-secondary hover:bg-secondary/90 text-label-lg font-medium min-h-[44px] shrink-0"
      >
        <span class="material-symbols-outlined text-[20px]">person_add</span>
        Crear personaje
      </RouterLink>
    </header>

    <!-- Two Tabs: User Identity (Persona) vs Characters Created by User -->
    <div class="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
      <button
        type="button"
        class="rounded-lg border p-4 text-left transition-all"
        :class="
          activeTab === 'identities'
            ? 'border-primary bg-primary/10 shadow-sm'
            : 'border-outline-variant bg-surface-container hover:border-outline-focus'
        "
        @click="activeTab = 'identities'"
      >
        <div class="flex items-center gap-2 text-primary">
          <span class="material-symbols-outlined">badge</span>
          <span class="font-headline text-title-lg text-on-surface">Tu identidad en la historia</span>
        </div>
        <p class="mt-1 text-body-sm text-on-surface-variant">
          Quién te representa dentro de fantacIA (se guarda una copia en cada partida nueva).
        </p>
      </button>

      <button
        type="button"
        class="rounded-lg border p-4 text-left transition-all"
        :class="
          activeTab === 'characters'
            ? 'border-secondary bg-secondary/10 shadow-sm'
            : 'border-outline-variant bg-surface-container hover:border-outline-focus'
        "
        @click="activeTab = 'characters'"
      >
        <div class="flex items-center gap-2 text-secondary">
          <span class="material-symbols-outlined">groups</span>
          <span class="font-headline text-title-lg text-on-surface">Personajes creados por ti</span>
        </div>
        <p class="mt-1 text-body-sm text-on-surface-variant">
          Compañeros, maestros de juego, aliados o villanos creados por tu cuenta.
        </p>
      </button>
    </div>

    <!-- Tab 1: Personas (Tu identidad) -->
    <section v-if="activeTab === 'identities'" class="mt-6">
      <div
        v-if="personasStore.personas.length === 0 && !personasStore.isLoading"
        class="rounded-lg border border-dashed border-outline-variant bg-surface-container/50 p-10 text-center"
      >
        <span class="material-symbols-outlined text-[42px] text-on-surface-variant/60">badge</span>
        <h2 class="mt-3 font-headline text-headline-md text-on-surface">Sin identidades creadas</h2>
        <p class="mt-1 text-body-md text-on-surface-variant">
          Crea el perfil que te representará en tus partidas de chat o rol.
        </p>
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <article
          v-for="persona in personasStore.personas"
          :key="persona.id"
          class="rounded-lg border border-outline-variant bg-surface-container p-5 flex flex-col gap-3"
        >
          <div class="flex items-start justify-between gap-3">
            <div>
              <h3 class="font-headline text-headline-md text-on-surface">{{ persona.name }}</h3>
              <span
                v-if="persona.pronouns"
                class="inline-block mt-1 px-2 py-0.5 rounded-full bg-surface-container-high border border-outline-variant text-[11px] text-on-surface-variant"
              >
                {{ persona.pronouns }}
              </span>
            </div>
            <div class="flex items-center gap-1">
              <button
                type="button"
                class="p-1.5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
                title="Editar"
                @click="openEditModal(persona)"
              >
                <span class="material-symbols-outlined text-[18px]">edit</span>
              </button>
              <button
                type="button"
                class="p-1.5 rounded-sm text-on-surface-variant hover:text-error hover:bg-error/10"
                title="Eliminar"
                @click="personaToDelete = persona"
              >
                <span class="material-symbols-outlined text-[18px]">delete</span>
              </button>
            </div>
          </div>
          <p class="text-body-sm text-on-surface-variant leading-relaxed whitespace-pre-wrap">
            {{ persona.description || 'Sin descripción adicional.' }}
          </p>
        </article>
      </div>
    </section>

    <!-- Tab 2: Characters Created by User -->
    <section v-else class="mt-6 flex flex-col gap-4">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-full border text-label-md transition-colors"
            :class="
              characterStatusFilter === 'active'
                ? 'border-secondary bg-secondary/15 text-secondary'
                : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
            "
            @click="characterStatusFilter = 'active'"
          >
            Activos
          </button>
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-full border text-label-md transition-colors"
            :class="
              characterStatusFilter === 'archived'
                ? 'border-warning bg-warning/15 text-warning'
                : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
            "
            @click="characterStatusFilter = 'archived'"
          >
            Archivados
          </button>
        </div>

        <span class="font-mono text-mono-sm text-on-surface-variant">
          {{ charactersStore.paginationMeta.total }} total
        </span>
      </div>

      <div v-if="charactersStore.isLoading" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div
          v-for="skeleton in 6"
          :key="skeleton"
          class="h-48 rounded-lg border border-outline-variant bg-surface-container animate-pulse"
        />
      </div>

      <div
        v-else-if="charactersStore.characters.length === 0"
        class="rounded-lg border border-dashed border-outline-variant bg-surface-container/50 p-10 text-center"
      >
        <span class="material-symbols-outlined text-[42px] text-on-surface-variant/60">groups</span>
        <h2 class="mt-3 font-headline text-headline-md text-on-surface">
          No tienes personajes {{ characterStatusFilter === 'archived' ? 'archivados' : 'creados todavía' }}
        </h2>
        <p class="mt-1 text-body-md text-on-surface-variant">
          Crea compañeros, maestros de juego o antagonistas con su propio Lorebook.
        </p>
      </div>

      <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <article
          v-for="character in charactersStore.characters"
          :key="character.id"
          class="rounded-lg border border-outline-variant bg-surface-container hover:border-outline-focus p-4 flex flex-col gap-3"
        >
          <div class="flex items-start gap-3">
            <CharacterAvatar :src="character.avatarUrl" :name="character.name" size="md" />
            <div class="flex-1 min-w-0">
              <h3 class="font-headline text-title-lg text-on-surface truncate">{{ character.name }}</h3>
              <div class="mt-1 flex flex-wrap gap-1">
                <span
                  class="px-2 py-0.5 rounded-full text-[10px] border"
                  :class="
                    character.suggestedMode === 'roleplay_game'
                      ? 'border-secondary/35 bg-secondary/10 text-secondary'
                      : 'border-primary/35 bg-primary/10 text-primary'
                  "
                >
                  {{ character.suggestedMode === 'roleplay_game' ? 'Rol Game' : 'Chat' }}
                </span>
                <span class="px-2 py-0.5 rounded-full text-[10px] border border-outline-variant text-on-surface-variant">
                  {{ character.visibility === 'public' ? 'Público' : 'Privado' }}
                </span>
              </div>
            </div>
          </div>

          <p class="text-body-sm text-on-surface-variant line-clamp-2 flex-1">
            {{ character.introduction }}
          </p>

          <div class="pt-2.5 border-t border-outline-variant/60 flex items-center justify-between gap-2">
            <RouterLink
              :to="`/characters/${character.id}`"
              class="text-label-md text-on-surface-variant hover:text-on-surface"
            >
              Ver ficha
            </RouterLink>
            <RouterLink
              :to="`/characters/${character.id}/edit`"
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border border-outline-variant bg-surface-container-high hover:border-primary/40 text-label-sm text-on-surface"
            >
              <span class="material-symbols-outlined text-[15px]">edit</span>
              Editar
            </RouterLink>
          </div>
        </article>
      </div>

      <!-- Pagination -->
      <nav
        v-if="charactersStore.paginationMeta.totalPages > 1"
        class="mt-2 flex items-center justify-center gap-3"
        aria-label="Paginación de mis personajes"
      >
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-sm border border-outline-variant bg-surface-container hover:bg-surface-container-high text-label-md text-on-surface disabled:opacity-40"
          :disabled="characterPage <= 1"
          @click="characterPage--"
        >
          Anterior
        </button>
        <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">
          Página {{ charactersStore.paginationMeta.page }} de {{ charactersStore.paginationMeta.totalPages }}
        </span>
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-sm border border-outline-variant bg-surface-container hover:bg-surface-container-high text-label-md text-on-surface disabled:opacity-40"
          :disabled="characterPage >= charactersStore.paginationMeta.totalPages"
          @click="characterPage++"
        >
          Siguiente
        </button>
      </nav>
    </section>

    <!-- Create / Edit Persona Modal -->
    <Teleport to="body">
      <div
        v-if="isModalOpen"
        role="dialog"
        aria-modal="true"
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
        @click.self="isModalOpen = false"
      >
        <form
          class="w-full max-w-md rounded-lg border border-outline-variant bg-surface-container shadow-2xl p-6 flex flex-col gap-4"
          @submit.prevent="handleSave"
        >
          <h3 class="font-headline text-headline-md text-on-surface">
            {{ editingPersona ? 'Editar identidad' : 'Nueva identidad' }}
          </h3>

          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Nombre en la historia</label>
            <input
              v-model="draftName"
              required
              maxlength="80"
              placeholder="Ej. Kael"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-md text-on-surface"
            />
          </div>

          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Pronombres o género (opcional)</label>
            <input
              v-model="draftPronouns"
              maxlength="40"
              list="persona-pronouns-suggestions"
              placeholder="Ej. él, ella, elle, Hombre, Mujer..."
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-md text-on-surface"
            />
            <datalist id="persona-pronouns-suggestions">
              <option value="él" />
              <option value="ella" />
              <option value="elle" />
              <option value="Hombre" />
              <option value="Mujer" />
              <option value="No binario" />
            </datalist>
          </div>

          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Descripción / Trasfondo</label>
            <textarea
              v-model="draftDescription"
              rows="4"
              placeholder="Apariencia, carácter o historia breve de tu personaje..."
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-md text-on-surface"
            />
          </div>

          <div class="flex justify-end gap-2 mt-2">
            <button
              type="button"
              class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high text-label-lg text-on-surface"
              @click="isModalOpen = false"
            >
              Cancelar
            </button>
            <button
              type="submit"
              class="px-4 py-2 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium disabled:opacity-50"
              :disabled="isSaving"
            >
              {{ isSaving ? 'Guardando...' : 'Guardar' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <ConfirmModal
      :open="personaToDelete !== null"
      title="Eliminar identidad"
      :message="`¿Eliminar '${personaToDelete?.name}'? Los chats existentes conservarán la copia guardada al iniciar.`"
      confirm-label="Eliminar"
      tone="danger"
      @cancel="personaToDelete = null"
      @confirm="confirmDelete"
    />
  </div>
</template>
