import { Injectable } from '@nestjs/common';
import { clampPositiveInt } from '../../common/helpers/pagination.helper';
import type { CreateCharacterDto, UpdateCharacterDto } from '../dto/character.dto';
import type { Character } from '../entities/character.entity';
import type {
  AvatarSource,
  CharacterStatus,
  CharacterVisibility,
  ChatMode,
  ImageGenerationMeta,
} from '../entities/domain.types';
import type { Tag } from '../entities/tag.entity';
import {
  CharacterForbiddenException,
  CharacterNotFoundException,
  CharacterPrivateException,
} from '../exceptions/character.exceptions';
import { InvalidTagIdsException } from '../exceptions/tag.exceptions';
import {
  CharacterRepository,
  type CharacterListScope,
} from '../repositories/character.repository';
import { TagRepository } from '../repositories/tag.repository';
import { resolveAvatarUrl } from './avatar-url.helper';
import { StorageService } from './storage.service';

export interface CharacterTagView {
  id: string;
  name: string;
  slug: string;
}

export interface CharacterView {
  id: string;
  creatorId: string;
  name: string;
  introduction: string;
  personality: string;
  welcomeMessage: string;
  suggestedMode: ChatMode;
  visibility: CharacterVisibility;
  allowDerivatives: boolean;
  status: CharacterStatus;
  avatarSource: AvatarSource;
  avatarReference: string;
  avatarUrl: string;
  imageGenerationMeta: ImageGenerationMeta | null;
  tags: CharacterTagView[];
  lorebookEntryCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CharacterStatusView {
  id: string;
  status: CharacterStatus;
  updatedAt: string;
}

export interface ListCharactersInput {
  userId: string;
  scope?: CharacterListScope;
  status?: CharacterStatus;
  suggestedMode?: ChatMode;
  tagSlugs?: string[];
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedCharactersView {
  items: CharacterView[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

@Injectable()
export class CharacterService {
  constructor(
    private readonly characterRepository: CharacterRepository,
    private readonly tagRepository: TagRepository,
    private readonly storageService: StorageService,
  ) {}

  async listCharacters(
    input: ListCharactersInput,
  ): Promise<PaginatedCharactersView> {
    const page = clampPositiveInt(input.page, 1, 10_000);
    const limit = clampPositiveInt(input.limit, 20, 100);
    const scope: CharacterListScope = input.scope ?? 'all';
    const status: CharacterStatus = input.status ?? 'active';

    const { items, total } = await this.characterRepository.findPaginated({
      userId: input.userId,
      scope,
      status,
      suggestedMode: input.suggestedMode,
      tagSlugs: input.tagSlugs ?? [],
      search: input.search,
      page,
      limit,
    });

    const tagsByCharacterId =
      await this.characterRepository.findTagsByCharacterIds(
        items.map((character) => character.id),
      );

    return {
      items: items.map((character) =>
        this.toCharacterView(
          character,
          tagsByCharacterId.get(character.id) ?? [],
        ),
      ),
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async createCharacter(
    userId: string,
    dto: CreateCharacterDto,
  ): Promise<CharacterView> {
    const trimmedAvatarReference = dto.avatarReference.trim();
    this.validateAvatarConfiguration(dto.avatarSource, trimmedAvatarReference);
    const uniqueTagIds = this.deduplicateIds(dto.tagIds ?? []);
    const tags = await this.resolveAndValidateTags(uniqueTagIds);

    const createdCharacter = await this.characterRepository.createWithTags({
      creatorId: userId,
      name: dto.name.trim(),
      introduction: dto.introduction.trim(),
      personality: dto.personality.trim(),
      welcomeMessage: dto.welcomeMessage.trim(),
      suggestedMode: dto.suggestedMode,
      visibility: dto.visibility,
      allowDerivatives: dto.allowDerivatives ?? false,
      avatarSource: dto.avatarSource,
      avatarReference: trimmedAvatarReference,
      imageGenerationMeta: dto.imageGenerationMeta ?? null,
      tagIds: uniqueTagIds,
    });

    return this.toCharacterView(createdCharacter, tags);
  }

  async getCharacter(
    userId: string,
    characterId: string,
  ): Promise<CharacterView> {
    const character = await this.getReadableCharacter(userId, characterId);
    const [tagsByCharacterId, lorebookEntryCount] = await Promise.all([
      this.characterRepository.findTagsByCharacterIds([character.id]),
      this.characterRepository.countLorebookEntries(character.id),
    ]);

    return this.toCharacterView(
      character,
      tagsByCharacterId.get(character.id) ?? [],
      lorebookEntryCount,
    );
  }

  async updateCharacter(
    userId: string,
    characterId: string,
    dto: UpdateCharacterDto,
  ): Promise<CharacterView> {
    const existingCharacter = await this.getOwnedCharacter(userId, characterId);

    const effectiveAvatarSource =
      dto.avatarSource ?? existingCharacter.avatarSource;
    const effectiveAvatarReference =
      dto.avatarReference !== undefined
        ? dto.avatarReference.trim()
        : existingCharacter.avatarReference;
    if (dto.avatarSource !== undefined || dto.avatarReference !== undefined) {
      this.validateAvatarConfiguration(
        effectiveAvatarSource,
        effectiveAvatarReference,
      );
    }

    const uniqueTagIds =
      dto.tagIds === undefined ? undefined : this.deduplicateIds(dto.tagIds);
    if (uniqueTagIds !== undefined) {
      await this.resolveAndValidateTags(uniqueTagIds);
    }

    const updatedCharacter =
      await this.characterRepository.updateWithOptionalTags(characterId, {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.introduction !== undefined
          ? { introduction: dto.introduction.trim() }
          : {}),
        ...(dto.personality !== undefined
          ? { personality: dto.personality.trim() }
          : {}),
        ...(dto.welcomeMessage !== undefined
          ? { welcomeMessage: dto.welcomeMessage.trim() }
          : {}),
        ...(dto.suggestedMode !== undefined
          ? { suggestedMode: dto.suggestedMode }
          : {}),
        ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
        ...(dto.allowDerivatives !== undefined
          ? { allowDerivatives: dto.allowDerivatives }
          : {}),
        ...(dto.avatarSource !== undefined
          ? { avatarSource: dto.avatarSource }
          : {}),
        ...(dto.avatarReference !== undefined
          ? { avatarReference: dto.avatarReference.trim() }
          : {}),
        ...(dto.imageGenerationMeta !== undefined
          ? { imageGenerationMeta: dto.imageGenerationMeta }
          : {}),
        ...(uniqueTagIds !== undefined ? { tagIds: uniqueTagIds } : {}),
      });

    if (!updatedCharacter) {
      throw new CharacterNotFoundException();
    }

    const tagsByCharacterId =
      await this.characterRepository.findTagsByCharacterIds([
        updatedCharacter.id,
      ]);

    return this.toCharacterView(
      updatedCharacter,
      tagsByCharacterId.get(updatedCharacter.id) ?? [],
    );
  }

  async archiveCharacter(
    userId: string,
    characterId: string,
  ): Promise<CharacterStatusView> {
    await this.getOwnedCharacter(userId, characterId);
    const archivedCharacter = await this.characterRepository.updateStatus(
      characterId,
      'archived',
    );
    if (!archivedCharacter) {
      throw new CharacterNotFoundException();
    }

    return {
      id: archivedCharacter.id,
      status: archivedCharacter.status,
      updatedAt: archivedCharacter.updatedAt.toISOString(),
    };
  }

  async restoreCharacter(
    userId: string,
    characterId: string,
  ): Promise<CharacterStatusView> {
    await this.getOwnedCharacter(userId, characterId);
    const restoredCharacter = await this.characterRepository.updateStatus(
      characterId,
      'active',
    );
    if (!restoredCharacter) {
      throw new CharacterNotFoundException();
    }

    return {
      id: restoredCharacter.id,
      status: restoredCharacter.status,
      updatedAt: restoredCharacter.updatedAt.toISOString(),
    };
  }

  async getReadableCharacter(
    userId: string,
    characterId: string,
  ): Promise<Character> {
    const character = await this.characterRepository.findById(characterId);
    if (!character) {
      throw new CharacterNotFoundException();
    }
    if (character.visibility === 'private' && character.creatorId !== userId) {
      throw new CharacterPrivateException();
    }
    return character;
  }

  async getOwnedCharacter(
    userId: string,
    characterId: string,
  ): Promise<Character> {
    const character = await this.characterRepository.findById(characterId);
    if (!character) {
      throw new CharacterNotFoundException();
    }
    if (character.creatorId !== userId) {
      throw new CharacterForbiddenException();
    }
    return character;
  }

  private validateAvatarConfiguration(
    avatarSource: AvatarSource,
    avatarReference: string,
  ): void {
    if (avatarSource === 's3_storage' || avatarSource === 'ai_generated') {
      this.storageService.assertEnabled();
      this.storageService.validateObjectPath(avatarReference);
    }
  }

  private async resolveAndValidateTags(tagIds: string[]): Promise<Tag[]> {
    if (tagIds.length === 0) {
      return [];
    }
    const foundTags = await this.tagRepository.findByIds(tagIds);
    if (foundTags.length !== tagIds.length) {
      throw new InvalidTagIdsException();
    }
    return foundTags;
  }

  private deduplicateIds(ids: string[]): string[] {
    return [...new Set(ids)];
  }

  private toCharacterView(
    character: Character,
    tags: Tag[],
    lorebookEntryCount?: number,
  ): CharacterView {
    return {
      id: character.id,
      creatorId: character.creatorId,
      name: character.name,
      introduction: character.introduction,
      personality: character.personality,
      welcomeMessage: character.welcomeMessage,
      suggestedMode: character.suggestedMode,
      visibility: character.visibility,
      allowDerivatives: character.allowDerivatives,
      status: character.status,
      avatarSource: character.avatarSource,
      avatarReference: character.avatarReference,
      avatarUrl: resolveAvatarUrl(
        character.avatarSource,
        character.avatarReference,
      ),
      imageGenerationMeta: character.imageGenerationMeta,
      tags: tags.map((tag) => ({
        id: tag.id,
        name: tag.name,
        slug: tag.slug,
      })),
      ...(lorebookEntryCount !== undefined ? { lorebookEntryCount } : {}),
      createdAt: character.createdAt.toISOString(),
      updatedAt: character.updatedAt.toISOString(),
    };
  }
}
