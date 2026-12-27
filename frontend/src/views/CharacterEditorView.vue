<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiClientError } from '@/api/http-client';
import { mediaApi } from '@/api/media-backup.api';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import GenerateImageModal from '@/components/GenerateImageModal.vue';
import { useSettingsStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import { useCharactersStore, useTagsStore } from '@/stores/world.store';
import type {
  AvatarSource,
  CharacterVisibility,
  ChatMode,
  GenerateImageResponse,
  ImageGenerationMeta,
  LorebookEntryRecord,
} from '@/types/api.types';

const route = useRoute();
const router = useRouter();
const charactersStore = useCharactersStore();
const tagsStore = useTagsStore();
const settingsStore = useSettingsStore();
const toastStore = useToastStore();

const editingCharacterId = computed(() =>
  typeof route.params.characterId === 'string' ? route.params.characterId : null,
);
const isEditMode = computed(() => editingCharacterId.value !== null);

const name = ref('');
const introduction = ref('');
const personality = ref('');
const welcomeMessage = ref('');
const suggestedMode = ref<ChatMode>('standard_chat');
const visibility = ref<CharacterVisibility>('private');
const allowDerivatives = ref(false);
const avatarSource = ref<AvatarSource>('external_url');
const avatarReference = ref('');
const avatarPreviewUrl = ref('');
const imageGenerationMeta = ref<ImageGenerationMeta | null>(null);
const selectedTagIds = ref<string[]>([]);
const newTagName = ref('');

const isSaving = ref(false);
const isUploadingAvatar = ref(false);
const showGenerateModal = ref(false);

// Lorebook state (available once character exists)
const loreTitle = ref('');
const loreContent = ref('');
const loreKeywordsText = ref('');
const lorePriority = ref(10);
const isAddingLore = ref(false);

function toggleTag(tagId: string): void {
  const index = selectedTagIds.value.indexOf(tagId);
  if (index === -1) {
    selectedTagIds.value.push(tagId);
  } else {
    selectedTagIds.value.splice(index, 1);
  }
}

async function handleCreateTag(): Promise<void> {
  const trimmed = newTagName.value.trim();
  if (!trimmed) return;
  try {
    const created = await tagsStore.createTag(trimmed);
    selectedTagIds.value.push(created.id);
    newTagName.value = '';
    toastStore.success(`Etiqueta "${created.name}" creada.`);
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo crear la etiqueta.');
  }
}

async function handleFileUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  isUploadingAvatar.value = true;
  try {
    const uploaded = await mediaApi.uploadImage(file, 'character_avatar');
    avatarSource.value = 's3_storage';
    avatarReference.value = uploaded.objectPath;
    avatarPreviewUrl.value = uploaded.url;
    toastStore.success('Avatar subido correctamente.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo subir la imagen.');
  } finally {
    isUploadingAvatar.value = false;
    input.value = '';
  }
}

function handleGeneratedAvatar(result: GenerateImageResponse): void {
  avatarSource.value = 'ai_generated';
  avatarReference.value = result.objectPath;
  avatarPreviewUrl.value = result.url;
  imageGenerationMeta.value = result.imageGenerationMeta;
}

async function handleSubmit(): Promise<void> {
  if (!avatarReference.value.trim()) {
    toastStore.warning('Indica una URL o sube una imagen para el avatar.');
    return;
  }

  isSaving.value = true;
  try {
    const payload = {
      name: name.value.trim(),
      introduction: introduction.value.trim(),
      personality: personality.value.trim(),
      welcomeMessage: welcomeMessage.value.trim(),
      suggestedMode: suggestedMode.value,
      visibility: visibility.value,
      allowDerivatives: allowDerivatives.value,
      avatarSource: avatarSource.value,
      avatarReference: avatarReference.value.trim(),
      imageGenerationMeta: imageGenerationMeta.value,
      tagIds: selectedTagIds.value,
    };

    if (editingCharacterId.value) {
      const updated = await charactersStore.updateCharacter(editingCharacterId.value, payload);
      toastStore.success('Personaje actualizado.');
      await router.push(`/characters/${updated.id}`);
    } else {
      const created = await charactersStore.createCharacter(payload);
      toastStore.success('Personaje creado. Ahora puedes añadir reglas de mundo (Lorebook).');
      await router.push(`/characters/${created.id}/edit`);
    }
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo guardar el personaje.');
  } finally {
    isSaving.value = false;
  }
}

