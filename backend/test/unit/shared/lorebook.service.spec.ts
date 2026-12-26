import { CharacterForbiddenException } from '../../../src/shared/exceptions/character.exceptions';
import { LorebookEntryNotFoundException } from '../../../src/shared/exceptions/lorebook-entry.exceptions';
import type { LorebookEntryRepository } from '../../../src/shared/repositories/lorebook-entry.repository';
import type { CharacterService } from '../../../src/shared/services/character.service';
import { LorebookService } from '../../../src/shared/services/lorebook.service';
import {
  buildCharacterEntity,
  buildLorebookEntryEntity,
  TEST_CHARACTER_ID,
  TEST_LOREBOOK_ID,
} from '../../fixtures/characters.fixture';
import { TEST_OTHER_USER_ID, TEST_USER_ID } from '../../fixtures/users.fixture';

describe('LorebookService', () => {
  function buildService(options?: {
    lorebookEntryRepository?: Partial<LorebookEntryRepository>;
    characterService?: Partial<CharacterService>;
  }) {
    const lorebookEntryRepository = {
      findByCharacterId: jest
        .fn()
        .mockResolvedValue([buildLorebookEntryEntity()]),
      createEntry: jest.fn(async (input: { keywords: string[] }) =>
        buildLorebookEntryEntity({ keywords: input.keywords }),
      ),
      findByIdAndCharacter: jest
        .fn()
        .mockResolvedValue(buildLorebookEntryEntity()),
      updateEntry: jest.fn().mockResolvedValue(buildLorebookEntryEntity()),
      deleteEntry: jest.fn().mockResolvedValue(true),
      ...options?.lorebookEntryRepository,
    } as unknown as LorebookEntryRepository;

    const characterService = {
      getReadableCharacter: jest
        .fn()
        .mockResolvedValue(buildCharacterEntity()),
      getOwnedCharacter: jest.fn().mockResolvedValue(buildCharacterEntity()),
      ...options?.characterService,
    } as unknown as CharacterService;

    return {
      service: new LorebookService(lorebookEntryRepository, characterService),
      lorebookEntryRepository,
      characterService,
    };
  }

  it('U-LOR-01: normalizes, trims, and deduplicates keywords when creating an entry', async () => {
    const { service, lorebookEntryRepository } = buildService();

    const created = await service.createEntry(TEST_USER_ID, TEST_CHARACTER_ID, {
      title: '  El Sello  ',
      content: '  Contenido  ',
      keywords: ['  sello ', '', '   ', 'sello', 'puerta'],
    });

    expect(lorebookEntryRepository.createEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'El Sello',
        content: 'Contenido',
        keywords: ['sello', 'puerta'],
        priority: 10,
        isEnabled: true,
      }),
    );
    expect(created.keywords).toEqual(['sello', 'puerta']);
  });

  it('U-LOR-02: throws CharacterForbiddenException for foreign character and LorebookEntryNotFoundException when entry is missing', async () => {
    const forbidden = buildService({
      characterService: {
        getOwnedCharacter: jest
          .fn()
          .mockRejectedValue(new CharacterForbiddenException()),
      },
    });
    await expect(
      forbidden.service.updateEntry(
        TEST_OTHER_USER_ID,
        TEST_CHARACTER_ID,
        TEST_LOREBOOK_ID,
        { title: 'Edit' },
      ),
    ).rejects.toThrow(CharacterForbiddenException);

    const missing = buildService({
      lorebookEntryRepository: {
        findByIdAndCharacter: jest.fn().mockResolvedValue(null),
        deleteEntry: jest.fn().mockResolvedValue(false),
      },
    });
    await expect(
      missing.service.updateEntry(
        TEST_USER_ID,
        TEST_CHARACTER_ID,
        TEST_LOREBOOK_ID,
        { title: 'Edit' },
      ),
    ).rejects.toThrow(LorebookEntryNotFoundException);
    await expect(
      missing.service.deleteEntry(
        TEST_USER_ID,
        TEST_CHARACTER_ID,
        TEST_LOREBOOK_ID,
      ),
    ).rejects.toThrow(LorebookEntryNotFoundException);
  });
});
