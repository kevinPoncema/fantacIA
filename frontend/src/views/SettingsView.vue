<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ApiClientError } from '@/api/http-client';
import { backupApi } from '@/api/media-backup.api';
import {
  enrichModelsForProvider,
  sortEnrichedModels,
} from '@/composables/useModelMetadata';
import { useAuthStore } from '@/stores/auth.store';
import { useCatalogStore, useSettingsStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import type { BackupImportResponse } from '@/types/api.types';

const authStore = useAuthStore();
const settingsStore = useSettingsStore();
const catalogStore = useCatalogStore();
const toastStore = useToastStore();

const profileUsername = ref('');
const profileAvatarUrl = ref('');
const isSavingProfile = ref(false);

const openrouterKeyDraft = ref('');
const openrouterPreferredModel = ref('mimo-v2-6-flash');
const ollamaPreferredModel = ref('qwen-9b-local');
const isSavingOpenRouter = ref(false);
const isCheckingOllama = ref(false);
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
const ollamaModels = computed(() =>
  enrichModelsForProvider('ollama', catalogStore.getActiveModels('ollama')),
);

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

async function handleCheckOllama(): Promise<void> {
  isCheckingOllama.value = true;
  try {
    const health = await catalogStore.checkOllamaHealth();
    toastStore[health.isReachable ? 'success' : 'warning'](
      health.isReachable
        ? `Ollama disponible (${health.installedModelIds.length} modelos detectados).`
        : 'Ollama local no responde en este momento.',
    );
  } catch {
    toastStore.error('Error al verificar Ollama.');
  } finally {
    isCheckingOllama.value = false;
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

    <!-- Ollama Card (shown only when Ollama is active with installed models) -->
    <section
      v-if="ollamaModels.length > 0"
      class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4"
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="font-headline text-headline-md text-on-surface">Ollama (Local)</h2>
          <p class="text-body-sm text-on-surface-variant">Inferencia privada en tu equipo sin clave ni costo por token.</p>
        </div>
        <button
          type="button"
          class="px-3 py-1.5 rounded-sm border border-outline-variant bg-surface-container-high text-label-sm text-on-surface hover:bg-surface-bright shrink-0"
          :disabled="isCheckingOllama"
          @click="handleCheckOllama"
        >
          {{ isCheckingOllama ? 'Comprobando...' : 'Verificar estado' }}
        </button>
      </div>

      <div
        v-if="catalogStore.ollamaHealth"
        class="rounded-sm border px-3 py-2 text-body-sm"
        :class="
          catalogStore.ollamaHealth.isReachable
            ? 'border-tertiary/30 bg-tertiary/10 text-tertiary'
            : 'border-warning/30 bg-warning/10 text-warning'
        "
      >
        {{
          catalogStore.ollamaHealth.isReachable
            ? `En línea · Modelos: ${catalogStore.ollamaHealth.installedModelIds.join(', ') || 'ninguno'}`
            : 'No accesible desde el servidor backend.'
        }}
      </div>

      <div class="flex flex-col sm:flex-row gap-3 sm:items-end">
        <div class="flex-1">
          <label class="block text-label-md text-on-surface-variant mb-1">Modelo local preferido</label>
          <select
            v-model="ollamaPreferredModel"
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
          >
            <option v-for="model in ollamaModels" :key="model.modelKey" :value="model.modelKey">
              {{ model.displayName }}
            </option>
          </select>
        </div>
        <button
          type="button"
          class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-md text-on-surface"
          @click="handleSaveOllama"
        >
          Guardar preferencia
        </button>
      </div>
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
        <div class="min-w-0">
          <p class="text-body-sm text-on-surface font-medium flex items-center gap-2">
            <span class="font-mono text-[12px] truncate">{{ session.id.slice(0, 8) }}...</span>
            <span
              v-if="session.isCurrent"
              class="px-1.5 py-0.5 rounded-xs bg-tertiary/15 text-tertiary text-[10px]"
            >
              Actual
            </span>
          </p>
          <p class="text-[11px] text-on-surface-variant">
            Expira el {{ new Date(session.expiresAt).toLocaleDateString('es-MX') }}
          </p>
        </div>
        <button
          v-if="!session.isCurrent"
          type="button"
          class="px-2.5 py-1 rounded-sm border border-error/40 text-error text-label-sm hover:bg-error/10"
          @click="handleRevokeSession(session.id)"
        >
          Revocar
        </button>
      </div>
    </section>
  </div>
</template>
