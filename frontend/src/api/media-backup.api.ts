import type {
  AiProvider,
  BackupImportResponse,
  GenerateImageResponse,
  MediaUploadResponse,
  SubjectPresentation,
} from '@/types/api.types';
import { apiDownloadJson, apiRequest } from './http-client';

export interface GenerateImagePayload {
  provider: AiProvider;
  modelKey: string;
  costAcknowledged: boolean;
  subjectPresentation: SubjectPresentation;
  styleKey: string;
  description?: string | null;
  referenceImageReference?: string | null;
}

export const mediaApi = {
  uploadImage(
    file: File,
    purpose: 'character_avatar' | 'character_reference' | 'user_avatar',
  ): Promise<MediaUploadResponse> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('purpose', purpose);
    return apiRequest<MediaUploadResponse>('/api/media/upload', {
      method: 'POST',
      body: formData,
    });
  },
  generateImage(payload: GenerateImagePayload): Promise<GenerateImageResponse> {
    return apiRequest<GenerateImageResponse>('/api/media/generate-image', {
      method: 'POST',
      body: payload,
    });
  },
};

export const backupApi = {
  exportCharacter(characterId: string, slug = 'personaje'): Promise<void> {
    return apiDownloadJson(
      `/api/backup/export/character/${characterId}`,
      `character-${slug}.json`,
    );
  },
  exportChat(chatId: string, includeInvalidated = false): Promise<void> {
    const suffix = includeInvalidated ? '?includeInvalidated=true' : '';
    return apiDownloadJson(
      `/api/backup/export/chat/${chatId}${suffix}`,
      `chat-${chatId.slice(0, 8)}.json`,
    );
  },
  exportFull(includeInvalidated = false): Promise<void> {
    const suffix = includeInvalidated ? '?includeInvalidated=true' : '';
    const dateStamp = new Date().toISOString().slice(0, 10);
    return apiDownloadJson(
      `/api/backup/export/full${suffix}`,
      `fantacia-backup-${dateStamp}.json`,
    );
  },
  importJson(payload: unknown): Promise<BackupImportResponse> {
    return apiRequest<BackupImportResponse>('/api/backup/import', {
      method: 'POST',
      body: payload,
    });
  },
  importFile(file: File): Promise<BackupImportResponse> {
    const formData = new FormData();
    formData.append('file', file);
    return apiRequest<BackupImportResponse>('/api/backup/import', {
      method: 'POST',
      body: formData,
    });
  },
};
