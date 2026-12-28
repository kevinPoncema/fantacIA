<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { ApiClientError } from '@/api/http-client';
import { backupApi } from '@/api/media-backup.api';
import CharacterAvatar from '@/components/CharacterAvatar.vue';
import ConfirmModal from '@/components/ConfirmModal.vue';
import { formatRelativeDate } from '@/composables/useFormatters';
import { useChatsStore } from '@/stores/chat.store';
import { useCatalogStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import type { ChatListItem, ChatMode } from '@/types/api.types';

const chatsStore = useChatsStore();
const catalogStore = useCatalogStore();
const toastStore = useToastStore();

const modeFilter = ref<'' | ChatMode>('');
const searchQuery = ref('');
const chatToDelete = ref<ChatListItem | null>(null);
const isDeleting = ref(false);
const isImporting = ref(false);

async function fetchChats(): Promise<void> {
  try {
    await chatsStore.loadChats({
      mode: modeFilter.value || undefined,
      search: searchQuery.value.trim() || undefined,
      limit: 50,
    });
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudieron cargar tus partidas.');
  }
}

function getChatRoute(chat: ChatListItem): string {
  return chat.mode === 'roleplay_game'
    ? `/chats/${chat.id}/roleplay`
    : `/chats/${chat.id}/chat`;
}

async function handleExportChat(chat: ChatListItem): Promise<void> {
  try {
    await backupApi.exportChat(chat.id);
    toastStore.success('Partida exportada en JSON.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo exportar la partida.');
  }
}

async function handleImportChat(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  isImporting.value = true;
  try {
    const result = await backupApi.importFile(file);
    await fetchChats();
    const counts = result.importedCounts;
    toastStore.success(
      `Importación completada: ${counts.chats} chat(s), ${counts.messages} mensaje(s), ${counts.characters} personaje(s).`,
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

async function confirmDeleteChat(): Promise<void> {
  if (!chatToDelete.value) return;
  isDeleting.value = true;
  try {
    await chatsStore.deleteChat(chatToDelete.value.id);
    toastStore.success('Conversación eliminada.');
    chatToDelete.value = null;
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo eliminar.');
  } finally {
    isDeleting.value = false;
  }
}

watch(modeFilter, fetchChats);

let searchTimer: number | undefined;
watch(searchQuery, () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(fetchChats, 260);
});

onMounted(() => {
  void catalogStore.loadCatalog();
  void fetchChats();
});
</script>

<template>
  <div class="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
    <!-- Header -->
    <header class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div>
        <h1 class="font-headline text-display-lg-mobile sm:text-display-lg text-on-surface">
          Bandeja de partidas
        </h1>
        <p class="mt-1 text-body-md text-on-surface-variant">
          Retoma tus conversaciones y campañas de rol activas.
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <label
          class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-sm border border-outline-variant bg-surface-container hover:bg-surface-container-high text-on-surface text-label-lg transition-colors min-h-[44px] cursor-pointer"
          :class="{ 'opacity-60 pointer-events-none': isImporting }"
        >
          <span class="material-symbols-outlined text-[20px]">upload_file</span>
          {{ isImporting ? 'Importando...' : 'Importar partida' }}
          <input
            type="file"
            accept="application/json,.json"
            class="sr-only"
            :disabled="isImporting"
            @change="handleImportChat"
          />
        </label>
        <RouterLink
          to="/chats/new"
          class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium transition-colors min-h-[44px]"
        >
          <span class="material-symbols-outlined text-[20px]">add</span>
          Nueva partida
        </RouterLink>
      </div>
    </header>

    <!-- Filters & Search -->
    <div class="mt-6 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
      <div class="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-full text-label-md border whitespace-nowrap transition-colors"
          :class="
            modeFilter === ''
              ? 'border-primary bg-primary/15 text-primary'
              : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
          "
          @click="modeFilter = ''"
        >
          Todas
        </button>
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-full text-label-md border whitespace-nowrap transition-colors inline-flex items-center gap-1.5"
          :class="
            modeFilter === 'standard_chat'
              ? 'border-primary bg-primary/15 text-primary'
              : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
          "
          @click="modeFilter = 'standard_chat'"
        >
          <span class="material-symbols-outlined text-[16px]">chat_bubble</span>
          Chat convencional
        </button>
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-full text-label-md border whitespace-nowrap transition-colors inline-flex items-center gap-1.5"
          :class="
            modeFilter === 'roleplay_game'
              ? 'border-secondary bg-secondary/15 text-secondary'
              : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
          "
          @click="modeFilter = 'roleplay_game'"
        >
          <span class="material-symbols-outlined text-[16px]">casino</span>
          Rol Game (GM)
        </button>
      </div>

      <div class="relative sm:w-72">
        <span class="material-symbols-outlined text-[18px] text-outline absolute left-3 top-1/2 -translate-y-1/2">
          search
        </span>
        <input
          v-model="searchQuery"
          type="search"
          placeholder="Buscar por título o personaje..."
          class="w-full rounded-sm border border-outline-variant bg-surface-container pl-9 pr-3 py-2 text-body-sm text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
        />
      </div>
    </div>

    <!-- Loading -->
    <div v-if="chatsStore.isLoading" class="mt-8 grid grid-cols-1 md:grid-cols-2 gap-4">
      <div
        v-for="skeleton in 4"
        :key="skeleton"
        class="h-28 rounded-lg border border-outline-variant bg-surface-container animate-pulse"
      />
    </div>

    <!-- Empty State -->
    <div
      v-else-if="chatsStore.chats.length === 0"
      class="mt-10 rounded-lg border border-dashed border-outline-variant bg-surface-container/50 p-10 text-center"
    >
      <span class="material-symbols-outlined text-[42px] text-on-surface-variant/60">auto_stories</span>
      <h2 class="mt-3 font-headline text-headline-md text-on-surface">
        Aún no hay partidas aquí
      </h2>
      <p class="mt-1 text-body-md text-on-surface-variant max-w-md mx-auto">
        Explora el catálogo de personajes o inicia una nueva campaña con tu propio Maestro de Juego.
      </p>
      <div class="mt-5 flex flex-wrap justify-center gap-3">
        <RouterLink
          to="/explore"
          class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high text-label-lg text-on-surface hover:bg-surface-bright"
        >
          Explorar catálogo
        </RouterLink>
        <RouterLink
          to="/chats/new"
          class="px-4 py-2 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium"
        >
          Crear partida
        </RouterLink>
      </div>
    </div>

    <!-- Chat Grid -->
    <div v-else class="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
      <RouterLink
        v-for="chat in chatsStore.chats"
        :key="chat.id"
        :to="getChatRoute(chat)"
        class="group rounded-lg border border-outline-variant bg-surface-container hover:border-outline-focus hover:bg-surface-container-high transition-all p-4 flex flex-col gap-3"
      >
        <div class="flex items-start gap-3.5">
          <CharacterAvatar
            :src="chat.characters[0]?.avatarUrl ?? null"
            :name="chat.characters[0]?.name ?? chat.title ?? 'Partida'"
            size="md"
            :accent="chat.mode === 'roleplay_game' ? 'secondary' : 'primary'"
          />
          <div class="flex-1 min-w-0">
            <div class="flex items-center justify-between gap-2">
              <span
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border"
                :class="
                  chat.mode === 'roleplay_game'
                    ? 'border-secondary/35 bg-secondary/10 text-secondary'
                    : 'border-primary/35 bg-primary/10 text-primary'
                "
              >
                <span class="material-symbols-outlined text-[13px]">
                  {{ chat.mode === 'roleplay_game' ? 'casino' : 'chat_bubble' }}
                </span>
                {{ chat.mode === 'roleplay_game' ? 'Rol Game' : 'Chat' }}
              </span>
              <span class="text-[11px] text-on-surface-variant shrink-0">
                {{ formatRelativeDate(chat.lastActivityAt) }}
              </span>
            </div>

            <h3 class="mt-1.5 font-headline text-title-lg text-on-surface truncate group-hover:text-primary transition-colors">
              {{ chat.title || chat.characters.map((entry) => entry.name).join(', ') || 'Sin título' }}
            </h3>
            <p v-if="chat.title" class="text-body-sm text-on-surface-variant truncate">
              {{ chat.characters.map((entry) => entry.name).join(' · ') || 'Sin personajes vinculados' }}
            </p>
          </div>
        </div>

        <div class="pt-3 border-t border-outline-variant/60 flex items-center justify-between gap-2">
          <span class="font-mono text-[11px] text-on-surface-variant truncate">
            {{ catalogStore.getModelDisplayName(chat.activeProvider, chat.activeModelKey) }}
          </span>
          <div class="flex items-center gap-1" @click.stop.prevent>
            <button
              type="button"
              class="p-1.5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-bright transition-colors"
              title="Exportar partida en JSON"
              @click="handleExportChat(chat)"
            >
              <span class="material-symbols-outlined text-[18px]">download</span>
            </button>
            <button
              type="button"
              class="p-1.5 rounded-sm text-on-surface-variant hover:text-error hover:bg-error/10 transition-colors"
              title="Eliminar conversación"
              @click="chatToDelete = chat"
            >
              <span class="material-symbols-outlined text-[18px]">delete</span>
            </button>
          </div>
        </div>
      </RouterLink>
    </div>

    <ConfirmModal
      :open="chatToDelete !== null"
      title="Eliminar conversación"
      :message="`¿Seguro que deseas eliminar '${chatToDelete?.title || 'esta partida'}'? Se borrarán sus mensajes y estado de partida de forma permanente.`"
      confirm-label="Eliminar"
      tone="danger"
      :is-busy="isDeleting"
      @cancel="chatToDelete = null"
      @confirm="confirmDeleteChat"
    />
  </div>
</template>
