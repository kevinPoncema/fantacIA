import type {
  AiCatalogResponse,
  AiCredentialRecord,
  AiModelEntry,
  AiProvider,
  OllamaHealthResponse,
  SettingsResponse,
} from '@/types/api.types';
import { apiRequest } from './http-client';

export interface SaveCredentialPayload {
  apiKey?: string | null;
  preferredModelKey?: string | null;
  isActive?: boolean;
}

export interface UpdateCredentialPreferencesPayload {
  preferredModelKey?: string | null;
  isActive?: boolean;
}

export const settingsApi = {
  getSettings(): Promise<SettingsResponse> {
    return apiRequest<SettingsResponse>('/api/settings');
  },
  saveCredential(
    provider: AiProvider,
    payload: SaveCredentialPayload,
  ): Promise<AiCredentialRecord> {
    return apiRequest<AiCredentialRecord>(`/api/settings/credentials/${provider}`, {
      method: 'PUT',
      body: payload,
    });
  },
  updateCredentialPreferences(
    provider: AiProvider,
    payload: UpdateCredentialPreferencesPayload,
  ): Promise<AiCredentialRecord> {
    return apiRequest<AiCredentialRecord>(`/api/settings/credentials/${provider}`, {
      method: 'PATCH',
      body: payload,
    });
  },
  deleteCredential(provider: AiProvider): Promise<void> {
    return apiRequest<void>(`/api/settings/credentials/${provider}`, {
      method: 'DELETE',
    });
  },
};

export const aiApi = {
  getCatalog(): Promise<AiCatalogResponse> {
    return apiRequest<AiCatalogResponse>('/api/ai/catalog');
  },
  getProviderModels(provider: AiProvider): Promise<{ provider: AiProvider; models: AiModelEntry[] }> {
    return apiRequest<{ provider: AiProvider; models: AiModelEntry[] }>(
      `/api/ai/providers/${provider}/models`,
    );
  },
  checkOllamaHealth(): Promise<OllamaHealthResponse> {
    return apiRequest<OllamaHealthResponse>('/api/ai/providers/ollama/health');
  },
};
