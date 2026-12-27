<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ApiClientError } from '@/api/http-client';
import { mediaApi } from '@/api/media-backup.api';
import { useCatalogStore } from '@/stores/settings-catalog.store';
import { useToastStore } from '@/stores/toast.store';
import type { GenerateImageResponse, SubjectPresentation } from '@/types/api.types';

defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
  generated: [result: GenerateImageResponse];
}>();

const catalogStore = useCatalogStore();
const toastStore = useToastStore();

const subjectPresentation = ref<SubjectPresentation>('female');
const styleKey = ref('flat_color_line_art');
const description = ref('');
const costAcknowledged = ref(false);
const isGenerating = ref(false);

const availableImageModels = computed(() => {
  const models = catalogStore.getActiveModels('openrouter');
  return models.filter((model) => model.modelKey.includes('image'));
});

const IMAGE_STYLE_LABELS_ES: Record<string, string> = {
  classic_bw_manga: 'Manga clásico en blanco y negro',
  flat_color_line_art: 'Arte lineal con colores planos',
  vibrant_cartoon: 'Ilustración cartoon vibrante',
};

function getStyleLabel(styleKey: string, fallbackDisplayName: string): string {
  return IMAGE_STYLE_LABELS_ES[styleKey] ?? fallbackDisplayName;
}

const selectedModelKey = ref('image-gen-default');

async function handleGenerate(): Promise<void> {
  if (!costAcknowledged.value) {
    toastStore.warning('Debes confirmar el aviso de costos antes de generar la imagen.');
    return;
  }

  isGenerating.value = true;
  try {
    const modelKey = availableImageModels.value[0]?.modelKey ?? selectedModelKey.value;
    const response = await mediaApi.generateImage({
      provider: 'openrouter',
      modelKey,
      costAcknowledged: true,
      subjectPresentation: subjectPresentation.value,
      styleKey: styleKey.value,
      description: description.value.trim() || null,
    });
    toastStore.success('Avatar generado y guardado correctamente.');
    emit('generated', response);
    emit('close');
  } catch (error) {
    toastStore.error(error instanceof ApiClientError ? error.message : 'No se pudo generar la imagen.');
  } finally {
    isGenerating.value = false;
  }
}

onMounted(() => {
  void catalogStore.loadCatalog();
});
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
        <div class="modal-surface w-full max-w-lg rounded-lg border border-outline-variant bg-surface-container shadow-2xl overflow-hidden">
        <header class="px-5 py-4 border-b border-outline-variant flex items-center justify-between">
          <h3 class="font-headline text-headline-md text-on-surface">Generar avatar con IA</h3>
          <button type="button" class="text-on-surface-variant hover:text-on-surface" @click="emit('close')">
            <span class="material-symbols-outlined">close</span>
          </button>
        </header>

        <div class="p-5 flex flex-col gap-4">
          <!-- Cost Warning Banner (Required by RF-13) -->
          <div class="rounded-md border border-warning/40 bg-warning/10 p-3.5 text-body-sm text-on-surface">
            <div class="flex items-start gap-2.5">
              <span class="material-symbols-outlined text-warning text-[20px] shrink-0 mt-0.5">payments</span>
              <div>
                <p class="font-semibold text-warning">Advertencia de costo BYOK</p>
                <p class="mt-1 text-on-surface-variant leading-relaxed">
                  La generación de imágenes se descuenta directamente de tu API key de OpenRouter y su costo suele ser mayor al de los mensajes de texto.
                </p>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-label-md text-on-surface-variant mb-1">Género</label>
              <select
                v-model="subjectPresentation"
                class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
              >
                <option value="female">Mujer</option>
                <option value="male">Hombre</option>
              </select>
            </div>
            <div>
              <label class="block text-label-md text-on-surface-variant mb-1">Estilo artístico</label>
              <select
                v-model="styleKey"
                class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
              >
                <option v-for="style in catalogStore.imageStyles" :key="style.styleKey" :value="style.styleKey">
                  {{ getStyleLabel(style.styleKey, style.displayName) }}
                </option>
              </select>
            </div>
          </div>

          <div>
            <label class="block text-label-md text-on-surface-variant mb-1">Descripción visual (opcional)</label>
            <textarea
              v-model="description"
              rows="3"
              placeholder="Armadura ligera de cuero oscuro, ojos plateados, luz de antorcha..."
              class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
            />
          </div>

          <label class="flex items-start gap-2.5 cursor-pointer text-body-sm text-on-surface">
            <input
              v-model="costAcknowledged"
              type="checkbox"
              class="mt-0.5 rounded accent-primary"
            />
            <span>Entiendo que este cargo se descontará de mi propia API key de OpenRouter.</span>
          </label>
        </div>

        <footer class="px-5 py-3.5 border-t border-outline-variant flex items-center justify-end gap-2.5 bg-surface-container-lowest">
          <button
            type="button"
            class="px-4 py-2 rounded-sm border border-outline-variant bg-surface-container-high text-label-lg text-on-surface"
            @click="emit('close')"
          >
            Cancelar
          </button>
          <button
            type="button"
            class="px-4 py-2 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-medium disabled:opacity-50"
            :disabled="!costAcknowledged || isGenerating"
            @click="handleGenerate"
          >
            {{ isGenerating ? 'Generando...' : 'Confirmar y generar' }}
          </button>
        </footer>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>
