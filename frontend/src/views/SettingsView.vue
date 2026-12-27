<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ApiClientError } from '@/api/http-client';
import { backupApi } from '@/api/media-backup.api';
import OllamaManagerPanel from '@/components/OllamaManagerPanel.vue';
import { useClientPreferences } from '@/composables/useClientPreferences';
import {
  enrichModelsForProvider,
  sortEnrichedModels,
} from '@/composables/useModelMetadata';
import { useTextToSpeech } from '@/composables/useTextToSpeech';
import { useAuthStore } from '@/stores/auth.store';
import { useCatalogStore, useSettingsStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import type { BackupImportResponse } from '@/types/api.types';

const authStore = useAuthStore();
const settingsStore = useSettingsStore();
const catalogStore = useCatalogStore();
const toastStore = useToastStore();
const { preferences } = useClientPreferences();
const tts = useTextToSpeech({ stopOnUnmount: true });

const profileUsername = ref('');
const profileAvatarUrl = ref('');
const isSavingProfile = ref(false);

const openrouterKeyDraft = ref('');
const openrouterPreferredModel = ref('deepseek-flash-latest');
const ollamaPreferredModel = ref('qwen-9b-local');
const isSavingOpenRouter = ref(false);
const includeInvalidatedInExport = ref(false);
const lastImportSummary = ref<BackupImportResponse | null>(null);
const isImporting = ref(false);

const openrouterCred = computed(() => settingsStore.findCredential('openrouter'));
const ollamaCred = computed(() => settingsStore.findCredential('ollama'));
const openrouterEnrichedModels = computed(() =>
  enrichModelsForProvider('openrouter', catalogStore.getActiveModels('openrouter')),
);
const openrouterFreeModels = computed(() =>
  sortEnrichedModels(
    openrouterEnrichedModels.value.filter((model) => model.guidance.isFree),
    'intelligence',
  ),
);
const openrouterPaidModels = computed(() =>
  sortEnrichedModels(
    openrouterEnrichedModels.value.filter((model) => !model.guidance.isFree),
    'intelligence',
  ),
);

const rotationModelEntries = computed(() => {
  const byKey = new Map(
    openrouterEnrichedModels.value.map((model) => [model.modelKey, model]),
  );
  return preferences.value.fallbackModelRotationList
    .map((modelKey) => byKey.get(modelKey))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
});

function isModelInRotation(modelKey: string): boolean {
  return preferences.value.fallbackModelRotationList.includes(modelKey);
}

function toggleModelInRotation(modelKey: string): void {
  const currentList = preferences.value.fallbackModelRotationList;
  if (currentList.includes(modelKey)) {
    preferences.value.fallbackModelRotationList = currentList.filter(
      (entry) => entry !== modelKey,
    );
    return;
  }
  preferences.value.fallbackModelRotationList = [...currentList, modelKey];
}

function moveRotationModel(modelKey: string, direction: -1 | 1): void {
  const updatedList = [...preferences.value.fallbackModelRotationList];
  const currentIndex = updatedList.indexOf(modelKey);
  const targetIndex = currentIndex + direction;
  if (currentIndex === -1 || targetIndex < 0 || targetIndex >= updatedList.length) {
    return;
  }
  const [movedItem] = updatedList.splice(currentIndex, 1);
  updatedList.splice(targetIndex, 0, movedItem!);
  preferences.value.fallbackModelRotationList = updatedList;
}

function selectAllFreeModelsInRotation(): void {
  const existingKeys = new Set(preferences.value.fallbackModelRotationList);
  const nextList = [...preferences.value.fallbackModelRotationList];
  for (const model of openrouterFreeModels.value) {
    if (!existingKeys.has(model.modelKey)) {
      nextList.push(model.modelKey);
    }
  }
  preferences.value.fallbackModelRotationList = nextList;
}

function clearFreeModelsInRotation(): void {
  const freeKeys = new Set(openrouterFreeModels.value.map((model) => model.modelKey));
  preferences.value.fallbackModelRotationList =
    preferences.value.fallbackModelRotationList.filter((key) => !freeKeys.has(key));
}

async function handleRefreshFreeModels(): Promise<void> {
  try {
    const response = await catalogStore.refreshOpenRouterFreeModels(true);
    if (response.source === 'live') {
      toastStore.success(
        `Lista gratuita actualizada desde OpenRouter (${response.models.length} modelos).`,
      );
      return;
    }
    toastStore.warning(
      'OpenRouter no respondió; se mantiene la lista gratuita de respaldo.',
    );
  } catch (error) {
    toastStore.error(
      error instanceof ApiClientError
        ? error.message
        : 'No se pudo actualizar la lista gratuita de OpenRouter.',
    );
  }
}

async function handleSaveProfile(): Promise<void> {
  const trimmedUsername = profileUsername.value.trim();
  if (!trimmedUsername) {
    toastStore.warning('El nombre de usuario no puede estar vacío.');
    return;
  }
  isSavingProfile.value = true;
  try {
    await authStore.updateProfile({
      username: trimmedUsername,
      avatarUrl: profileAvatarUrl.value.trim() || null,
    });
    toastStore.success('Perfil actualizado correctamente.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo actualizar el perfil.');
  } finally {
    isSavingProfile.value = false;
  }
}

async function handleSaveOpenRouter(): Promise<void> {
  isSavingOpenRouter.value = true;
  try {
    if (openrouterKeyDraft.value.trim()) {
      await settingsStore.saveCredential('openrouter', {
        apiKey: openrouterKeyDraft.value.trim(),
        preferredModelKey: openrouterPreferredModel.value,
        isActive: true,
      });
      openrouterKeyDraft.value = '';
      toastStore.success('API key cifrada y guardada en el servidor.');
    } else if (openrouterCred.value?.hasApiKey) {
      await settingsStore.updatePreferences('openrouter', {
        preferredModelKey: openrouterPreferredModel.value,
        isActive: true,
      });
      toastStore.success('Modelo preferido actualizado.');
    } else {
      toastStore.warning('Ingresa tu API key de OpenRouter.');
    }
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo guardar la credencial.');
  } finally {
    isSavingOpenRouter.value = false;
  }
}

async function handleDeleteOpenRouter(): Promise<void> {
  try {
    await settingsStore.deleteCredential('openrouter');
    toastStore.info('Credencial de OpenRouter eliminada.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo eliminar.');
  }
}

async function handleSaveOllama(): Promise<void> {
  try {
    await settingsStore.saveCredential('ollama', {
      apiKey: null,
      preferredModelKey: ollamaPreferredModel.value,
      isActive: true,
    });
    toastStore.success('Preferencias de Ollama actualizadas.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo guardar.');
  }
}

async function handleExportFull(): Promise<void> {
  try {
    await backupApi.exportFull(includeInvalidatedInExport.value);
    toastStore.success('Respaldo JSON descargado.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo exportar.');
  }
}

async function handleImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  isImporting.value = true;
  try {
    const rawText = await file.text();
    const parsedJson = JSON.parse(rawText) as unknown;
    lastImportSummary.value = await backupApi.importJson(parsedJson);
    toastStore.success('Respaldo importado con UUIDs regenerados.');
  } catch (error) {
    toastStore.error(
      error instanceof ApiClientError
        ? error.message
        : 'El archivo JSON no tiene un formato válido.',
    );
  } finally {
    isImporting.value = false;
    input.value = '';
  }
}

