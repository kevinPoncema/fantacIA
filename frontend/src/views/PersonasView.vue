<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ApiClientError } from '@/api/http-client';
import ConfirmModal from '@/components/ConfirmModal.vue';
import { useToastStore } from '@/stores/toast.store';
import { usePersonasStore } from '@/stores/world.store';
import type { PersonaRecord } from '@/types/api.types';

const personasStore = usePersonasStore();
const toastStore = useToastStore();

const isModalOpen = ref(false);
const editingPersona = ref<PersonaRecord | null>(null);
const draftName = ref('');
const draftPronouns = ref('');
const draftDescription = ref('');
const isSaving = ref(false);
const personaToDelete = ref<PersonaRecord | null>(null);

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
      toastStore.success('Persona actualizada (los chats existentes conservan su snapshot).');
    } else {
      await personasStore.createPersona(payload);
      toastStore.success('Persona creada correctamente.');
    }
    isModalOpen.value = false;
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo guardar la Persona.');
  } finally {
    isSaving.value = false;
  }
}

async function confirmDelete(): Promise<void> {
  if (!personaToDelete.value) return;
  try {
    await personasStore.deletePersona(personaToDelete.value.id);
    toastStore.success('Persona eliminada.');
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
  <div class="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
    <header class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div>
        <h1 class="font-headline text-display-lg-mobile sm:text-display-lg text-on-surface">
          Mis Personas
        </h1>
        <p class="mt-1 text-body-md text-on-surface-variant">
          Define tus identidades en la ficción. Al iniciar un chat se guarda una copia textual (<code class="font-mono text-[12px] text-secondary">personaSnapshot</code>).
        </p>
      </div>
      <button
        type="button"
        class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium min-h-[44px] shrink-0"
        @click="openCreateModal"
      >
        <span class="material-symbols-outlined text-[20px]">add</span>
        Nueva Persona
      </button>
    </header>

    <div
      v-if="personasStore.personas.length === 0 && !personasStore.isLoading"
      class="mt-10 rounded-lg border border-dashed border-outline-variant bg-surface-container/50 p-10 text-center"
    >
      <span class="material-symbols-outlined text-[42px] text-on-surface-variant/60">badge</span>
      <h2 class="mt-3 font-headline text-headline-md text-on-surface">Sin perfiles Persona</h2>
      <p class="mt-1 text-body-md text-on-surface-variant">
        Crea al menos una identidad para presentarte en tus partidas de chat o rol.
      </p>
    </div>

    <div v-else class="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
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

    <!-- Create / Edit Modal -->
    <Teleport to="body">
      <div
        v-if="isModalOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
        @click.self="isModalOpen = false"
      >
        <form
          class="w-full max-w-md rounded-lg border border-outline-variant bg-surface-container shadow-2xl p-6 flex flex-col gap-4"
          @submit.prevent="handleSave"
        >
          <h3 class="font-headline text-headline-md text-on-surface">
            {{ editingPersona ? 'Editar Persona' : 'Nueva Persona' }}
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
            <label class="block text-label-md text-on-surface-variant mb-1">Pronombres (opcional)</label>
            <input
              v-model="draftPronouns"
              maxlength="40"
              placeholder="Ej. él / ella / elle"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-md text-on-surface"
            />
          </div>

          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Descripción / Trasfondo</label>
            <textarea
              v-model="draftDescription"
              rows="4"
              placeholder="Apariencia, carácter o historia breve del jugador..."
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
      title="Eliminar Persona"
      :message="`¿Eliminar '${personaToDelete?.name}'? Los chats existentes conservarán su snapshot textual.`"
      confirm-label="Eliminar"
      tone="danger"
      @cancel="personaToDelete = null"
      @confirm="confirmDelete"
    />
  </div>
</template>
