<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth.store';
import { useSettingsStore } from '@/stores/settings-catalog.store';

interface NavEntry {
  label: string;
  shortLabel: string;
  to: string;
  icon: string;
  matchPrefixes: string[];
}

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const settingsStore = useSettingsStore();

const isSidebarCollapsed = ref(false);

const NAV_ITEMS: readonly NavEntry[] = [
  {
    label: 'Explorar catálogo',
    shortLabel: 'Explorar',
    to: '/explore',
    icon: 'explore',
    matchPrefixes: ['/explore', '/characters'],
  },
  {
    label: 'Bandeja de partidas',
    shortLabel: 'Partidas',
    to: '/chats',
    icon: 'forum',
    matchPrefixes: ['/chats'],
  },
  {
    label: 'Nueva partida',
    shortLabel: 'Crear',
    to: '/chats/new',
    icon: 'add_circle',
    matchPrefixes: ['/chats/new'],
  },
  {
    label: 'Mis Personas',
    shortLabel: 'Personas',
    to: '/personas',
    icon: 'badge',
    matchPrefixes: ['/personas'],
  },
  {
    label: 'Ajustes BYOK',
    shortLabel: 'Ajustes',
    to: '/settings',
    icon: 'key',
    matchPrefixes: ['/settings'],
  },
];

const hasActiveRemoteKey = computed(() => {
  const openrouter = settingsStore.findCredential('openrouter');
  return Boolean(openrouter?.hasApiKey && openrouter.isActive);
});

const shouldHideMobileNav = computed(() => Boolean(route.meta.hideMobileNav));
const isFullHeightView = computed(() => Boolean(route.meta.fullHeight));

function isNavItemActive(item: NavEntry): boolean {
  if (item.to === '/chats/new') {
    return route.path === '/chats/new';
  }
  if (item.to === '/chats') {
    return route.path.startsWith('/chats') && route.path !== '/chats/new';
  }
  return item.matchPrefixes.some((prefix) => route.path.startsWith(prefix));
}

async function handleLogout(): Promise<void> {
  await authStore.logout();
  await router.push('/auth');
}

