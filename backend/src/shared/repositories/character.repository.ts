import { Injectable } from '@nestjs/common';
import {
  buildAccentInsensitiveSqlExpression,
  normalizeSearchPattern,
} from './search-normalize.helper';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { CharacterTag } from '../entities/character-tag.entity';
import { Character } from '../entities/character.entity';
import type {
  AvatarSource,
  CharacterStatus,
  ChatMode,
  CharacterVisibility,
  ImageGenerationMeta,
} from '../entities/domain.types';
import { LorebookEntry } from '../entities/lorebook-entry.entity';
import { Tag } from '../entities/tag.entity';

export type CharacterListScope = 'all' | 'public' | 'mine';

export interface FindCharactersQuery {
  userId: string;
  scope: CharacterListScope;
  status: CharacterStatus;
  suggestedMode?: ChatMode;
  tagSlugs: string[];
  search?: string;
  page: number;
  limit: number;
}

export interface CreateCharacterInput {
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
  imageGenerationMeta: ImageGenerationMeta | null;
  tagIds: string[];
}

export interface UpdateCharacterInput {
  name?: string;
  introduction?: string;
  personality?: string;
  welcomeMessage?: string;
  suggestedMode?: ChatMode;
  visibility?: CharacterVisibility;
  allowDerivatives?: boolean;
  avatarSource?: AvatarSource;
  avatarReference?: string;
  imageGenerationMeta?: ImageGenerationMeta | null;
  tagIds?: string[];
}

@Injectable()
export class CharacterRepository {
  constructor(
    @InjectRepository(Character)
    private readonly characterOrmRepository: Repository<Character>,
    @InjectRepository(CharacterTag)
    private readonly characterTagOrmRepository: Repository<CharacterTag>,
    @InjectRepository(LorebookEntry)
    private readonly lorebookOrmRepository: Repository<LorebookEntry>,
    private readonly dataSource: DataSource,
  ) {}

  findById(characterId: string): Promise<Character | null> {
    return this.characterOrmRepository.findOne({ where: { id: characterId } });
  }

  existsPublicByAvatarReference(avatarReference: string): Promise<boolean> {
    return this.characterOrmRepository.exists({
      where: {
        avatarReference,
        visibility: 'public',
      },
    });
  }

  async findPaginated(
    query: FindCharactersQuery,
  ): Promise<{ items: Character[]; total: number }> {
    const queryBuilder = this.characterOrmRepository
      .createQueryBuilder('character')
      .distinct(true)
      .addSelect(
        'CASE WHEN character.creatorId = :viewerId THEN 0 ELSE 1 END',
        'owner_priority',
      )
      .orderBy('owner_priority', 'ASC')
      .addOrderBy('character.createdAt', 'DESC')
      .setParameter('viewerId', query.userId);

    this.applyScopeFilter(queryBuilder, query);
    this.applyOptionalFilters(queryBuilder, query);

    const offset = (query.page - 1) * query.limit;
    const [items, total] = await queryBuilder
      .skip(offset)
      .take(query.limit)
      .getManyAndCount();

    return { items, total };
  }

  async findTagsByCharacterIds(
    characterIds: string[],
  ): Promise<Map<string, Tag[]>> {
    const tagsByCharacterId = new Map<string, Tag[]>();
    if (characterIds.length === 0) {
      return tagsByCharacterId;
    }

    const links = await this.characterTagOrmRepository.find({
      where: { characterId: In(characterIds) },
      relations: { tag: true },
    });

    for (const link of links) {
      const existingTags = tagsByCharacterId.get(link.characterId) ?? [];
      existingTags.push(link.tag);
      tagsByCharacterId.set(link.characterId, existingTags);
    }

    return tagsByCharacterId;
  }

  countLorebookEntries(characterId: string): Promise<number> {
    return this.lorebookOrmRepository.count({ where: { characterId } });
  }

  async createWithTags(input: CreateCharacterInput): Promise<Character> {
    return this.dataSource.transaction(async (entityManager) => {
      const characterEntity = entityManager.create(Character, {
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
        imageGenerationMeta: input.imageGenerationMeta,
      });
      const savedCharacter = await entityManager.save(Character, characterEntity);

      if (input.tagIds.length > 0) {
        const tagLinks = input.tagIds.map((tagId) =>
          entityManager.create(CharacterTag, {
            characterId: savedCharacter.id,
            tagId,
          }),
        );
        await entityManager.save(CharacterTag, tagLinks);
      }

      return savedCharacter;
    });
  }

