import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth.store';

export const appRouter = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      redirect: '/chats',
    },
    {
      path: '/auth',
      name: 'auth',
      component: () => import('@/views/AuthView.vue'),
      meta: { requiresGuest: true, hideShell: true },
    },
    {
      path: '/chats',
      name: 'chats',
      component: () => import('@/views/ChatsView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/chats/new',
      name: 'new-chat',
      component: () => import('@/views/NewChatView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/chats/:chatId/chat',
      name: 'standard-chat',
      component: () => import('@/views/StandardChatView.vue'),
      meta: { requiresAuth: true, hideMobileNav: true, fullHeight: true },
    },
    {
      path: '/chats/:chatId/roleplay',
      name: 'roleplay-chat',
      component: () => import('@/views/RoleplayView.vue'),
      meta: { requiresAuth: true, hideMobileNav: true, fullHeight: true },
    },
    {
      path: '/explore',
      name: 'explore',
      component: () => import('@/views/ExploreView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/characters/new',
      name: 'character-create',
      component: () => import('@/views/CharacterEditorView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/characters/:characterId',
      name: 'character-detail',
      component: () => import('@/views/CharacterDetailView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/characters/:characterId/edit',
      name: 'character-edit',
      component: () => import('@/views/CharacterEditorView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/personas',
      name: 'personas',
      component: () => import('@/views/PersonasView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/views/SettingsView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/chats',
    },
  ],
});

appRouter.beforeEach(async (to) => {
  const authStore = useAuthStore();
  if (!authStore.isInitialized) {
    await authStore.restoreSession();
  }

  if (to.meta.requiresAuth && !authStore.isAuthenticated) {
    return { name: 'auth', query: { redirect: to.fullPath } };
  }
  if (to.meta.requiresGuest && authStore.isAuthenticated) {
    return { name: 'chats' };
  }
  return true;
});
