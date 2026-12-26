import { Injectable } from '@nestjs/common';
import type {
  CreateLorebookEntryDto,
  UpdateLorebookEntryDto,
} from '../dto/lorebook.dto';
import type { LorebookEntry } from '../entities/lorebook-entry.entity';
import { LorebookEntryNotFoundException } from '../exceptions/lorebook-entry.exceptions';
import { LorebookEntryRepository } from '../repositories/lorebook-entry.repository';
import { CharacterService } from './character.service';

export interface LorebookEntryView {
  id: string;
  characterId: string | null;
  title: string;
  content: string;
  keywords: string[];
  priority: number;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class LorebookService {
  constructor(
    private readonly lorebookEntryRepository: LorebookEntryRepository,
    private readonly characterService: CharacterService,
  ) {}

  async listEntries(
    userId: string,
    characterId: string,
  ): Promise<{ items: LorebookEntryView[] }> {
    await this.characterService.getReadableCharacter(userId, characterId);
    const entries =
      await this.lorebookEntryRepository.findByCharacterId(characterId);
    return {
      items: entries.map((entry) => this.toEntryView(entry)),
    };
  }

  async createEntry(
    userId: string,
    characterId: string,
    dto: CreateLorebookEntryDto,
  ): Promise<LorebookEntryView> {
    await this.characterService.getOwnedCharacter(userId, characterId);
    const createdEntry = await this.lorebookEntryRepository.createEntry({
      characterId,
      title: dto.title.trim(),
      content: dto.content.trim(),
      keywords: this.normalizeKeywords(dto.keywords ?? []),
      priority: dto.priority ?? 10,
      isEnabled: dto.isEnabled ?? true,
    });
    return this.toEntryView(createdEntry);
  }

  async updateEntry(
    userId: string,
    characterId: string,
    entryId: string,
    dto: UpdateLorebookEntryDto,
  ): Promise<LorebookEntryView> {
    await this.characterService.getOwnedCharacter(userId, characterId);
    await this.assertEntryExists(entryId, characterId);

    const updatedEntry = await this.lorebookEntryRepository.updateEntry(
      entryId,
      characterId,
      {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.content !== undefined ? { content: dto.content.trim() } : {}),
        ...(dto.keywords !== undefined
          ? { keywords: this.normalizeKeywords(dto.keywords) }
          : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.isEnabled !== undefined ? { isEnabled: dto.isEnabled } : {}),
      },
    );
    if (!updatedEntry) {
      throw new LorebookEntryNotFoundException();
    }
    return this.toEntryView(updatedEntry);
  }

  async deleteEntry(
    userId: string,
    characterId: string,
    entryId: string,
  ): Promise<void> {
    await this.characterService.getOwnedCharacter(userId, characterId);
    const wasDeleted = await this.lorebookEntryRepository.deleteEntry(
      entryId,
      characterId,
    );
    if (!wasDeleted) {
      throw new LorebookEntryNotFoundException();
    }
  }

  private async assertEntryExists(
    entryId: string,
    characterId: string,
  ): Promise<LorebookEntry> {
    const entry = await this.lorebookEntryRepository.findByIdAndCharacter(
      entryId,
      characterId,
    );
    if (!entry) {
      throw new LorebookEntryNotFoundException();
    }
    return entry;
  }

  private normalizeKeywords(rawKeywords: string[]): string[] {
    const cleanedKeywords = rawKeywords
      .map((keyword) => keyword.trim())
      .filter((keyword) => keyword.length > 0);
    return [...new Set(cleanedKeywords)];
  }

  private toEntryView(entry: LorebookEntry): LorebookEntryView {
    return {
      id: entry.id,
      characterId: entry.characterId,
      title: entry.title,
      content: entry.content,
      keywords: entry.keywords,
      priority: entry.priority,
      isEnabled: entry.isEnabled,
      createdAt: entry.createdAt.toISOString(),
      updatedAt: entry.updatedAt.toISOString(),
    };
  }
}
