import type {
  AiCatalogResponse,
  AiCredentialRecord,
  AiModelEntry,
  AiProvider,
  DynamicOpenRouterFreeModelsResponse,
  OllamaHealthResponse,
  OllamaInstalledModelsResponse,
  OllamaPullProgressEvent,
  SettingsResponse,
} from '@/types/api.types';
import {
  ApiClientError,
  apiRequest,
  getAccessToken,
  refreshAccessTokenSilently,
} from './http-client';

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

export interface OllamaPullStreamCallbacks {
  onProgress: (event: OllamaPullProgressEvent) => void;
  onDone: (event: OllamaPullProgressEvent) => void;
  onError: (error: { code: string; message: string; retryable: boolean }) => void;
}

function dispatchOllamaPullSseBlock(
  rawBlock: string,
  callbacks: OllamaPullStreamCallbacks,
): void {
  if (!rawBlock.trim() || rawBlock.startsWith(':')) return;
  let eventName = 'message';
  let dataText = '';
  for (const line of rawBlock.split('\n')) {
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataText += line.slice(5).trim();
  }
  if (!dataText) return;
  try {
    const parsed = JSON.parse(dataText) as Record<string, unknown>;
    if (eventName === 'progress') {
      callbacks.onProgress(parsed as unknown as OllamaPullProgressEvent);
    } else if (eventName === 'done') {
      callbacks.onDone(parsed as unknown as OllamaPullProgressEvent);
    } else if (eventName === 'error') {
      callbacks.onError({
        code: String(parsed.code ?? 'provider_error'),
        message: String(parsed.message ?? 'No se pudo descargar el modelo de Ollama.'),
        retryable: Boolean(parsed.retryable ?? true),
      });
    }
  } catch {
    // Ignore malformed SSE chunk
  }
}

export const aiApi = {
  getCatalog(): Promise<AiCatalogResponse> {
    return apiRequest<AiCatalogResponse>('/api/ai/catalog');
  },
  getOpenRouterFreeModels(refresh = false): Promise<DynamicOpenRouterFreeModelsResponse> {
    const querySuffix = refresh ? '?refresh=true' : '';
    return apiRequest<DynamicOpenRouterFreeModelsResponse>(
      `/api/ai/providers/openrouter/models/free${querySuffix}`,
    );
  },
  getProviderModels(provider: AiProvider): Promise<{ provider: AiProvider; models: AiModelEntry[] }> {
    return apiRequest<{ provider: AiProvider; models: AiModelEntry[] }>(
      `/api/ai/providers/${provider}/models`,
    );
  },
  checkOllamaHealth(): Promise<OllamaHealthResponse> {
    return apiRequest<OllamaHealthResponse>('/api/ai/providers/ollama/health');
  },
  listInstalledOllamaModels(): Promise<OllamaInstalledModelsResponse> {
    return apiRequest<OllamaInstalledModelsResponse>(
      '/api/ai/providers/ollama/models/installed',
    );
  },
  unloadOllamaModel(modelName: string): Promise<void> {
    return apiRequest<void>('/api/ai/providers/ollama/models/unload', {
      method: 'POST',
      body: { modelName },
    });
  },
  deleteOllamaModel(modelName: string): Promise<void> {
    return apiRequest<void>(
      `/api/ai/providers/ollama/models/${encodeURIComponent(modelName)}`,
      { method: 'DELETE' },
    );
  },
  async pullOllamaModelStream(
    modelName: string,
    signal: AbortSignal,
    callbacks: OllamaPullStreamCallbacks,
    skipRefreshRetry = false,
  ): Promise<void> {
    const token = getAccessToken();
    const response = await fetch('/api/ai/providers/ollama/models/pull/stream', {
      method: 'POST',
      credentials: 'include',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ modelName }),
    });

    if (response.status === 401 && !skipRefreshRetry) {
      const refreshed = await refreshAccessTokenSilently();
      if (refreshed) {
        return aiApi.pullOllamaModelStream(modelName, signal, callbacks, true);
      }
    }

    if (!response.ok) {
      const parsed = (await response.json().catch(() => null)) as {
        error?: { code: string; message: string; retryable: boolean };
      } | null;
      throw new ApiClientError(
        response.status,
        parsed?.error ?? {
          code: 'http_error',
          message: 'No se pudo iniciar la descarga del modelo.',
          retryable: response.status >= 500,
        },
      );
    }

    if (!response.body) {
      callbacks.onError({
        code: 'provider_error',
        message: 'La descarga no devolvió flujo de progreso.',
        retryable: true,
      });
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundaryIndex = buffer.indexOf('\n\n');
        while (boundaryIndex !== -1) {
          const block = buffer.slice(0, boundaryIndex);
          buffer = buffer.slice(boundaryIndex + 2);
          dispatchOllamaPullSseBlock(block, callbacks);
          boundaryIndex = buffer.indexOf('\n\n');
        }
      }
      if (buffer.trim()) {
        dispatchOllamaPullSseBlock(buffer, callbacks);
      }
    } finally {
      reader.releaseLock();
    }
  },
};
