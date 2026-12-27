import type { ConfigService } from '@nestjs/config';
import type { SystemSeedRepository } from '../../../src/shared/repositories/system-seed.repository';
import {
  SYSTEM_SEED_CHARACTERS,
  SYSTEM_SEED_TAGS,
} from '../../../src/shared/seeds/system-seed.data';
import { SystemSeederService } from '../../../src/shared/services/system-seeder.service';

describe('SystemSeederService', () => {
  function createService(options: { existingUserId: string | null }) {
    const repository = {
      findUserIdByUsername: jest
        .fn()
        .mockResolvedValueOnce(options.existingUserId)
        .mockResolvedValue('system-user-id'),
      insertUserIfMissing: jest.fn().mockResolvedValue(undefined),
      insertTagsIfMissing: jest.fn().mockResolvedValue(undefined),
      findTagIdsBySlugs: jest
        .fn()
        .mockResolvedValue(
          new Map(SYSTEM_SEED_TAGS.map((tag) => [tag.slug, `id-${tag.slug}`])),
        ),
      createCharacterIfMissing: jest.fn().mockResolvedValue(true),
    };
    const configService = {
      get: jest.fn((key: string) =>
        key === 'SEED_SYSTEM_PASSWORD' ? 'seed-password-for-tests' : 'development',
      ),
    };
    return {
      repository,
      service: new SystemSeederService(
        repository as unknown as SystemSeedRepository,
        configService as unknown as ConfigService,
      ),
    };
  }

  it('seeds 10 public characters (5 standard_chat, 5 roleplay_game) with valid tag slugs', () => {
    const knownSlugs = new Set(SYSTEM_SEED_TAGS.map((tag) => tag.slug));
    expect(SYSTEM_SEED_CHARACTERS).toHaveLength(10);
    expect(
      SYSTEM_SEED_CHARACTERS.filter((c) => c.suggestedMode === 'roleplay_game'),
    ).toHaveLength(5);
    expect(SYSTEM_SEED_CHARACTERS.every((c) => c.visibility === 'public')).toBe(true);
    expect(
      SYSTEM_SEED_CHARACTERS.every((c) => c.tagSlugs.every((s) => knownSlugs.has(s))),
    ).toBe(true);
  });

  it('creates system1 only when missing and then seeds every character', async () => {
    const { service, repository } = createService({ existingUserId: null });

    await service.seedSystemCatalog();

    expect(repository.insertUserIfMissing).toHaveBeenCalledTimes(1);
    expect(repository.createCharacterIfMissing).toHaveBeenCalledTimes(10);
    expect(repository.createCharacterIfMissing).toHaveBeenCalledWith(
      expect.objectContaining({ creatorId: 'system-user-id' }),
    );
  });

  it('does not recreate the user when system1 already exists (idempotent)', async () => {
    const { service, repository } = createService({ existingUserId: 'existing-id' });
    repository.createCharacterIfMissing.mockResolvedValue(false);

    await service.seedSystemCatalog();

    expect(repository.insertUserIfMissing).not.toHaveBeenCalled();
    expect(repository.createCharacterIfMissing).toHaveBeenCalledWith(
      expect.objectContaining({ creatorId: 'existing-id' }),
    );
  });
});
