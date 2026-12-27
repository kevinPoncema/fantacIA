<script lang="ts">
import { apiFetchAuthenticatedBlobUrl } from '@/api/http-client';

interface CachedBlobEntry {
  objectUrl: string;
  refCount: number;
}

const MAX_CACHED_AVATAR_BLOBS = 80;
const authenticatedBlobCache = new Map<string, CachedBlobEntry>();
const pendingBlobFetches = new Map<string, Promise<string>>();

async function acquireAuthenticatedAvatarBlobUrl(rawSrc: string): Promise<string> {
  const existingEntry = authenticatedBlobCache.get(rawSrc);
  if (existingEntry) {
    existingEntry.refCount += 1;
    return existingEntry.objectUrl;
  }

  let pendingFetch = pendingBlobFetches.get(rawSrc);
  if (!pendingFetch) {
    pendingFetch = apiFetchAuthenticatedBlobUrl(rawSrc).finally(() => {
      pendingBlobFetches.delete(rawSrc);
    });
    pendingBlobFetches.set(rawSrc, pendingFetch);
  }

  const objectUrl = await pendingFetch;
  const cachedAfterFetch = authenticatedBlobCache.get(rawSrc);
  if (cachedAfterFetch) {
    cachedAfterFetch.refCount += 1;
    return cachedAfterFetch.objectUrl;
  }

  evictUnusedBlobsIfNeeded();
  authenticatedBlobCache.set(rawSrc, { objectUrl, refCount: 1 });
  return objectUrl;
}

function releaseAuthenticatedAvatarBlobUrl(rawSrc: string): void {
  const entry = authenticatedBlobCache.get(rawSrc);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  if (authenticatedBlobCache.size > MAX_CACHED_AVATAR_BLOBS && entry.refCount === 0) {
    URL.revokeObjectURL(entry.objectUrl);
    authenticatedBlobCache.delete(rawSrc);
  }
}

function evictUnusedBlobsIfNeeded(): void {
  if (authenticatedBlobCache.size < MAX_CACHED_AVATAR_BLOBS) return;
  for (const [cacheKey, entry] of authenticatedBlobCache.entries()) {
    if (entry.refCount === 0) {
      URL.revokeObjectURL(entry.objectUrl);
      authenticatedBlobCache.delete(cacheKey);
    }
    if (authenticatedBlobCache.size < MAX_CACHED_AVATAR_BLOBS) {
      break;
    }
  }
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';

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
let acquiredCacheKey: string | null = null;
let loadGeneration = 0;

function releaseAcquiredBlob(): void {
  if (acquiredCacheKey) {
    releaseAuthenticatedAvatarBlobUrl(acquiredCacheKey);
    acquiredCacheKey = null;
  }
}

async function resolveAvatarSource(rawSrc: string | null | undefined): Promise<void> {
  const currentGeneration = ++loadGeneration;
  hasLoadError.value = false;
  releaseAcquiredBlob();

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
    const blobUrl = await acquireAuthenticatedAvatarBlobUrl(rawSrc);
    if (currentGeneration !== loadGeneration) {
      releaseAuthenticatedAvatarBlobUrl(rawSrc);
      return;
    }
    acquiredCacheKey = rawSrc;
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
  releaseAcquiredBlob();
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
