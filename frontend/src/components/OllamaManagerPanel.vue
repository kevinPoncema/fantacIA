<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ApiClientError } from '@/api/http-client';
import { aiApi } from '@/api/settings-ai.api';
import { useCatalogStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import type {
  OllamaInstalledModel,
  OllamaPullProgressEvent,
} from '@/types/api.types';
import ConfirmModal from './ConfirmModal.vue';

const props = defineProps<{
  preferredModel: string;
}>();

const emit = defineEmits<{
  'update:preferredModel': [modelKey: string];
  savePreference: [];
}>();

const RECOMMENDED_LOCAL_MODELS = [
  { tag: 'qwen2.5:1.5b', label: 'Qwen 2.5 1.5B', hint: 'Muy rápido · ~1.0 GB' },
  { tag: 'qwen2.5:3b', label: 'Qwen 2.5 3B', hint: 'Equilibrado CPU · ~1.9 GB' },
  { tag: 'llama3.2:3b', label: 'Llama 3.2 3B', hint: 'Ligero · ~2.0 GB' },
  { tag: 'gemma3:4b', label: 'Gemma 3 4B', hint: 'Buen español · ~3.3 GB' },
] as const;

const PULL_STATUS_LABELS: Readonly<Record<string, string>> = {
  'pulling manifest': 'Obteniendo manifiesto...',
  'verifying sha256 digest': 'Verificando integridad...',
  'writing manifest': 'Guardando manifiesto...',
  'removing any unused layers': 'Limpiando capas sin usar...',
  success: 'Descarga completada',
};

const catalogStore = useCatalogStore();
const toastStore = useToastStore();

const isReachable = ref<boolean | null>(null);
const isLoadingModels = ref(false);
const installedModels = ref<OllamaInstalledModel[]>([]);
const modelToPull = ref('');
const isPulling = ref(false);
const pullProgress = ref<OllamaPullProgressEvent | null>(null);
const pullErrorMessage = ref<string | null>(null);
const busyModelName = ref<string | null>(null);
const modelPendingDelete = ref<string | null>(null);

let pullAbortController: AbortController | null = null;

const hasInstalledModels = computed(() => installedModels.value.length > 0);
const loadedModelsCount = computed(
  () => installedModels.value.filter((entry) => entry.isLoaded).length,
);

const translatedPullStatus = computed(() => {
  const rawStatus = pullProgress.value?.status ?? '';
  if (PULL_STATUS_LABELS[rawStatus]) return PULL_STATUS_LABELS[rawStatus];
  if (rawStatus.startsWith('pulling ')) return 'Descargando capas del modelo...';
  return rawStatus || 'Preparando descarga...';
});

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GB`;
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function refreshOllamaModels(showToastOnResult = false): Promise<void> {
  isLoadingModels.value = true;
  try {
    const response = await aiApi.listInstalledOllamaModels();
    isReachable.value = response.isReachable;
    installedModels.value = response.models;

    if (
      response.models.length > 0 &&
      !response.models.some((entry) => entry.modelName === props.preferredModel)
    ) {
      emit('update:preferredModel', response.models[0]!.modelName);
    }

    if (showToastOnResult) {
      toastStore.success(
        response.isReachable
          ? `Ollama en línea (${response.models.length} ${response.models.length === 1 ? 'modelo' : 'modelos'}).`
          : 'No fue posible conectar con Ollama.',
      );
    }
  } catch (error) {
    isReachable.value = false;
    installedModels.value = [];
    if (showToastOnResult) {
      toastStore.error(
        error instanceof ApiClientError
          ? error.message
          : 'Error al consultar Ollama.',
      );
    }
  } finally {
    isLoadingModels.value = false;
  }
}

async function handlePullModel(targetName?: string): Promise<void> {
  const cleanName = (targetName ?? modelToPull.value).trim();
  if (!cleanName || isPulling.value) return;

  modelToPull.value = cleanName;
  pullErrorMessage.value = null;
  pullProgress.value = {
    status: 'pulling manifest',
    digest: null,
    totalBytes: null,
    completedBytes: null,
    percent: null,
    isDone: false,
  };
  isPulling.value = true;
  pullAbortController = new AbortController();

  try {
    await aiApi.pullOllamaModelStream(cleanName, pullAbortController.signal, {
      onProgress(event) {
        pullProgress.value = event;
      },
      onDone(event) {
        pullProgress.value = event;
      },
      onError(error) {
        pullErrorMessage.value = error.message;
      },
    });

    if (pullAbortController?.signal.aborted) {
      toastStore.info('Descarga cancelada.');
      return;
    }

    if (!pullErrorMessage.value) {
      toastStore.success(`Modelo ${cleanName} descargado correctamente.`);
      modelToPull.value = '';
      await Promise.all([
        refreshOllamaModels(false),
        catalogStore.loadCatalog(true).catch(() => {}),
      ]);
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      toastStore.info('Descarga cancelada.');
      return;
    }
    pullErrorMessage.value =
      error instanceof ApiClientError
        ? error.message
        : 'No se pudo descargar el modelo.';
  } finally {
    isPulling.value = false;
    pullAbortController = null;
  }
}

function handleCancelPull(): void {
  pullAbortController?.abort();
}

async function handleUnloadModel(modelName: string): Promise<void> {
  busyModelName.value = modelName;
  try {
    await aiApi.unloadOllamaModel(modelName);
    toastStore.success(`Memoria liberada para ${modelName}.`);
    await refreshOllamaModels(false);
  } catch (error) {
    toastStore.error(
      error instanceof ApiClientError
        ? error.message
        : 'No se pudo liberar el modelo.',
    );
  } finally {
    busyModelName.value = null;
  }
}

async function confirmDeleteModel(): Promise<void> {
  const target = modelPendingDelete.value;
  modelPendingDelete.value = null;
  if (!target) return;

  busyModelName.value = target;
  try {
    await aiApi.deleteOllamaModel(target);
    toastStore.success(`Modelo ${target} eliminado.`);
    await Promise.all([
      refreshOllamaModels(false),
      catalogStore.loadCatalog(true).catch(() => {}),
    ]);
  } catch (error) {
    toastStore.error(
      error instanceof ApiClientError
        ? error.message
        : 'No se pudo eliminar el modelo.',
    );
  } finally {
    busyModelName.value = null;
  }
}

onMounted(() => {
  void refreshOllamaModels(false);
});

onBeforeUnmount(() => {
  pullAbortController?.abort();
});
</script>

<template>
  <section class="rounded-lg border border-outline-variant bg-surface-container p-5 sm:p-6 flex flex-col gap-4">
    <!-- Header -->
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="font-headline text-headline-md text-on-surface flex items-center gap-2">
          Ollama (Local)
          <span
            class="px-2 py-0.5 rounded-full text-[11px] font-sans font-medium border"
            :class="
              isReachable === true
                ? 'border-tertiary/40 bg-tertiary/15 text-tertiary'
                : isReachable === false
                  ? 'border-warning/40 bg-warning/10 text-warning'
                  : 'border-outline-variant bg-surface-container-high text-on-surface-variant'
            "
          >
            {{
              isReachable === true
                ? `En línea · ${installedModels.length} ${installedModels.length === 1 ? 'modelo' : 'modelos'}`
                : isReachable === false
                  ? 'Desconectado'
                  : 'Comprobando...'
            }}
          </span>
        </h2>
        <p class="mt-0.5 text-body-sm text-on-surface-variant">
          Gestiona modelos locales descargando, liberando RAM o eliminándolos sin API key ni costo por token.
        </p>
      </div>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-sm text-on-surface disabled:opacity-50"
        :disabled="isLoadingModels"
        @click="refreshOllamaModels(true)"
      >
        <span class="material-symbols-outlined text-[16px]" :class="isLoadingModels ? 'animate-spin' : ''">
          refresh
        </span>
        {{ isLoadingModels ? 'Comprobando...' : 'Actualizar' }}
      </button>
    </div>

    <!-- Offline hint -->
    <div
      v-if="isReachable === false"
      class="rounded-md border border-warning/35 bg-warning/10 p-3.5 text-body-sm text-on-surface-variant flex flex-col gap-1"
    >
      <p class="font-medium text-warning flex items-center gap-1.5">
        <span class="material-symbols-outlined text-[17px]">cloud_off</span>
        No se detectó un servidor Ollama accesible desde el backend.
      </p>
      <p>
        Inicia Ollama en tu equipo o en Docker escuchando en el puerto <code class="font-mono text-[12px]">11434</code> y pulsa <strong>Actualizar</strong>. Mientras esté desconectado, Ollama permanecerá oculto en los selectores de chat.
      </p>
    </div>

    <template v-if="isReachable === true">
      <!-- Download new model -->
      <div class="rounded-md border border-outline-variant bg-surface-container-lowest p-4 flex flex-col gap-3">
        <p class="text-label-md text-on-surface font-medium">Descargar modelo nuevo</p>
        <form class="flex flex-col sm:flex-row gap-2" @submit.prevent="handlePullModel()">
          <input
            v-model="modelToPull"
            type="text"
            placeholder="Ej. qwen2.5:3b, llama3.2:3b, gemma3:4b..."
            :disabled="isPulling"
            class="flex-1 rounded-sm border border-outline-variant bg-surface-container px-3 py-2 font-mono text-body-sm text-on-surface disabled:opacity-50"
          />
          <button
            v-if="!isPulling"
            type="submit"
            :disabled="!modelToPull.trim()"
            class="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-sm bg-secondary hover:bg-secondary/90 text-on-secondary text-label-md font-medium disabled:opacity-40"
          >
            <span class="material-symbols-outlined text-[18px]">download</span>
            Descargar
          </button>
          <button
            v-else
            type="button"
            class="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-sm border border-error/40 bg-error/10 text-error hover:bg-error/20 text-label-md font-medium"
            @click="handleCancelPull"
          >
            <span class="material-symbols-outlined text-[18px]">stop_circle</span>
            Cancelar
          </button>
        </form>

        <!-- Recommended CPU-friendly presets -->
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="preset in RECOMMENDED_LOCAL_MODELS"
            :key="preset.tag"
            type="button"
            :disabled="isPulling"
            class="px-2.5 py-1 rounded-xs border border-outline-variant bg-surface-container hover:border-secondary/60 text-[11px] text-on-surface-variant hover:text-on-surface disabled:opacity-40 transition-colors"
            :title="preset.hint"
            @click="modelToPull = preset.tag"
          >
            {{ preset.label }} <span class="font-mono opacity-70">({{ preset.tag }})</span>
          </button>
        </div>

        <!-- Live Pull Progress -->
        <div v-if="isPulling && pullProgress" class="flex flex-col gap-1.5 pt-1">
          <div class="flex items-center justify-between text-[12px] text-on-surface-variant">
            <span>{{ translatedPullStatus }}</span>
            <span class="font-mono tabular-nums">
              <template v-if="pullProgress.percent !== null">{{ pullProgress.percent }}%</template>
              <template v-if="pullProgress.completedBytes !== null && pullProgress.totalBytes !== null">
                · {{ formatBytes(pullProgress.completedBytes) }} / {{ formatBytes(pullProgress.totalBytes) }}
              </template>
            </span>
          </div>
          <div class="h-2 w-full rounded-full bg-surface-container overflow-hidden border border-outline-variant">
            <div
              class="h-full bg-secondary transition-all duration-150"
              :class="pullProgress.percent === null ? 'animate-pulse w-1/3' : ''"
              :style="pullProgress.percent !== null ? { width: `${pullProgress.percent}%` } : undefined"
            />
          </div>
        </div>

        <p v-if="pullErrorMessage" class="text-body-sm text-error flex items-center gap-1.5">
          <span class="material-symbols-outlined text-[16px]">error</span>
          {{ pullErrorMessage }}
        </p>
      </div>

      <!-- Installed Models List -->
      <div class="flex flex-col gap-2.5">
        <div class="flex items-center justify-between">
          <p class="text-label-md text-on-surface font-medium">Modelos instalados</p>
          <span v-if="loadedModelsCount > 0" class="text-[11px] text-tertiary font-mono">
            {{ loadedModelsCount }} en memoria RAM
          </span>
        </div>

        <div
          v-if="!hasInstalledModels"
          class="rounded-md border border-dashed border-outline-variant bg-surface-container-lowest p-5 text-center text-body-sm text-on-surface-variant"
        >
          No hay modelos instalados todavía. Elige un preset o escribe un nombre arriba para descargarlo.
        </div>

        <div v-else class="flex flex-col gap-2">
          <article
            v-for="model in installedModels"
            :key="model.modelName"
            class="rounded-md border border-outline-variant bg-surface-container-lowest p-3.5 flex flex-wrap items-center justify-between gap-3"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <p class="font-mono text-body-sm font-medium text-on-surface truncate">
                  {{ model.modelName }}
                </p>
                <span
                  v-if="model.isLoaded"
                  class="px-1.5 py-0.5 rounded-xs border border-tertiary/40 bg-tertiary/15 text-tertiary text-[10px] font-medium"
                >
                  En memoria
                </span>
              </div>
              <p class="mt-0.5 text-[11px] text-on-surface-variant font-mono">
                {{ formatBytes(model.sizeBytes) }}
                <template v-if="model.parameterSize"> · {{ model.parameterSize }}</template>
                <template v-if="model.quantizationLevel"> · {{ model.quantizationLevel }}</template>
                <template v-if="model.family"> · {{ model.family }}</template>
              </p>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button
                v-if="model.isLoaded"
                type="button"
                class="px-2.5 py-1.5 rounded-sm border border-outline-variant bg-surface-container hover:bg-surface-container-high text-label-sm text-on-surface disabled:opacity-50"
                :disabled="busyModelName === model.modelName"
                @click="handleUnloadModel(model.modelName)"
              >
                Liberar RAM
              </button>
              <button
                type="button"
                class="p-1.5 rounded-sm border border-error/30 text-error hover:bg-error/10 disabled:opacity-50"
                title="Eliminar modelo local"
                aria-label="Eliminar modelo local"
                :disabled="busyModelName === model.modelName"
                @click="modelPendingDelete = model.modelName"
              >
                <span class="material-symbols-outlined text-[18px]">delete</span>
              </button>
            </div>
          </article>
        </div>
      </div>

      <!-- Preferred local model -->
      <div v-if="hasInstalledModels" class="flex flex-col sm:flex-row gap-3 sm:items-end pt-1 border-t border-outline-variant/60">
        <div class="flex-1">
          <label class="block text-label-md text-on-surface-variant mb-1">Modelo local preferido</label>
          <select
            :value="preferredModel"
            class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
            @change="emit('update:preferredModel', ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="model in installedModels" :key="model.modelName" :value="model.modelName">
              {{ model.modelName }}
            </option>
          </select>
        </div>
        <button
          type="button"
          class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high hover:bg-surface-bright text-label-md text-on-surface"
          @click="emit('savePreference')"
        >
          Guardar preferencia
        </button>
      </div>
    </template>

    <ConfirmModal
      :open="modelPendingDelete !== null"
      title="Eliminar modelo de Ollama"
      :message="`¿Eliminar '${modelPendingDelete}' del almacenamiento local de Ollama? Podrás descargarlo nuevamente cuando lo necesites.`"
      confirm-label="Eliminar"
      tone="danger"
      @cancel="modelPendingDelete = null"
      @confirm="confirmDeleteModel"
    />
  </section>
</template>
