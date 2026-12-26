import { Injectable } from '@nestjs/common';
import type { CreateTagDto } from '../dto/tag.dto';
import type { Tag } from '../entities/tag.entity';
import {
  TagNotFoundException,
  TagSlugAlreadyExistsException,
} from '../exceptions/tag.exceptions';
import { TagRepository } from '../repositories/tag.repository';
import { normalizeSlug } from './avatar-url.helper';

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

    const existingTag = await this.tagRepository.findBySlug(resolvedSlug);
    if (existingTag) {
      throw new TagSlugAlreadyExistsException();
    }

    const createdTag = await this.tagRepository.createTag(
      trimmedName,
      resolvedSlug,
    );
    return this.toTagView(createdTag);
  }

  async deleteTag(tagId: string): Promise<void> {
    const wasDeleted = await this.tagRepository.deleteById(tagId);
    if (!wasDeleted) {
      throw new TagNotFoundException();
    }
  }

  private toTagView(tag: Tag): TagView {
    return {
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
    };
  }
}
