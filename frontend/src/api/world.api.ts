import type {
  AvatarSource,
  CharacterRecord,
  CharacterStatus,
  CharacterVisibility,
  ChatMode,
  ImageGenerationMeta,
  LorebookEntryRecord,
  PaginatedResponse,
  PersonaRecord,
  TagRecord,
} from '@/types/api.types';
import { apiRequest } from './http-client';

export interface PersonaPayload {
  name: string;
  pronouns?: string | null;
  description?: string | null;
}

export const personasApi = {
  list(): Promise<{ items: PersonaRecord[] }> {
    return apiRequest<{ items: PersonaRecord[] }>('/api/personas');
  },
  create(payload: PersonaPayload): Promise<PersonaRecord> {
    return apiRequest<PersonaRecord>('/api/personas', {
      method: 'POST',
      body: payload,
    });
  },
  update(personaId: string, payload: Partial<PersonaPayload>): Promise<PersonaRecord> {
    return apiRequest<PersonaRecord>(`/api/personas/${personaId}`, {
      method: 'PATCH',
      body: payload,
    });
  },
  remove(personaId: string): Promise<void> {
    return apiRequest<void>(`/api/personas/${personaId}`, {
      method: 'DELETE',
    });
  },
};

export const tagsApi = {
  list(search?: string): Promise<{ items: TagRecord[] }> {
    const query = search ? `?search=${encodeURIComponent(search)}` : '';
    return apiRequest<{ items: TagRecord[] }>(`/api/tags${query}`);
  },
  create(name: string, slug?: string): Promise<TagRecord> {
    return apiRequest<TagRecord>('/api/tags', {
      method: 'POST',
      body: slug ? { name, slug } : { name },
    });
  },
  remove(tagId: string): Promise<void> {
    return apiRequest<void>(`/api/tags/${tagId}`, { method: 'DELETE' });
  },
};

export interface ListCharactersParams {
  scope?: 'all' | 'public' | 'mine';
  status?: CharacterStatus;
  suggestedMode?: ChatMode;
  tag?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface SaveCharacterPayload {
  name: string;
  introduction: string;
  personality: string;
  welcomeMessage: string;
  suggestedMode: ChatMode;
  visibility: CharacterVisibility;
  allowDerivatives: boolean;
  avatarSource: AvatarSource;
  avatarReference: string;
  imageGenerationMeta?: ImageGenerationMeta | null;
  tagIds?: string[];
}

export interface LorebookEntryPayload {
  title: string;
  content: string;
  keywords: string[];
  priority: number;
  isEnabled: boolean;
}

export const charactersApi = {
  list(params: ListCharactersParams = {}): Promise<PaginatedResponse<CharacterRecord>> {
    const query = new URLSearchParams();
    if (params.scope) query.set('scope', params.scope);
    if (params.status) query.set('status', params.status);
    if (params.suggestedMode) query.set('suggestedMode', params.suggestedMode);
    if (params.tag) query.set('tag', params.tag);
    if (params.search) query.set('search', params.search);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return apiRequest<PaginatedResponse<CharacterRecord>>(`/api/characters${suffix}`);
  },
  get(characterId: string): Promise<CharacterRecord> {
    return apiRequest<CharacterRecord>(`/api/characters/${characterId}`);
  },
  create(payload: SaveCharacterPayload): Promise<CharacterRecord> {
    return apiRequest<CharacterRecord>('/api/characters', {
      method: 'POST',
      body: payload,
    });
  },
  update(characterId: string, payload: Partial<SaveCharacterPayload>): Promise<CharacterRecord> {
    return apiRequest<CharacterRecord>(`/api/characters/${characterId}`, {
      method: 'PATCH',
      body: payload,
    });
  },
  archive(characterId: string): Promise<{ id: string; status: CharacterStatus; updatedAt: string }> {
    return apiRequest<{ id: string; status: CharacterStatus; updatedAt: string }>(
      `/api/characters/${characterId}`,
      { method: 'DELETE' },
    );
  },
  restore(characterId: string): Promise<{ id: string; status: CharacterStatus; updatedAt: string }> {
    return apiRequest<{ id: string; status: CharacterStatus; updatedAt: string }>(
      `/api/characters/${characterId}/restore`,
      { method: 'POST' },
    );
  },
  listLorebook(characterId: string): Promise<{ items: LorebookEntryRecord[] }> {
    return apiRequest<{ items: LorebookEntryRecord[] }>(
      `/api/characters/${characterId}/lorebook`,
    );
  },
  createLorebookEntry(
    characterId: string,
    payload: LorebookEntryPayload,
  ): Promise<LorebookEntryRecord> {
    return apiRequest<LorebookEntryRecord>(`/api/characters/${characterId}/lorebook`, {
      method: 'POST',
      body: payload,
    });
  },
  updateLorebookEntry(
    characterId: string,
    entryId: string,
    payload: Partial<LorebookEntryPayload>,
  ): Promise<LorebookEntryRecord> {
    return apiRequest<LorebookEntryRecord>(
      `/api/characters/${characterId}/lorebook/${entryId}`,
      { method: 'PATCH', body: payload },
    );
  },
  deleteLorebookEntry(characterId: string, entryId: string): Promise<void> {
    return apiRequest<void>(`/api/characters/${characterId}/lorebook/${entryId}`, {
      method: 'DELETE',
    });
  },
};