async function handleRevokeSession(sessionId: string): Promise<void> {
  try {
    await authStore.revokeSession(sessionId);
    toastStore.success('Sesión revocada.');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo revocar.');
  }
}

onMounted(async () => {
  await Promise.all([
    settingsStore.loadSettings(true).catch(() => {}),
    catalogStore.loadCatalog().catch(() => {}),
    authStore.loadSessions().catch(() => {}),
  ]);

  profileUsername.value = authStore.user?.username ?? '';
  profileAvatarUrl.value = authStore.user?.avatarUrl ?? '';

  if (openrouterCred.value?.preferredModelKey) {
    openrouterPreferredModel.value = openrouterCred.value.preferredModelKey;
  }
  if (ollamaCred.value?.preferredModelKey) {
    ollamaPreferredModel.value = ollamaCred.value.preferredModelKey;
  }
});
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 flex flex-col gap-6">
    <header>
      <h1 class="font-headline text-display-lg-mobile sm:text-display-lg text-on-surface">
        Configuración BYOK y Respaldo
      </h1>
      <p class="mt-1 text-body-md text-on-surface-variant">
        Tus API keys se cifran con <code class="font-mono text-[12px] text-tertiary">AES-256-GCM</code> y nunca se devuelven al navegador.
      </p>
    </header>

    <!-- Profile Card -->
    <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4">
      <div>
        <h2 class="font-headline text-headline-md text-on-surface">Perfil de usuario</h2>
        <p class="text-body-sm text-on-surface-variant">Actualiza tu nombre visible y avatar de cuenta.</p>
      </div>

      <form class="grid grid-cols-1 sm:grid-cols-2 gap-3" @submit.prevent="handleSaveProfile">
        <div>
          <label class="block text-label-md text-on-surface-variant mb-1">Nombre de usuario</label>
          <input
            v-model="profileUsername"
            type="text"
            required
            minlength="3"
            maxlength="50"
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
          />
        </div>
        <div>
          <label class="block text-label-md text-on-surface-variant mb-1">URL de avatar (opcional)</label>
          <input
            v-model="profileAvatarUrl"
            type="url"
            placeholder="https://cdn.ejemplo.com/avatar.png"
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
          />
        </div>
        <div class="sm:col-span-2 flex justify-end">
          <button
            type="submit"
            class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-md text-on-surface disabled:opacity-50"
            :disabled="isSavingProfile"
          >
            {{ isSavingProfile ? 'Guardando...' : 'Guardar perfil' }}
          </button>
        </div>
      </form>
    </section>

    <!-- OpenRouter Card -->
    <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="font-headline text-headline-md text-on-surface">OpenRouter (BYOK Remoto)</h2>
          <p class="text-body-sm text-on-surface-variant">Conecta tu propia clave de OpenRouter para modelos en la nube.</p>
        </div>
        <span
          class="px-2.5 py-1 rounded-full text-[11px] font-medium border shrink-0"
          :class="
            openrouterCred?.hasApiKey
              ? 'border-tertiary/40 bg-tertiary/15 text-tertiary'
              : 'border-secondary/40 bg-secondary/10 text-secondary'
          "
        >
          {{ openrouterCred?.hasApiKey ? `Conectada · ${openrouterCred.keyMask}` : 'Sin clave' }}
        </span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-label-md text-on-surface-variant mb-1">
            {{ openrouterCred?.hasApiKey ? 'Reemplazar API key (opcional)' : 'API key de OpenRouter' }}
          </label>
          <input
            v-model="openrouterKeyDraft"
            type="password"
            autocomplete="off"
            placeholder="sk-or-v1-..."
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 font-mono text-body-sm text-on-surface"
          />
        </div>
        <div>
          <label class="block text-label-md text-on-surface-variant mb-1">Modelo predeterminado</label>
          <select
            v-model="openrouterPreferredModel"
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
          >
            <optgroup v-if="openrouterFreeModels.length > 0" label="Gratis (:free)">
              <option v-for="model in openrouterFreeModels" :key="model.modelKey" :value="model.modelKey">
                {{ model.displayName }} · {{ model.guidance.intelligenceLabel }} · $0
              </option>
            </optgroup>
            <optgroup v-if="openrouterPaidModels.length > 0" label="De pago (por inteligencia)">
              <option v-for="model in openrouterPaidModels" :key="model.modelKey" :value="model.modelKey">
                {{ model.displayName }} · {{ model.guidance.intelligenceLabel }} · {{ model.formattedPriceLabel }}
              </option>
            </optgroup>
          </select>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-end gap-2">
        <button
          v-if="openrouterCred?.hasApiKey"
          type="button"
          class="px-3.5 py-2 rounded-sm border border-error/40 text-error hover:bg-error/10 text-label-md"
          @click="handleDeleteOpenRouter"
        >
          Eliminar clave
        </button>
        <button
          type="button"
          class="px-4 py-2 rounded-sm bg-primary-container hover:bg-primary text-white text-label-md font-medium disabled:opacity-50"
          :disabled="isSavingOpenRouter"
          @click="handleSaveOpenRouter"
        >
          {{ isSavingOpenRouter ? 'Guardando...' : 'Guardar configuración' }}
        </button>
      </div>
    </section>

    <!-- Ollama Local Model Manager (always accessible in Settings) -->
    <OllamaManagerPanel
      v-model:preferred-model="ollamaPreferredModel"
      @save-preference="handleSaveOllama"
    />

    <!-- Automatic Model Fallback & Rotation -->
    <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4">
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <h2 class="font-headline text-headline-md text-on-surface">
            Modelo automático y rotación ante fallos
          </h2>
          <p class="mt-1 text-body-sm text-on-surface-variant leading-relaxed">
            Si el modelo actual falla tras los 3 reintentos automáticos, rota en orden por los modelos gratuitos y de pago que elijas aquí sin duplicar tu mensaje.
          </p>
        </div>
        <label class="relative inline-flex items-center cursor-pointer shrink-0 mt-1" aria-label="Activar rotación automática de modelos">
          <input
            v-model="preferences.autoSwitchModelOnFailure"
            type="checkbox"
            class="sr-only peer"
          />
          <div class="w-11 h-6 bg-surface-container-highest border border-outline-variant rounded-full peer peer-checked:bg-primary transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:after:translate-x-5" />
        </label>
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-outline-variant/60">
        <div>
          <p class="text-label-md text-on-surface">Máximo de cambios por turno</p>
          <p class="text-[12px] text-on-surface-variant">Cuántos modelos distintos probará antes de mostrar el error.</p>
        </div>
        <select
          v-model.number="preferences.maxAutoModelSwitches"
          class="rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-1.5 text-body-sm text-on-surface shrink-0"
        >
          <option :value="2">Hasta 2 cambios</option>
          <option :value="3">Hasta 3 cambios</option>
          <option :value="5">Hasta 5 cambios</option>
          <option :value="10">Toda la lista (máx. 10)</option>
        </select>
      </div>

      <!-- Free Models Selection -->
      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <h3 class="text-label-md text-tertiary font-medium">Modelos gratuitos (:free)</h3>
            <span
              v-if="catalogStore.openRouterFreeSource"
              class="rounded-full px-2 py-0.5 text-[10px] font-medium border"
              :class="
                catalogStore.openRouterFreeSource === 'live'
                  ? 'border-tertiary/40 bg-tertiary/10 text-tertiary'
                  : 'border-outline-variant bg-surface-container-highest text-on-surface-variant'
              "
            >
              {{ catalogStore.openRouterFreeSource === 'live' ? 'Dinámica' : 'Respaldo' }}
            </span>
          </div>
          <div class="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              class="text-[11px] text-primary hover:underline disabled:opacity-50"
              :disabled="catalogStore.isRefreshingFreeModels"
              @click="handleRefreshFreeModels"
            >
              {{ catalogStore.isRefreshingFreeModels ? 'Actualizando...' : 'Actualizar lista' }}
            </button>
            <button
              type="button"
              class="text-[11px] text-tertiary hover:underline"
              @click="selectAllFreeModelsInRotation"
            >
              Seleccionar todos
            </button>
            <button
              type="button"
              class="text-[11px] text-on-surface-variant hover:underline"
              @click="clearFreeModelsInRotation"
            >
              Quitar gratis
            </button>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label
            v-for="model in openrouterFreeModels"
            :key="model.modelKey"
            class="flex items-center gap-2.5 rounded-sm border px-3 py-2 cursor-pointer transition-colors"
            :class="
              isModelInRotation(model.modelKey)
                ? 'border-tertiary/50 bg-tertiary/10 text-on-surface'
                : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:text-on-surface'
            "
          >
            <input
              type="checkbox"
              class="rounded accent-tertiary shrink-0"
              :checked="isModelInRotation(model.modelKey)"
              @change="toggleModelInRotation(model.modelKey)"
            />
            <div class="min-w-0 flex-1">
              <p class="text-body-sm truncate">{{ model.displayName }}</p>
              <p class="text-[11px] text-tertiary">$0 · {{ model.guidance.intelligenceLabel }}</p>
            </div>
          </label>
        </div>
      </div>

      <!-- Paid Models Selection -->
      <div class="flex flex-col gap-2">
        <h3 class="text-label-md text-secondary font-medium">Modelos de pago (respaldo)</h3>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label
            v-for="model in openrouterPaidModels"
            :key="model.modelKey"
            class="flex items-center gap-2.5 rounded-sm border px-3 py-2 cursor-pointer transition-colors"
            :class="
              isModelInRotation(model.modelKey)
                ? 'border-secondary/50 bg-secondary/10 text-on-surface'
                : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:text-on-surface'
            "
          >
            <input
              type="checkbox"
              class="rounded accent-secondary shrink-0"
              :checked="isModelInRotation(model.modelKey)"
              @change="toggleModelInRotation(model.modelKey)"
            />
            <div class="min-w-0 flex-1">
              <p class="text-body-sm truncate">{{ model.displayName }}</p>
              <p class="text-[11px] text-on-surface-variant truncate">
                {{ model.formattedPriceLabel }} · {{ model.guidance.intelligenceLabel }}
              </p>
            </div>
          </label>
        </div>
      </div>

      <!-- Ordered Rotation Queue -->
      <div class="flex flex-col gap-2 pt-2 border-t border-outline-variant/60">
        <p class="text-label-md text-on-surface">
          Orden de rotación ({{ rotationModelEntries.length }} seleccionados)
        </p>
        <p v-if="rotationModelEntries.length === 0" class="text-[12px] text-warning">
          No hay modelos en tu lista; se usará el orden sugerido automáticamente.
        </p>
        <ol v-else class="flex flex-col gap-1.5">
          <li
            v-for="(entry, index) in rotationModelEntries"
            :key="entry.modelKey"
            class="flex items-center justify-between gap-2 rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-1.5 text-body-sm"
          >
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-mono text-[11px] text-on-surface-variant w-5 shrink-0">{{ index + 1 }}.</span>
              <span class="truncate text-on-surface">{{ entry.displayName }}</span>
              <span
                class="px-1.5 py-0.5 rounded-xs text-[10px] shrink-0 border"
                :class="
                  entry.guidance.isFree
                    ? 'border-tertiary/40 bg-tertiary/10 text-tertiary'
                    : 'border-secondary/40 bg-secondary/10 text-secondary'
                "
              >
                {{ entry.guidance.isFree ? 'Gratis' : entry.formattedPriceLabel }}
              </span>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                class="p-1 rounded-xs text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-30"
                :disabled="index === 0"
                aria-label="Subir prioridad"
                @click="moveRotationModel(entry.modelKey, -1)"
              >
                <span class="material-symbols-outlined text-[16px]">arrow_upward</span>
              </button>
              <button
                type="button"
                class="p-1 rounded-xs text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-30"
                :disabled="index === rotationModelEntries.length - 1"
                aria-label="Bajar prioridad"
                @click="moveRotationModel(entry.modelKey, 1)"
              >
                <span class="material-symbols-outlined text-[16px]">arrow_downward</span>
              </button>
              <button
                type="button"
                class="p-1 rounded-xs text-on-surface-variant hover:text-error hover:bg-error/10"
                aria-label="Quitar de rotación"
                @click="toggleModelInRotation(entry.modelKey)"
              >
                <span class="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          </li>
        </ol>
      </div>
    </section>

    <!-- Local Voice Reading (Web Speech API) -->
    <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="font-headline text-headline-md text-on-surface">
            Lectura en voz alta (local)
          </h2>
          <p class="mt-1 text-body-sm text-on-surface-variant">
            Usa las voces nativas de tu navegador. Funciona sin conexión a APIs externas y consume <strong>$0 créditos</strong>.
          </p>
        </div>
        <span
          class="px-2.5 py-1 rounded-full text-[11px] font-medium border shrink-0"
          :class="
            tts.isSupported.value
              ? 'border-tertiary/40 bg-tertiary/15 text-tertiary'
              : 'border-warning/40 bg-warning/10 text-warning'
          "
        >
          {{ tts.isSupported.value ? 'Disponible' : 'No soportado' }}
        </span>
      </div>

      <template v-if="tts.isSupported.value">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Voz de lectura</label>
            <select
              v-model="preferences.ttsVoiceUri"
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
            >
              <option value="">Automática (voz natural en español)</option>
              <optgroup label="Voces femeninas">
                <option
                  v-for="voice in tts.curatedFemaleVoices.value"
                  :key="voice.voiceUri"
                  :value="voice.voiceUri"
                >
                  {{ voice.displayLabel }}
                </option>
              </optgroup>
              <optgroup label="Voces masculinas">
                <option
                  v-for="voice in tts.curatedMaleVoices.value"
                  :key="voice.voiceUri"
                  :value="voice.voiceUri"
                >
                  {{ voice.displayLabel }}
                </option>
              </optgroup>
            </select>
          </div>

          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">
              Velocidad: <strong class="font-mono text-on-surface">{{ preferences.ttsRate.toFixed(2) }}x</strong>
            </label>
            <input
              v-model.number="preferences.ttsRate"
              type="range"
              min="0.75"
              max="1.35"
              step="0.05"
              class="w-full accent-primary mt-2"
            />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2">
          <button
            v-if="tts.isSpeaking.value"
            type="button"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-sm border border-error/40 text-error hover:bg-error/10 text-label-md"
            @click="tts.stop()"
          >
            <span class="material-symbols-outlined text-[18px]">stop_circle</span>
            Detener prueba
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-md text-on-surface"
            @click="tts.previewVoice(preferences.ttsVoiceUri)"
          >
            <span class="material-symbols-outlined text-[18px]">volume_up</span>
            Probar voz
          </button>
        </div>
      </template>
    </section>

    <!-- Environment Flags -->
    <section class="rounded-lg border border-outline-variant bg-surface-container p-5 flex items-center justify-between gap-4">
      <div>
        <h3 class="text-title-md text-on-surface">Almacenamiento de objetos S3 / MinIO</h3>
        <p class="text-body-sm text-on-surface-variant">
          Controlado por la variable <code class="font-mono text-[12px]">S3_ENABLED</code> del servidor.
        </p>
      </div>
      <span
        class="px-2.5 py-1 rounded-full text-[11px] font-medium border shrink-0"
        :class="
          settingsStore.isS3StorageEnabled
            ? 'border-tertiary/40 bg-tertiary/15 text-tertiary'
            : 'border-outline-variant bg-surface-container-high text-on-surface-variant'
        "
      >
        {{ settingsStore.isS3StorageEnabled ? 'Habilitado' : 'Desactivado' }}
      </span>
    </section>

    <!-- Backup JSON -->
    <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4">
      <div>
        <h2 class="font-headline text-headline-md text-on-surface">Respaldo y restauración JSON</h2>
        <p class="text-body-sm text-on-surface-variant">
          Nunca incluye <code class="font-mono text-[12px]">ai_credentials</code>, sesiones ni contraseñas. Al importar se regeneran todos los UUIDs.
        </p>
      </div>

      <label class="flex items-center gap-2 text-body-sm text-on-surface cursor-pointer">
        <input v-model="includeInvalidatedInExport" type="checkbox" class="rounded accent-primary" />
        <span>Incluir mensajes invalidados al exportar</span>
      </label>

      <div class="flex flex-wrap gap-3">
        <button
          type="button"
          class="inline-flex items-center gap-2 px-4 py-2 rounded-sm bg-secondary text-on-secondary text-label-md font-medium hover:bg-secondary/90"
          @click="handleExportFull"
        >
          <span class="material-symbols-outlined text-[18px]">download</span>
          Exportar respaldo total
        </button>

        <label class="inline-flex items-center gap-2 px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-md text-on-surface cursor-pointer">
          <span class="material-symbols-outlined text-[18px]">upload_file</span>
          {{ isImporting ? 'Importando...' : 'Importar archivo JSON' }}
          <input type="file" accept="application/json,.json" class="sr-only" @change="handleImportFile" />
        </label>
      </div>

      <div
        v-if="lastImportSummary"
        class="rounded-md border border-tertiary/30 bg-tertiary/10 p-3.5 text-body-sm text-on-surface"
      >
        <p class="font-medium text-tertiary">Importación completada ({{ lastImportSummary.exportType }})</p>
        <div class="mt-2 flex flex-wrap gap-2 font-mono text-[11px]">
          <span
            v-for="(count, key) in lastImportSummary.importedCounts"
            :key="key"
            class="px-2 py-0.5 rounded-xs bg-surface-container border border-outline-variant"
          >
            {{ key }}: {{ count }}
          </span>
        </div>
      </div>
    </section>

    <!-- Active Sessions -->
    <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-3">
      <h2 class="font-headline text-headline-md text-on-surface">Sesiones activas</h2>
      <div
        v-for="session in authStore.sessions"
        :key="session.id"
        class="rounded-md border border-outline-variant bg-surface-container-lowest p-3 flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-3 min-w-0">
          <span class="material-symbols-outlined text-[20px] text-on-surface-variant shrink-0">
            {{ /iphone|android|ipad/i.test(session.deviceLabel ?? '') ? 'smartphone' : 'laptop' }}
          </span>
          <div class="min-w-0">
            <p class="text-body-sm text-on-surface font-medium flex items-center gap-2">
              <span class="truncate">{{ session.deviceLabel || 'Sesión web' }}</span>
              <span
                v-if="session.isCurrent"
                class="px-1.5 py-0.5 rounded-xs bg-tertiary/15 text-tertiary text-[10px] shrink-0"
              >
                Sesión actual
              </span>
            </p>
            <p class="text-[11px] text-on-surface-variant">
              Iniciada el {{ new Date(session.createdAt).toLocaleDateString('es-MX') }} · Expira el {{ new Date(session.expiresAt).toLocaleDateString('es-MX') }}
            </p>
          </div>
        </div>
        <button
          v-if="!session.isCurrent"
          type="button"
          class="px-2.5 py-1 rounded-sm border border-error/40 text-error text-label-sm hover:bg-error/10 shrink-0"
          @click="handleRevokeSession(session.id)"
        >
          Revocar
        </button>
      </div>
    </section>
  </div>
</template>
