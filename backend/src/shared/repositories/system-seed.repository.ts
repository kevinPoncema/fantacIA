import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { CharacterTag } from '../entities/character-tag.entity';
import { Character } from '../entities/character.entity';
import type {
  AvatarSource,
  CharacterVisibility,
  ChatMode,
} from '../entities/domain.types';
import { LorebookEntry } from '../entities/lorebook-entry.entity';
import { Tag } from '../entities/tag.entity';
import { User } from '../entities/user.entity';

export interface InsertSystemUserInput {
  username: string;
  email: string;
  passwordHash: string;
  avatarUrl: string;
}

export interface InsertSystemTagInput {
  name: string;
  slug: string;
}

export interface InsertSystemLorebookEntryInput {
  title: string;
  content: string;
  keywords: string[];
  priority: number;
  isEnabled: boolean;
}

export interface InsertSystemCharacterInput {
  creatorId: string;
  name: string;
  introduction: string;
  personality: string;
  welcomeMessage: string;
  suggestedMode: ChatMode;
  visibility: CharacterVisibility;
  allowDerivatives: boolean;
  avatarSource: AvatarSource;
  avatarReference: string;
  tagIds: string[];
  lorebookEntries: InsertSystemLorebookEntryInput[];
}

@Injectable()
export class SystemSeedRepository {
  constructor(
    @InjectRepository(User)
    private readonly userOrmRepository: Repository<User>,
    @InjectRepository(Tag)
    private readonly tagOrmRepository: Repository<Tag>,
    private readonly dataSource: DataSource,
  ) {}

  findUserIdByUsername(username: string): Promise<string | null> {
    return this.userOrmRepository
      .findOne({ where: { username }, select: { id: true } })
      .then((user) => user?.id ?? null);
  }

  async insertUserIfMissing(input: InsertSystemUserInput): Promise<void> {
    await this.userOrmRepository
      .createQueryBuilder()
      .insert()
      .into(User)
      .values({
        username: input.username,
        email: input.email,
        passwordHash: input.passwordHash,
        avatarUrl: input.avatarUrl,
      })
      .orIgnore()
      .execute();
  }

  async insertTagsIfMissing(tags: readonly InsertSystemTagInput[]): Promise<void> {
    if (tags.length === 0) {
      return;
    }
    await this.tagOrmRepository
      .createQueryBuilder()
      .insert()
      .into(Tag)
      .values(tags.map((tag) => ({ name: tag.name, slug: tag.slug })))
      .orIgnore()
      .execute();
  }

  async findTagIdsBySlugs(slugs: string[]): Promise<Map<string, string>> {
    if (slugs.length === 0) {
      return new Map();
    }
    const tags = await this.tagOrmRepository.find({
      where: { slug: In(slugs) },
    });
    return new Map(tags.map((tag) => [tag.slug, tag.id]));
  }

  async createCharacterIfMissing(
    input: InsertSystemCharacterInput,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (entityManager) => {
      const existingCharacter = await entityManager.findOne(Character, {
        where: { creatorId: input.creatorId, name: input.name },
      });
      if (existingCharacter) {
        if (existingCharacter.avatarReference !== input.avatarReference) {
          await entityManager.update(
            Character,
            { id: existingCharacter.id },
            {
              avatarSource: input.avatarSource,
              avatarReference: input.avatarReference,
            },
          );
        }
        return false;
      }

      const savedCharacter = await entityManager.save(
        Character,
        entityManager.create(Character, {
          creatorId: input.creatorId,
          name: input.name,
          introduction: input.introduction,
          personality: input.personality,
          welcomeMessage: input.welcomeMessage,
          suggestedMode: input.suggestedMode,
          visibility: input.visibility,
          allowDerivatives: input.allowDerivatives,
          status: 'active',
          avatarSource: input.avatarSource,
          avatarReference: input.avatarReference,
          imageGenerationMeta: null,
        }),
      );

      if (input.tagIds.length > 0) {
        await entityManager.save(
          CharacterTag,
          input.tagIds.map((tagId) =>
            entityManager.create(CharacterTag, {
              characterId: savedCharacter.id,
              tagId,
            }),
          ),
        );
      }

      if (input.lorebookEntries.length > 0) {
        await entityManager.save(
          LorebookEntry,
          input.lorebookEntries.map((entry) =>
            entityManager.create(LorebookEntry, {
              characterId: savedCharacter.id,
              title: entry.title,
              content: entry.content,
              keywords: entry.keywords,
              priority: entry.priority,
              isEnabled: entry.isEnabled,
            }),
          ),
        );
      }

      return true;
    });
  }
}
