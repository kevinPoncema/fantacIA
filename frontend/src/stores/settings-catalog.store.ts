import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  aiApi,
  settingsApi,
  type SaveCredentialPayload,
  type UpdateCredentialPreferencesPayload,
} from '@/api/settings-ai.api';
import type {
  AiCredentialRecord,
  AiModelEntry,
  AiProvider,
  AiProviderCatalogEntry,
  ImageStyleEntry,
  OllamaHealthResponse,
} from '@/types/api.types';

export const useSettingsStore = defineStore('settings', () => {
  const isS3StorageEnabled = ref(false);
  const credentials = ref<AiCredentialRecord[]>([]);
  const isLoaded = ref(false);

  async function loadSettings(force = false): Promise<void> {
    if (isLoaded.value && !force) return;
    const response = await settingsApi.getSettings();
    isS3StorageEnabled.value = response.isS3StorageEnabled;
    credentials.value = response.credentials;
    isLoaded.value = true;
  }

  function findCredential(provider: AiProvider): AiCredentialRecord | undefined {
    return credentials.value.find((entry) => entry.provider === provider);
  }

  function upsertCredential(updated: AiCredentialRecord): void {
    const index = credentials.value.findIndex((entry) => entry.provider === updated.provider);
    if (index === -1) {
      credentials.value.push(updated);
      return;
    }
    credentials.value[index] = updated;
  }

  async function saveCredential(
    provider: AiProvider,
    payload: SaveCredentialPayload,
  ): Promise<AiCredentialRecord> {
    const updated = await settingsApi.saveCredential(provider, payload);
    upsertCredential(updated);
    return updated;
  }

  async function updatePreferences(
    provider: AiProvider,
    payload: UpdateCredentialPreferencesPayload,
  ): Promise<AiCredentialRecord> {
    const updated = await settingsApi.updateCredentialPreferences(provider, payload);
    upsertCredential(updated);
    return updated;
  }

  async function deleteCredential(provider: AiProvider): Promise<void> {
    await settingsApi.deleteCredential(provider);
    upsertCredential({
      id: null,
      provider,
      hasApiKey: false,
      keyMask: null,
      preferredModelKey: null,
      isActive: false,
      updatedAt: null,
    });
  }

  return {
    isS3StorageEnabled,
    credentials,
    isLoaded,
    loadSettings,
    findCredential,
    saveCredential,
    updatePreferences,
    deleteCredential,
  };
});

export const useCatalogStore = defineStore('catalog', () => {
  const providers = ref<AiProviderCatalogEntry[]>([]);
  const imageStyles = ref<ImageStyleEntry[]>([]);
  const ollamaHealth = ref<OllamaHealthResponse | null>(null);
  const isLoaded = ref(false);

  async function loadCatalog(force = false): Promise<void> {
    if (isLoaded.value && !force) return;
    const response = await aiApi.getCatalog();
    providers.value = response.providers;
    imageStyles.value = response.imageStyles;
    isLoaded.value = true;
  }

  function getActiveModels(provider: AiProvider): AiModelEntry[] {
    const entry = providers.value.find((candidate) => candidate.provider === provider);
    if (!entry) return [];
    return entry.models.filter((model) => model.isActive);
  }

  function getModelDisplayName(provider: AiProvider, modelKey: string): string {
    const entry = providers.value.find((candidate) => candidate.provider === provider);
    const model = entry?.models.find((candidate) => candidate.modelKey === modelKey);
    return model?.displayName ?? modelKey;
  }

  function getProviderDisplayName(provider: AiProvider): string {
    const entry = providers.value.find((candidate) => candidate.provider === provider);
    return entry?.displayName ?? provider;
  }

  async function checkOllamaHealth(): Promise<OllamaHealthResponse> {
    const health = await aiApi.checkOllamaHealth();
    ollamaHealth.value = health;
    return health;
  }

  return {
    providers,
    imageStyles,
    ollamaHealth,
    isLoaded,
    loadCatalog,
    getActiveModels,
    getModelDisplayName,
    getProviderDisplayName,
    checkOllamaHealth,
  };
});
