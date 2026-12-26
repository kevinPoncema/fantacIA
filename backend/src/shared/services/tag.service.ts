import { Injectable } from '@nestjs/common';
import { isPostgresUniqueViolation } from '../../common/helpers/pg-error.helper';
import type { CreateTagDto } from '../dto/tag.dto';
import type { Tag } from '../entities/tag.entity';
import {
  InvalidTagSlugException,
  TagInUseException,
  TagNotFoundException,
  TagSlugAlreadyExistsException,
} from '../exceptions/tag.exceptions';
import { TagRepository } from '../repositories/tag.repository';
import { normalizeSlug } from './slug.helper';

export interface TagView {
  id: string;
  name: string;
  slug: string;
}

@Injectable()
export class TagService {
  constructor(private readonly tagRepository: TagRepository) {}

  async listTags(search?: string): Promise<{ items: TagView[] }> {
    const tags = await this.tagRepository.findAll(search);
    return {
      items: tags.map((tag) => this.toTagView(tag)),
    };
  }

  async createTag(dto: CreateTagDto): Promise<TagView> {
    const trimmedName = dto.name.trim();
    const resolvedSlug = normalizeSlug(dto.slug ?? trimmedName);
    if (resolvedSlug.length === 0) {
      throw new InvalidTagSlugException();
    }

    const existingTag = await this.tagRepository.findBySlug(resolvedSlug);
    if (existingTag) {
      throw new TagSlugAlreadyExistsException();
    }

    try {
      const createdTag = await this.tagRepository.createTag(
        trimmedName,
        resolvedSlug,
      );
      return this.toTagView(createdTag);
    } catch (caughtError: unknown) {
      if (isPostgresUniqueViolation(caughtError)) {
        throw new TagSlugAlreadyExistsException();
      }
      throw caughtError;
    }
  }

  async deleteTag(userId: string, tagId: string): Promise<void> {
    const existingTag = await this.tagRepository.findById(tagId);
    if (!existingTag) {
      throw new TagNotFoundException();
    }

    const isUsedByOthers = await this.tagRepository.isUsedByOtherUsers(
      tagId,
      userId,
    );
    if (isUsedByOthers) {
      throw new TagInUseException();
    }

    await this.tagRepository.deleteById(tagId);
  }

  private toTagView(tag: Tag): TagView {
    return {
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
    };
  }
}