  async updateWithOptionalTags(
    characterId: string,
    input: UpdateCharacterInput,
  ): Promise<Character | null> {
    return this.dataSource.transaction(async (entityManager) => {
      const updateFields: Partial<Character> = {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.introduction !== undefined
          ? { introduction: input.introduction }
          : {}),
        ...(input.personality !== undefined
          ? { personality: input.personality }
          : {}),
        ...(input.welcomeMessage !== undefined
          ? { welcomeMessage: input.welcomeMessage }
          : {}),
        ...(input.suggestedMode !== undefined
          ? { suggestedMode: input.suggestedMode }
          : {}),
        ...(input.visibility !== undefined
          ? { visibility: input.visibility }
          : {}),
        ...(input.allowDerivatives !== undefined
          ? { allowDerivatives: input.allowDerivatives }
          : {}),
        ...(input.avatarSource !== undefined
          ? { avatarSource: input.avatarSource }
          : {}),
        ...(input.avatarReference !== undefined
          ? { avatarReference: input.avatarReference }
          : {}),
        ...(input.imageGenerationMeta !== undefined
          ? { imageGenerationMeta: input.imageGenerationMeta }
          : {}),
      };

      if (Object.keys(updateFields).length > 0) {
        await entityManager.update(Character, { id: characterId }, updateFields);
      }

      if (input.tagIds !== undefined) {
        await entityManager.delete(CharacterTag, { characterId });
        if (input.tagIds.length > 0) {
          const replacementLinks = input.tagIds.map((tagId) =>
            entityManager.create(CharacterTag, { characterId, tagId }),
          );
          await entityManager.save(CharacterTag, replacementLinks);
        }
      }

      return entityManager.findOne(Character, { where: { id: characterId } });
    });
  }

  async updateStatus(
    characterId: string,
    status: CharacterStatus,
  ): Promise<Character | null> {
    await this.characterOrmRepository.update({ id: characterId }, { status });
    return this.findById(characterId);
  }

  private applyScopeFilter(
    queryBuilder: ReturnType<Repository<Character>['createQueryBuilder']>,
    query: FindCharactersQuery,
  ): void {
    if (query.scope === 'public') {
      queryBuilder.andWhere(
        'character.visibility = :publicVisibility AND character.status = :activeStatus',
        { publicVisibility: 'public', activeStatus: 'active' },
      );
      return;
    }

    if (query.scope === 'mine') {
      queryBuilder.andWhere(
        'character.creatorId = :userId AND character.status = :status',
        { userId: query.userId, status: query.status },
      );
      return;
    }

    queryBuilder.andWhere(
      '((character.visibility = :publicVisibility AND character.status = :activeStatus) OR (character.creatorId = :userId AND character.status = :status))',
      {
        publicVisibility: 'public',
        activeStatus: 'active',
        userId: query.userId,
        status: query.status,
      },
    );
  }

  private applyOptionalFilters(
    queryBuilder: ReturnType<Repository<Character>['createQueryBuilder']>,
    query: FindCharactersQuery,
  ): void {
    if (query.suggestedMode) {
      queryBuilder.andWhere('character.suggestedMode = :suggestedMode', {
        suggestedMode: query.suggestedMode,
      });
    }

    const trimmedSearch = query.search?.trim();
    if (trimmedSearch) {
      const nameExpr = buildAccentInsensitiveSqlExpression('character.name');
      const introExpr = buildAccentInsensitiveSqlExpression(
        'character.introduction',
      );
      queryBuilder.andWhere(
        `(${nameExpr} LIKE :pattern OR ${introExpr} LIKE :pattern)`,
        { pattern: normalizeSearchPattern(trimmedSearch) },
      );
    }

    if (query.tagSlugs.length > 0) {
      queryBuilder
        .innerJoin(
          CharacterTag,
          'characterTagFilter',
          'characterTagFilter.characterId = character.id',
        )
        .innerJoin(
          Tag,
          'tagFilter',
          'tagFilter.id = characterTagFilter.tagId AND tagFilter.slug IN (:...tagSlugs)',
          { tagSlugs: query.tagSlugs },
        );
    }
  }
}
