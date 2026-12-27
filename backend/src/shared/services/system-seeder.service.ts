import { randomBytes } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hash } from 'bcryptjs';
import { SystemSeedUserUnavailableException } from '../exceptions/system-seed.exceptions';
import { SystemSeedRepository } from '../repositories/system-seed.repository';
import {
  SYSTEM_SEED_BATCH_2_CHARACTERS,
  SYSTEM_SEED_BATCH_2_TAGS,
} from '../seeds/system-seed-batch-2.data';
import {
  SYSTEM_SEED_CHARACTERS,
  SYSTEM_SEED_TAGS,
  SYSTEM_SEED_USER,
  type SeedCharacter,
  type SeedTag,
} from '../seeds/system-seed.data';

export const ALL_SYSTEM_SEED_TAGS: readonly SeedTag[] = [
  ...SYSTEM_SEED_TAGS,
  ...SYSTEM_SEED_BATCH_2_TAGS,
];

export const ALL_SYSTEM_SEED_CHARACTERS: readonly SeedCharacter[] = [
  ...SYSTEM_SEED_CHARACTERS,
  ...SYSTEM_SEED_BATCH_2_CHARACTERS,
];

const BCRYPT_SALT_ROUNDS = 12;
const GENERATED_PASSWORD_BYTES = 32;

@Injectable()
export class SystemSeederService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SystemSeederService.name);

  constructor(
    private readonly systemSeedRepository: SystemSeedRepository,
    private readonly configService: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.shouldSkipSeeding()) {
      return;
    }

    try {
      await this.seedSystemCatalog();
    } catch (caughtError: unknown) {
      const reason =
        caughtError instanceof Error ? caughtError.message : 'unknown error';
      this.logger.error(`System seed failed: ${reason}`);
    }
  }

  async seedSystemCatalog(): Promise<void> {
    const systemUserId = await this.ensureSystemUser();
    await this.systemSeedRepository.insertTagsIfMissing(ALL_SYSTEM_SEED_TAGS);
    const createdCount = await this.seedMissingCharacters(systemUserId);
    this.logger.log(
      `System seed finished: ${createdCount} new character(s) created for "${SYSTEM_SEED_USER.username}".`,
    );
  }

  private shouldSkipSeeding(): boolean {
    return this.configService.get<string>('NODE_ENV') === 'test';
  }

  private async ensureSystemUser(): Promise<string> {
    const existingUserId = await this.systemSeedRepository.findUserIdByUsername(
      SYSTEM_SEED_USER.username,
    );
    if (existingUserId) {
      return existingUserId;
    }

    const passwordHash = await hash(
      this.resolveSystemPassword(),
      BCRYPT_SALT_ROUNDS,
    );
    await this.systemSeedRepository.insertUserIfMissing({
      ...SYSTEM_SEED_USER,
      passwordHash,
    });

    const createdUserId = await this.systemSeedRepository.findUserIdByUsername(
      SYSTEM_SEED_USER.username,
    );
    if (!createdUserId) {
      throw new SystemSeedUserUnavailableException();
    }
    return createdUserId;
  }

  private resolveSystemPassword(): string {
    const configuredPassword = this.configService
      .get<string>('SEED_SYSTEM_PASSWORD')
      ?.trim();
    return (
      configuredPassword ||
      randomBytes(GENERATED_PASSWORD_BYTES).toString('base64url')
    );
  }

  private async seedMissingCharacters(systemUserId: string): Promise<number> {
    const requiredSlugs = [
      ...new Set(
        ALL_SYSTEM_SEED_CHARACTERS.flatMap((character) => character.tagSlugs),
      ),
    ];
    const tagIdsBySlug =
      await this.systemSeedRepository.findTagIdsBySlugs(requiredSlugs);

    let createdCount = 0;
    for (const seedCharacter of ALL_SYSTEM_SEED_CHARACTERS) {
      const wasCreated = await this.createCharacterIfMissing(
        systemUserId,
        seedCharacter,
        tagIdsBySlug,
      );
      createdCount += wasCreated ? 1 : 0;
    }
    return createdCount;
  }

  private createCharacterIfMissing(
    systemUserId: string,
    seedCharacter: SeedCharacter,
    tagIdsBySlug: Map<string, string>,
  ): Promise<boolean> {
    const tagIds = seedCharacter.tagSlugs
      .map((slug) => tagIdsBySlug.get(slug))
      .filter((tagId): tagId is string => tagId !== undefined);

    return this.systemSeedRepository.createCharacterIfMissing({
      creatorId: systemUserId,
      name: seedCharacter.name,
      introduction: seedCharacter.introduction,
      personality: seedCharacter.personality,
      welcomeMessage: seedCharacter.welcomeMessage,
      suggestedMode: seedCharacter.suggestedMode,
      visibility: seedCharacter.visibility,
      allowDerivatives: seedCharacter.allowDerivatives,
      avatarSource: seedCharacter.avatarSource,
      avatarReference: seedCharacter.avatarReference,
      tagIds,
      lorebookEntries: seedCharacter.lorebookEntries,
    });
  }
}