watch(
  () => authStore.isAuthenticated,
  (isAuth) => {
    if (isAuth) {
      void settingsStore.loadSettings().catch(() => {});
    }
  },
  { immediate: true },
);
watch(
  isFullHeightView,
  (isFullHeight) => {
    document.documentElement.classList.toggle('is-full-height-view', isFullHeight);
    document.body.classList.toggle('is-full-height-view', isFullHeight);
    if (isFullHeight) {
      window.scrollTo(0, 0);
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  document.documentElement.classList.remove('is-full-height-view');
  document.body.classList.remove('is-full-height-view');
});
</script>

<template>
  <div
    class="bg-background text-on-background flex"
    :class="isFullHeightView ? 'fixed inset-0 w-full h-[100dvh] overflow-hidden overscroll-none' : 'min-h-screen'"
  >
    <!-- Desktop Fixed Sidebar -->
    <aside
      class="hidden lg:flex flex-col shrink-0 bg-surface-container-lowest border-r border-outline-variant transition-all duration-200 sticky top-0 h-screen"
      :class="isSidebarCollapsed ? 'w-[76px]' : 'w-[252px]'"
    >
      <!-- Brand -->
      <div class="h-16 px-4 flex items-center justify-between border-b border-outline-variant">
        <RouterLink to="/chats" class="flex items-center gap-2.5 min-w-0">
          <div class="w-9 h-9 rounded-md bg-gradient-to-br from-primary to-primary-container flex items-center justify-center shrink-0 shadow-lg shadow-primary-container/20">
            <span class="material-symbols-outlined is-filled text-white text-[20px]">auto_stories</span>
          </div>
          <div v-if="!isSidebarCollapsed" class="min-w-0">
            <p class="font-headline font-bold text-[16px] leading-tight text-on-surface truncate">
              fantacIA
            </p>
            <p class="text-[11px] text-on-surface-variant truncate">Crónica Arcana</p>
          </div>
        </RouterLink>

        <button
          type="button"
          class="p-1.5 rounded-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors"
          :title="isSidebarCollapsed ? 'Expandir menú' : 'Contraer menú'"
          @click="isSidebarCollapsed = !isSidebarCollapsed"
        >
          <span class="material-symbols-outlined text-[18px]">
            {{ isSidebarCollapsed ? 'chevron_right' : 'chevron_left' }}
          </span>
        </button>
      </div>

      <!-- Navigation -->
      <nav class="flex-1 p-3 flex flex-col gap-1 overflow-y-auto" aria-label="Navegación principal">
        <RouterLink
          v-for="item in NAV_ITEMS"
          :key="item.to"
          :to="item.to"
          class="flex items-center gap-3 px-3 py-2.5 rounded-md text-label-lg transition-colors duration-state-change"
          :class="
            isNavItemActive(item)
              ? 'bg-surface-container-high text-on-surface border border-outline-variant shadow-sm'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container border border-transparent'
          "
          :title="isSidebarCollapsed ? item.label : undefined"
        >
          <span
            class="material-symbols-outlined text-[20px] shrink-0"
            :class="isNavItemActive(item) ? 'text-primary is-filled' : ''"
          >
            {{ item.icon }}
          </span>
          <span v-if="!isSidebarCollapsed" class="truncate">{{ item.label }}</span>
        </RouterLink>
      </nav>

      <!-- BYOK Status + User -->
      <div class="p-3 border-t border-outline-variant flex flex-col gap-2.5">
        <RouterLink
          to="/settings"
          class="flex items-center gap-2.5 px-3 py-2 rounded-md border text-body-sm transition-colors"
          :class="
            hasActiveRemoteKey
              ? 'border-tertiary/30 bg-tertiary/10 text-tertiary hover:bg-tertiary/15'
              : 'border-secondary/30 bg-secondary/10 text-secondary hover:bg-secondary/15'
          "
          :title="hasActiveRemoteKey ? 'API key de OpenRouter conectada' : 'Configura tu clave BYOK o usa Ollama'"
        >
          <span class="w-2 h-2 rounded-full shrink-0" :class="hasActiveRemoteKey ? 'bg-tertiary' : 'bg-secondary'" />
          <span v-if="!isSidebarCollapsed" class="truncate font-medium">
            {{ hasActiveRemoteKey ? 'BYOK Conectada' : 'Configurar BYOK' }}
          </span>
        </RouterLink>

        <div class="flex items-center gap-2.5 px-2 py-1.5">
          <div class="w-8 h-8 rounded-full bg-surface-container-high border border-outline-variant flex items-center justify-center shrink-0 font-headline font-semibold text-xs text-primary">
            {{ (authStore.user?.username ?? 'U').slice(0, 2).toUpperCase() }}
          </div>
          <div v-if="!isSidebarCollapsed" class="flex-1 min-w-0">
            <p class="text-title-sm text-on-surface truncate">{{ authStore.user?.username }}</p>
            <p class="text-[11px] text-on-surface-variant truncate">{{ authStore.user?.email }}</p>
          </div>
          <button
            v-if="!isSidebarCollapsed"
            type="button"
            class="p-1.5 rounded-sm text-on-surface-variant hover:text-error hover:bg-error/10 transition-colors"
            title="Cerrar sesión"
            @click="handleLogout"
          >
            <span class="material-symbols-outlined text-[18px]">logout</span>
          </button>
        </div>
      </div>
    </aside>

    <!-- Main Content -->
    <div
      class="flex-1 min-w-0 min-h-0 flex flex-col"
      :class="isFullHeightView ? 'h-full overflow-hidden' : 'min-h-screen'"
    >
      <main
        class="flex-1 min-w-0 min-h-0"
        :class="[
          isFullHeightView ? 'h-full overflow-hidden' : '',
          !shouldHideMobileNav ? 'pb-20 lg:pb-0' : '',
        ]"
      >
        <slot />
      </main>
    </div>

    <!-- Mobile Fixed Bottom Navigation Bar -->
    <nav
      v-if="!shouldHideMobileNav"
      class="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-surface-container-lowest/95 backdrop-blur-md border-t border-outline-variant safe-area-bottom"
      aria-label="Navegación móvil"
    >
      <div class="grid grid-cols-5 h-16">
        <RouterLink
          v-for="item in NAV_ITEMS"
          :key="item.to"
          :to="item.to"
          class="flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors"
          :class="isNavItemActive(item) ? 'text-primary' : 'text-on-surface-variant'"
        >
          <span
            class="material-symbols-outlined text-[22px]"
            :class="isNavItemActive(item) ? 'is-filled' : ''"
          >
            {{ item.icon }}
          </span>
          <span class="text-[10px] font-medium leading-tight">{{ item.shortLabel }}</span>
        </RouterLink>
      </div>
    </nav>
  </div>
</template>
