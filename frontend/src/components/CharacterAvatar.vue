<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { apiFetchAuthenticatedBlobUrl } from '@/api/http-client';

const props = withDefaults(
  defineProps<{
    src?: string | null;
    name: string;
    size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
    shape?: 'circle' | 'rounded';
    accent?: 'primary' | 'secondary' | 'neutral';
  }>(),
  {
    src: null,
    size: 'md',
    shape: 'rounded',
    accent: 'neutral',
  },
);

const hasLoadError = ref(false);
const resolvedSrc = ref<string | null>(null);
let allocatedBlobUrl: string | null = null;
let loadGeneration = 0;

function revokeAllocatedBlobUrl(): void {
  if (allocatedBlobUrl) {
    URL.revokeObjectURL(allocatedBlobUrl);
    allocatedBlobUrl = null;
  }
}

async function resolveAvatarSource(rawSrc: string | null | undefined): Promise<void> {
  const currentGeneration = ++loadGeneration;
  hasLoadError.value = false;
  revokeAllocatedBlobUrl();

  if (!rawSrc) {
    resolvedSrc.value = null;
    return;
  }

  if (!rawSrc.startsWith('/api/media/object')) {
    resolvedSrc.value = rawSrc;
    return;
  }

  resolvedSrc.value = null;
  try {
    const blobUrl = await apiFetchAuthenticatedBlobUrl(rawSrc);
    if (currentGeneration !== loadGeneration) {
      URL.revokeObjectURL(blobUrl);
      return;
    }
    allocatedBlobUrl = blobUrl;
    resolvedSrc.value = blobUrl;
  } catch {
    if (currentGeneration === loadGeneration) {
      hasLoadError.value = true;
    }
  }
}

watch(
  () => props.src,
  (nextSrc) => {
    void resolveAvatarSource(nextSrc);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  loadGeneration++;
  revokeAllocatedBlobUrl();
});

const initials = computed(() => {
  const words = props.name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`.toUpperCase();
});

const SIZE_CLASSES: Record<NonNullable<typeof props.size>, string> = {
  xs: 'w-7 h-7 text-[10px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-24 h-24 text-2xl',
};

const RING_CLASSES: Record<NonNullable<typeof props.accent>, string> = {
  primary: 'ring-1 ring-primary/40',
  secondary: 'ring-1 ring-secondary/40',
  neutral: 'ring-1 ring-outline-variant',
};
</script>

<template>
  <div
    class="relative shrink-0 overflow-hidden bg-surface-container-high flex items-center justify-center font-headline font-semibold text-on-surface select-none"
    :class="[
      SIZE_CLASSES[size],
      shape === 'circle' ? 'rounded-full' : 'rounded-md',
      RING_CLASSES[accent],
    ]"
  >
    <img
      v-if="resolvedSrc && !hasLoadError"
      :src="resolvedSrc"
      :alt="name"
      class="w-full h-full object-cover"
      loading="lazy"
      referrerpolicy="no-referrer"
      @error="hasLoadError = true"
    />
    <span
      v-else
      class="bg-gradient-to-br from-surface-bright to-surface-container-lowest w-full h-full flex items-center justify-center text-on-surface-variant"
    >
      {{ initials }}
    </span>
  </div>
</template>
