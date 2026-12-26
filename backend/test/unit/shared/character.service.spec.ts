import {
  CharacterForbiddenException,
  CharacterNotFoundException,
  CharacterPrivateException,
} from '../../../src/shared/exceptions/character.exceptions';
import {
  InvalidObjectPathException,
  S3StorageDisabledException,
} from '../../../src/shared/exceptions/media.exceptions';
import { InvalidTagIdsException } from '../../../src/shared/exceptions/tag.exceptions';
import type { CharacterRepository } from '../../../src/shared/repositories/character.repository';
import type { TagRepository } from '../../../src/shared/repositories/tag.repository';
import { CharacterService } from '../../../src/shared/services/character.service';
import type { StorageService } from '../../../src/shared/services/storage.service';
import {
  buildCharacterEntity,
  buildTagEntity,
  TEST_CHARACTER_ID,
  TEST_TAG_ID,
} from '../../fixtures/characters.fixture';
import { TEST_OTHER_USER_ID, TEST_USER_ID } from '../../fixtures/users.fixture';

describe('CharacterService', () => {
  function buildService(options?: {
    characterRepository?: Partial<CharacterRepository>;
    tagRepository?: Partial<TagRepository>;
    storageService?: Partial<StorageService>;
  }) {
    const characterRepository = {
      findPaginated: jest
        .fn()
        .mockResolvedValue({ items: [buildCharacterEntity()], total: 1 }),
      findTagsByCharacterIds: jest
        .fn()
        .mockResolvedValue(new Map([[TEST_CHARACTER_ID, [buildTagEntity()]]])),
      createWithTags: jest.fn().mockResolvedValue(buildCharacterEntity()),
      findById: jest.fn().mockResolvedValue(buildCharacterEntity()),
      countLorebookEntries: jest.fn().mockResolvedValue(3),
      updateWithOptionalTags: jest.fn().mockResolvedValue(buildCharacterEntity()),
      updateStatus: jest
        .fn()
        .mockResolvedValue(buildCharacterEntity({ status: 'archived' })),
      ...options?.characterRepository,
    } as unknown as CharacterRepository;

    const tagRepository = {
      findByIds: jest.fn().mockResolvedValue([buildTagEntity()]),
      ...options?.tagRepository,
    } as unknown as TagRepository;

    const storageService = {
      assertEnabled: jest.fn(),
      validateObjectPath: jest.fn((raw: string) => {
        if (raw.includes('..')) {
          throw new InvalidObjectPathException();
        }
        return raw;
      }),
      ...options?.storageService,
    } as unknown as StorageService;

    return {
      service: new CharacterService(
        characterRepository,
        tagRepository,
        storageService,
      ),
      characterRepository,
      tagRepository,
      storageService,
    };
  }

  it('U-CHR-01 & U-CHR-02: deduplicates tagIds on create and computes avatarUrl for external_url vs s3_storage', async () => {
    const { service, characterRepository, tagRepository } = buildService({
      characterRepository: {
        createWithTags: jest.fn().mockResolvedValue(
          buildCharacterEntity({
            avatarSource: 's3_storage',
            avatarReference: 'avatars/user-1/lyra.png',
          }),
        ),
      },
    });

    const created = await service.createCharacter(TEST_USER_ID, {
      name: 'Lyra',
      introduction: 'Intro',
      personality: 'Serena',
      welcomeMessage: 'Hola',
      suggestedMode: 'standard_chat',
      visibility: 'public',
      avatarSource: 's3_storage',
      avatarReference: 'avatars/user-1/lyra.png',
      tagIds: [TEST_TAG_ID, TEST_TAG_ID],
    });

    expect(tagRepository.findByIds).toHaveBeenCalledWith([TEST_TAG_ID]);
    expect(characterRepository.createWithTags).toHaveBeenCalledWith(
      expect.objectContaining({ tagIds: [TEST_TAG_ID] }),
    );
    expect(created.avatarUrl).toBe(
      '/api/media/object?path=avatars%2Fuser-1%2Flyra.png',
    );
  });

  it('U-CHR-03: throws CharacterPrivateException when another user reads a private character', async () => {
    const { service } = buildService({
      characterRepository: {
        findById: jest.fn().mockResolvedValue(
          buildCharacterEntity({
            creatorId: TEST_USER_ID,
            visibility: 'private',
          }),
        ),
      },
    });

    await expect(
      service.getReadableCharacter(TEST_OTHER_USER_ID, TEST_CHARACTER_ID),
    ).rejects.toThrow(CharacterPrivateException);

    await expect(
      service.getReadableCharacter(TEST_USER_ID, TEST_CHARACTER_ID),
    ).resolves.toMatchObject({ id: TEST_CHARACTER_ID });
  });

  it('U-CHR-04: throws CharacterForbiddenException when another user updates, archives, or restores a character', async () => {
    const { service } = buildService();

    await expect(
      service.updateCharacter(TEST_OTHER_USER_ID, TEST_CHARACTER_ID, {
        name: 'Hack',
      }),
    ).rejects.toThrow(CharacterForbiddenException);

    await expect(
      service.archiveCharacter(TEST_OTHER_USER_ID, TEST_CHARACTER_ID),
    ).rejects.toThrow(CharacterForbiddenException);

    await expect(
      service.restoreCharacter(TEST_OTHER_USER_ID, TEST_CHARACTER_ID),
    ).rejects.toThrow(CharacterForbiddenException);
  });

  it('U-CHR-05: throws S3StorageDisabledException when creating or editing with s3_storage/ai_generated while S3 is disabled', async () => {
    const { service } = buildService({
      storageService: {
        assertEnabled: jest.fn(() => {
          throw new S3StorageDisabledException();
        }),
      },
    });

    await expect(
      service.createCharacter(TEST_USER_ID, {
        name: 'Lyra',
        introduction: 'Intro',
        personality: 'Serena',
        welcomeMessage: 'Hola',
        suggestedMode: 'standard_chat',
        visibility: 'private',
        avatarSource: 's3_storage',
        avatarReference: 'avatars/user-1/pic.png',
      }),
    ).rejects.toThrow(S3StorageDisabledException);

    await expect(
      service.updateCharacter(TEST_USER_ID, TEST_CHARACTER_ID, {
        avatarSource: 'ai_generated',
        avatarReference: 'avatars/user-1/gen.png',
      }),
    ).rejects.toThrow(S3StorageDisabledException);
  });

  it('U-CHR-06: throws InvalidTagIdsException when any provided tagId does not exist and CharacterNotFoundException when missing', async () => {
    const { service } = buildService({
      tagRepository: { findByIds: jest.fn().mockResolvedValue([]) },
      characterRepository: { findById: jest.fn().mockResolvedValue(null) },
    });

    await expect(
      service.createCharacter(TEST_USER_ID, {
        name: 'Lyra',
        introduction: 'Intro',
        personality: 'Serena',
        welcomeMessage: 'Hola',
        suggestedMode: 'standard_chat',
        visibility: 'public',
        avatarSource: 'external_url',
        avatarReference: 'https://cdn.ejemplo.com/lyra.png',
        tagIds: [TEST_TAG_ID],
      }),
    ).rejects.toThrow(InvalidTagIdsException);

    await expect(
      service.getCharacter(TEST_USER_ID, TEST_CHARACTER_ID),
    ).rejects.toThrow(CharacterNotFoundException);
  });

  it('U-CHR-07 [REG-LOG-12]: rejects S3 avatarReference containing path traversal', async () => {
    const { service } = buildService();

    await expect(
      service.createCharacter(TEST_USER_ID, {
        name: 'Lyra',
        introduction: 'Intro',
        personality: 'Serena',
        welcomeMessage: 'Hola',
        suggestedMode: 'standard_chat',
        visibility: 'private',
        avatarSource: 's3_storage',
        avatarReference: '../secret',
      }),
    ).rejects.toThrow(InvalidObjectPathException);
  });
});
