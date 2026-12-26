import {
  InvalidTagSlugException,
  TagInUseException,
  TagNotFoundException,
  TagSlugAlreadyExistsException,
} from '../../../src/shared/exceptions/tag.exceptions';
import type { TagRepository } from '../../../src/shared/repositories/tag.repository';
import { TagService } from '../../../src/shared/services/tag.service';
import { buildTagEntity, TEST_TAG_ID } from '../../fixtures/characters.fixture';
import { TEST_USER_ID } from '../../fixtures/users.fixture';

describe('TagService', () => {
  function buildService(overrides?: Partial<TagRepository>) {
    const tagRepository = {
      findAll: jest.fn().mockResolvedValue([buildTagEntity()]),
      findBySlug: jest.fn().mockResolvedValue(null),
      findById: jest.fn().mockResolvedValue(buildTagEntity()),
      createTag: jest.fn(async (name: string, slug: string) =>
        buildTagEntity({ name, slug }),
      ),
      isUsedByOtherUsers: jest.fn().mockResolvedValue(false),
      deleteById: jest.fn().mockResolvedValue(true),
      ...overrides,
    } as unknown as TagRepository;

    return { service: new TagService(tagRepository), tagRepository };
  }

  it('U-TAG-01: creates tag auto-generating accent-stripped slug from name', async () => {
    const { service, tagRepository } = buildService();

    const created = await service.createTag({ name: 'Fantasía Oscura' });

    expect(tagRepository.createTag).toHaveBeenCalledWith(
      'Fantasía Oscura',
      'fantasia-oscura',
    );
    expect(created.slug).toBe('fantasia-oscura');
  });

  it('U-TAG-02: rejects duplicate slugs (pre-check and 23505 race), missing tags, and tags in use by other users', async () => {
    const dupService = buildService({
      findBySlug: jest.fn().mockResolvedValue(buildTagEntity()),
    });
    await expect(
      dupService.service.createTag({ name: 'Fantasía' }),
    ).rejects.toThrow(TagSlugAlreadyExistsException);

    const raceService = buildService({
      createTag: jest.fn().mockRejectedValue({ driverError: { code: '23505' } }),
    });
    await expect(
      raceService.service.createTag({ name: 'Fantasía' }),
    ).rejects.toThrow(TagSlugAlreadyExistsException);

    const missingService = buildService({
      findById: jest.fn().mockResolvedValue(null),
    });
    await expect(
      missingService.service.deleteTag(TEST_USER_ID, TEST_TAG_ID),
    ).rejects.toThrow(TagNotFoundException);

    const inUseService = buildService({
      isUsedByOtherUsers: jest.fn().mockResolvedValue(true),
    });
    await expect(
      inUseService.service.deleteTag(TEST_USER_ID, TEST_TAG_ID),
    ).rejects.toThrow(TagInUseException);
  });

  it('U-TAG-03 [REG-LOG-12]: rejects tag names containing only symbols that normalize to empty slug', async () => {
    const { service } = buildService();

    await expect(service.createTag({ name: '!!!' })).rejects.toThrow(
      InvalidTagSlugException,
    );
  });
});
