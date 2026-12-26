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
