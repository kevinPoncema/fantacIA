import type { AvatarSource } from '../entities/domain.types';

export function resolveAvatarUrl(
  avatarSource: AvatarSource,
  avatarReference: string,
): string {
  if (avatarSource === 'external_url') {
    return avatarReference;
  }
  return `/api/media/object?path=${encodeURIComponent(avatarReference)}`;
}

export function normalizeSlug(rawText: string): string {
  return rawText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
