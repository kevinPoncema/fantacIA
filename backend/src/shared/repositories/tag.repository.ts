import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Tag } from '../entities/tag.entity';

@Injectable()
export class TagRepository {
  constructor(
    @InjectRepository(Tag)
    private readonly ormRepository: Repository<Tag>,
  ) {}

  findAll(search?: string): Promise<Tag[]> {
    const queryBuilder = this.ormRepository
      .createQueryBuilder('tag')
      .orderBy('tag.name', 'ASC');

    const trimmedSearch = search?.trim();
    if (trimmedSearch) {
      queryBuilder.where(
        'LOWER(tag.name) LIKE :pattern OR LOWER(tag.slug) LIKE :pattern',
        { pattern: `%${trimmedSearch.toLowerCase()}%` },
      );
    }

    return queryBuilder.getMany();
  }

  findById(tagId: string): Promise<Tag | null> {
    return this.ormRepository.findOne({ where: { id: tagId } });
  }

  findByIds(tagIds: string[]): Promise<Tag[]> {
    if (tagIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.ormRepository.find({ where: { id: In(tagIds) } });
  }

  findBySlug(slug: string): Promise<Tag | null> {
    return this.ormRepository.findOne({ where: { slug } });
  }

  createTag(name: string, slug: string): Promise<Tag> {
    const newTag = this.ormRepository.create({ name, slug });
    return this.ormRepository.save(newTag);
  }

  async deleteById(tagId: string): Promise<boolean> {
    const deleteResult = await this.ormRepository.delete({ id: tagId });
    return (deleteResult.affected ?? 0) > 0;
  }
}