async function handleAddLorebookEntry(): Promise<void> {
  if (!editingCharacterId.value || !loreTitle.value.trim() || !loreContent.value.trim()) return;
  isAddingLore.value = true;
  try {
    await charactersStore.createLorebookEntry(editingCharacterId.value, {
      title: loreTitle.value.trim(),
      content: loreContent.value.trim(),
      keywords: loreKeywordsText.value
        .split(',')
        .map((keyword) => keyword.trim())
        .filter(Boolean),
      priority: lorePriority.value,
      isEnabled: true,
    });
    loreTitle.value = '';
    loreContent.value = '';
    loreKeywordsText.value = '';
    lorePriority.value = 10;
    toastStore.success('Regla de mundo añadida.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo añadir la regla.');
  } finally {
    isAddingLore.value = false;
  }
}

async function toggleLorebookEntry(entry: LorebookEntryRecord): Promise<void> {
  if (!editingCharacterId.value) return;
  try {
    await charactersStore.updateLorebookEntry(editingCharacterId.value, entry.id, {
      isEnabled: !entry.isEnabled,
    });
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'Error al actualizar regla.');
  }
}

async function removeLorebookEntry(entryId: string): Promise<void> {
  if (!editingCharacterId.value) return;
  try {
    await charactersStore.deleteLorebookEntry(editingCharacterId.value, entryId);
    toastStore.info('Regla de mundo eliminada.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'Error al eliminar regla.');
  }
}

onMounted(async () => {
  await Promise.all([
    settingsStore.loadSettings().catch(() => {}),
    tagsStore.loadTags().catch(() => {}),
  ]);

  if (editingCharacterId.value) {
    try {
      const record = await charactersStore.loadCharacterDetail(editingCharacterId.value);
      name.value = record.name;
      introduction.value = record.introduction;
      personality.value = record.personality;
      welcomeMessage.value = record.welcomeMessage;
      suggestedMode.value = record.suggestedMode;
      visibility.value = record.visibility;
      allowDerivatives.value = record.allowDerivatives;
      avatarSource.value = record.avatarSource;
      avatarReference.value = record.avatarReference;
      avatarPreviewUrl.value = record.avatarUrl;
      imageGenerationMeta.value = record.imageGenerationMeta;
      selectedTagIds.value = record.tags.map((tag) => tag.id);
      await charactersStore.loadLorebook(editingCharacterId.value);
    } catch (error) {
      toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo cargar el personaje.');
      await router.push('/explore');
    }
  }
});
</script>

<template>
  <div class="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
    <header class="flex items-center justify-between gap-4 mb-6">
      <div>
        <h1 class="font-headline text-display-lg-mobile sm:text-display-lg text-on-surface">
          {{ isEditMode ? 'Editar personaje y Lorebook' : 'Crear personaje' }}
        </h1>
        <p class="mt-1 text-body-md text-on-surface-variant">
          La <strong class="text-on-surface">introducción</strong> solo se muestra en el catálogo y nunca se envía al prompt de la IA.
        </p>
      </div>
    </header>

    <form class="flex flex-col gap-6" @submit.prevent="handleSubmit">
      <!-- Avatar Section -->
      <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6">
        <h2 class="font-headline text-headline-md text-on-surface mb-4">Avatar del personaje</h2>
        <div class="flex flex-col sm:flex-row gap-5 items-start">
          <CharacterAvatar
            :src="avatarSource === 'external_url' ? avatarReference : avatarPreviewUrl"
            :name="name || 'Personaje'"
            size="xl"
          />

          <div class="flex-1 w-full flex flex-col gap-3">
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="px-3 py-1.5 rounded-sm border text-label-md transition-colors"
                :class="
                  avatarSource === 'external_url'
                    ? 'border-primary bg-primary/15 text-primary'
                    : 'border-outline-variant bg-surface-container-high text-on-surface-variant'
                "
                @click="avatarSource = 'external_url'"
              >
                URL externa
              </button>

              <template v-if="settingsStore.isS3StorageEnabled">
                <label
                  class="px-3 py-1.5 rounded-sm border text-label-md cursor-pointer transition-colors"
                  :class="
                    avatarSource === 's3_storage'
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:text-on-surface'
                  "
                >
                  {{ isUploadingAvatar ? 'Subiendo...' : 'Subir imagen' }}
                  <input type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" @change="handleFileUpload" />
                </label>

                <button
                  type="button"
                  class="px-3 py-1.5 rounded-sm border border-secondary/40 bg-secondary/10 text-secondary text-label-md inline-flex items-center gap-1 hover:bg-secondary/20"
                  @click="showGenerateModal = true"
                >
                  <span class="material-symbols-outlined text-[16px]">auto_awesome</span>
                  Generar con IA
                </button>
              </template>
            </div>

            <input
              v-if="avatarSource === 'external_url'"
              v-model="avatarReference"
              type="url"
              required
              placeholder="https://cdn.ejemplo.com/avatar.png"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface focus:outline-none focus:border-primary"
            />
            <p v-else class="text-body-sm text-on-surface-variant flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[16px] text-tertiary">verified_user</span>
              <span>
                {{
                  avatarSource === 'ai_generated'
                    ? 'Avatar generado con IA guardado en tu almacenamiento privado.'
                    : 'Imagen subida y guardada en tu almacenamiento privado.'
                }}
              </span>
            </p>
            <p v-if="!settingsStore.isS3StorageEnabled" class="text-[12px] text-on-surface-variant">
              El almacenamiento S3 está desactivado en el servidor (<code class="font-mono">S3_ENABLED=false</code>). Solo está disponible URL externa.
            </p>
          </div>
        </div>
      </section>

      <!-- Core Info -->
      <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4">
        <h2 class="font-headline text-headline-md text-on-surface">Identidad y comportamiento</h2>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Nombre</label>
            <input
              v-model="name"
              required
              maxlength="80"
              placeholder="Ej. Lyra de Ceniza"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface"
            />
          </div>

          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Modo sugerido</label>
            <select
              v-model="suggestedMode"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface"
            >
              <option value="standard_chat">Chat convencional</option>
              <option value="roleplay_game">Rol Game (GM)</option>
            </select>
          </div>
        </div>

        <div>
          <label class="block text-label-md text-on-surface-variant mb-1">
            Introducción (solo catálogo, excluida del prompt)
          </label>
          <textarea
            v-model="introduction"
            required
            rows="2"
            placeholder="Breve sinopsis para tarjetas y búsqueda..."
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface"
          />
        </div>

        <div>
          <label class="block text-label-md text-on-surface-variant mb-1">
            Personalidad / Instrucciones para la IA
          </label>
          <textarea
            v-model="personality"
            required
            rows="5"
            placeholder="Define su carácter, tono, forma de hablar o reglas de dirección de partida..."
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface"
          />
        </div>

        <div>
          <label class="block text-label-md text-on-surface-variant mb-1">Mensaje de bienvenida</label>
          <textarea
            v-model="welcomeMessage"
            required
            rows="3"
            placeholder="*Cierra el tomo polvoriento al escuchar tus pasos.* ¿Quién te envía?"
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface"
          />
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Visibilidad</label>
            <select
              v-model="visibility"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface"
            >
              <option value="private">Privado (solo tú)</option>
              <option value="public">Público (todo-o-nada)</option>
            </select>
          </div>

          <label class="flex items-center gap-2.5 sm:mt-6 cursor-pointer text-body-md text-on-surface">
            <input v-model="allowDerivatives" type="checkbox" class="rounded accent-primary" />
            <span>Permitir derivados / reutilización comunitaria</span>
          </label>
        </div>
      </section>

      <!-- Tags -->
      <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-3">
        <h2 class="font-headline text-headline-md text-on-surface">Etiquetas</h2>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="tag in tagsStore.tags"
            :key="tag.id"
            type="button"
            class="px-3 py-1 rounded-full border text-label-md transition-colors"
            :class="
              selectedTagIds.includes(tag.id)
                ? 'border-secondary bg-secondary/20 text-secondary'
                : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:text-on-surface'
            "
            @click="toggleTag(tag.id)"
          >
            #{{ tag.name }}
          </button>
        </div>

        <div class="flex gap-2 mt-1 max-w-sm">
          <input
            v-model="newTagName"
            type="text"
            placeholder="Nueva etiqueta..."
            class="flex-1 rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-1.5 text-body-sm text-on-surface"
          />
          <button
            type="button"
            class="px-3 py-1.5 rounded-sm border border-outline-variant bg-surface-container-high text-label-md text-on-surface hover:bg-surface-bright"
            @click="handleCreateTag"
          >
            Añadir
          </button>
        </div>
      </section>

      <div class="flex items-center justify-end gap-3">
        <RouterLink
          :to="isEditMode ? `/characters/${editingCharacterId}` : '/explore'"
          class="px-4 py-2.5 rounded-sm border border-outline-variant bg-surface-container-high text-label-lg text-on-surface"
        >
          Cancelar
        </RouterLink>
        <button
          type="submit"
          class="px-6 py-2.5 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium disabled:opacity-50 min-h-[44px]"
          :disabled="isSaving"
        >
          {{ isSaving ? 'Guardando...' : isEditMode ? 'Guardar cambios' : 'Crear personaje' }}
        </button>
      </div>
    </form>

    <!-- Lorebook Management (Only after character exists) -->
    <section
      v-if="isEditMode"
      class="mt-8 rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4"
    >
      <div>
        <h2 class="font-headline text-headline-md text-on-surface">Reglas de mundo (Lorebook)</h2>
        <p class="text-body-sm text-on-surface-variant">
          Solo se inyectan en el prompt cuando sus palabras clave coinciden con los turnos recientes. Cada regla se guarda al instante.
        </p>
      </div>

      <div class="rounded-md border border-outline-variant bg-surface-container-lowest p-4 flex flex-col gap-3">
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <label class="sm:col-span-3 flex flex-col gap-1">
            <span class="text-label-md text-on-surface-variant">Título de la regla</span>
            <input
              v-model="loreTitle"
              placeholder="Ej. El Sello de Ceniza"
              class="w-full rounded-sm border border-outline-variant bg-surface-container px-3 py-2 text-body-sm text-on-surface"
            />
          </label>
          <label class="flex flex-col gap-1" title="A mayor número, mayor prioridad al incluir reglas en el contexto">
            <span class="text-label-md text-on-surface-variant">Prioridad (1–100)</span>
            <input
              v-model.number="lorePriority"
              type="number"
              min="1"
              max="100"
              placeholder="50"
              class="w-full rounded-sm border border-outline-variant bg-surface-container px-3 py-2 text-body-sm font-mono text-on-surface"
            />
          </label>
        </div>
        <textarea
          v-model="loreContent"
          rows="2"
          placeholder="Contenido que la IA recordará cuando se active esta regla..."
          class="w-full rounded-sm border border-outline-variant bg-surface-container px-3 py-2 text-body-sm text-on-surface"
        />
        <div class="flex flex-col sm:flex-row gap-2">
          <input
            v-model="loreKeywordsText"
            placeholder="Palabras clave separadas por coma (ej. sello, juramento, puerta)"
            class="flex-1 rounded-sm border border-outline-variant bg-surface-container px-3 py-2 text-body-sm text-on-surface"
          />
          <button
            type="button"
            class="px-4 py-2 rounded-sm bg-secondary text-on-secondary text-label-md font-medium disabled:opacity-50"
            :disabled="isAddingLore || !loreTitle.trim() || !loreContent.trim()"
            @click="handleAddLorebookEntry"
          >
            {{ isAddingLore ? 'Guardando...' : 'Agregar regla' }}
          </button>
        </div>
      </div>

      <div class="flex flex-col gap-2.5">
        <article
          v-for="entry in charactersStore.activeLorebookEntries"
          :key="entry.id"
          class="rounded-md border border-outline-variant bg-surface-container-lowest p-4 flex items-start justify-between gap-3"
          :class="!entry.isEnabled ? 'opacity-60' : ''"
        >
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2">
              <h3 class="text-title-md text-on-surface">{{ entry.title }}</h3>
              <span class="font-mono text-[11px] text-secondary">P:{{ entry.priority }}</span>
            </div>
            <p class="mt-1 text-body-sm text-on-surface-variant">{{ entry.content }}</p>
            <div class="mt-2 flex flex-wrap gap-1">
              <span
                v-for="keyword in entry.keywords"
                :key="keyword"
                class="px-1.5 py-0.5 rounded-xs bg-surface-container-high font-mono text-[11px] text-on-surface-variant"
              >
                {{ keyword }}
              </span>
            </div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button
              type="button"
              class="p-1.5 rounded-sm border border-outline-variant"
              :class="entry.isEnabled ? 'text-tertiary' : 'text-on-surface-variant'"
              :title="entry.isEnabled ? 'Desactivar' : 'Activar'"
              @click="toggleLorebookEntry(entry)"
            >
              <span class="material-symbols-outlined text-[18px]">
                {{ entry.isEnabled ? 'toggle_on' : 'toggle_off' }}
              </span>
            </button>
            <button
              type="button"
              class="p-1.5 rounded-sm text-on-surface-variant hover:text-error"
              title="Eliminar regla"
              @click="removeLorebookEntry(entry.id)"
            >
              <span class="material-symbols-outlined text-[18px]">delete</span>
            </button>
          </div>
        </article>
      </div>
    </section>

    <GenerateImageModal
      :open="showGenerateModal"
      @close="showGenerateModal = false"
      @generated="handleGeneratedAvatar"
    />
  </div>
</template>
