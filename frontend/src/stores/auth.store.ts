import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { authApi, type LoginPayload, type RegisterPayload, type UpdateProfilePayload } from '@/api/auth.api';
import {
  refreshAccessTokenSilently,
  registerSessionExpiredHandler,
  setAccessToken,
} from '@/api/http-client';
import type { SessionRecord, UserProfile } from '@/types/api.types';

export const useAuthStore = defineStore('auth', () => {
  const user = ref<UserProfile | null>(null);
  const sessions = ref<SessionRecord[]>([]);
  const isInitialized = ref(false);
  const isLoading = ref(false);

  const isAuthenticated = computed(() => user.value !== null);

  registerSessionExpiredHandler(() => {
    user.value = null;
    sessions.value = [];
    setAccessToken(null);
  });

  async function restoreSession(): Promise<boolean> {
    if (isInitialized.value) {
      return isAuthenticated.value;
    }
    try {
      const token = await refreshAccessTokenSilently();
      if (!token) {
        user.value = null;
        return false;
      }
      user.value = await authApi.getMe();
      return true;
    } catch {
      user.value = null;
      setAccessToken(null);
      return false;
    } finally {
      isInitialized.value = true;
    }
  }

  async function login(payload: LoginPayload): Promise<UserProfile> {
    isLoading.value = true;
    try {
      const response = await authApi.login(payload);
      setAccessToken(response.accessToken);
      user.value = response.user;
      isInitialized.value = true;
      return response.user;
    } finally {
      isLoading.value = false;
    }
  }

  async function register(payload: RegisterPayload): Promise<UserProfile> {
    isLoading.value = true;
    try {
      const response = await authApi.register(payload);
      setAccessToken(response.accessToken);
      user.value = response.user;
      isInitialized.value = true;
      return response.user;
    } finally {
      isLoading.value = false;
    }
  }

  async function logout(): Promise<void> {
    try {
      await authApi.logout();
    } catch {
      // Clear local session regardless of network failure
    } finally {
      user.value = null;
      sessions.value = [];
      setAccessToken(null);
    }
  }

  async function updateProfile(payload: UpdateProfilePayload): Promise<UserProfile> {
    const updatedUser = await authApi.updateMe(payload);
    user.value = updatedUser;
    return updatedUser;
  }

  async function loadSessions(): Promise<SessionRecord[]> {
    const response = await authApi.listSessions();
    sessions.value = response.items;
    return response.items;
  }

  async function revokeSession(sessionId: string): Promise<void> {
    await authApi.revokeSession(sessionId);
    sessions.value = sessions.value.filter((entry) => entry.id !== sessionId);
  }

  return {
    user,
    sessions,
    isInitialized,
    isLoading,
    isAuthenticated,
    restoreSession,
    login,
    register,
    logout,
    updateProfile,
    loadSessions,
    revokeSession,
  };
});
