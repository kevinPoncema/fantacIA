import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LorebookEntry } from '../entities/lorebook-entry.entity';

export interface CreateLorebookEntryInput {
  characterId: string;
  title: string;
  content: string;
  keywords: string[];
  priority: number;
  isEnabled: boolean;
}

export interface UpdateLorebookEntryInput {
  title?: string;
  content?: string;
  keywords?: string[];
  priority?: number;
  isEnabled?: boolean;
}

@Injectable()
export class LorebookEntryRepository {
  constructor(
    @InjectRepository(LorebookEntry)
    private readonly ormRepository: Repository<LorebookEntry>,
  ) {}

  findByCharacterId(characterId: string): Promise<LorebookEntry[]> {
    return this.ormRepository.find({
      where: { characterId },
      order: { priority: 'DESC', createdAt: 'ASC' },
    });
  }

  findEnabledByCharacterIds(characterIds: string[]): Promise<LorebookEntry[]> {
    if (characterIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.ormRepository
      .createQueryBuilder('entry')
      .where('entry.characterId IN (:...characterIds)', { characterIds })
      .andWhere('entry.isEnabled = true')
      .orderBy('entry.priority', 'DESC')
      .getMany();
  }

  findByIdAndCharacter(
    entryId: string,
    characterId: string,
  ): Promise<LorebookEntry | null> {
    return this.ormRepository.findOne({
      where: { id: entryId, characterId },
    });
  }

  createEntry(input: CreateLorebookEntryInput): Promise<LorebookEntry> {
    const newEntry = this.ormRepository.create(input);
    return this.ormRepository.save(newEntry);
  }

  async updateEntry(
    entryId: string,
    characterId: string,
    input: UpdateLorebookEntryInput,
  ): Promise<LorebookEntry | null> {
    const updateFields: Partial<LorebookEntry> = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.keywords !== undefined ? { keywords: input.keywords } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
    };

    if (Object.keys(updateFields).length > 0) {
      await this.ormRepository.update(
        { id: entryId, characterId },
        updateFields,
      );
    }

    return this.findByIdAndCharacter(entryId, characterId);
  }

  async deleteEntry(entryId: string, characterId: string): Promise<boolean> {
    const deleteResult = await this.ormRepository.delete({
      id: entryId,
      characterId,
    });
    return (deleteResult.affected ?? 0) > 0;
  }
}
