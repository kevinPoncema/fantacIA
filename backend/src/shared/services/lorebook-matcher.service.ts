import { Injectable } from '@nestjs/common';
import type { LorebookEntry } from '../entities/lorebook-entry.entity';

@Injectable()
export class LorebookMatcherService {
  matchRelevantEntries(
    entries: LorebookEntry[],
    recentMessageTexts: string[],
  ): LorebookEntry[] {
    if (entries.length === 0 || recentMessageTexts.length === 0) {
      return [];
    }

    const normalizedCorpus = this.normalizeText(recentMessageTexts.join('\n'));
    if (normalizedCorpus.length === 0) {
      return [];
    }

    return entries
      .filter((entry) => entry.isEnabled)
      .filter((entry) => this.matchesAnyKeyword(entry.keywords, normalizedCorpus))
      .sort((leftEntry, rightEntry) => rightEntry.priority - leftEntry.priority);
  }

  private matchesAnyKeyword(
    keywords: string[],
    normalizedCorpus: string,
  ): boolean {
    return keywords.some((rawKeyword) => {
      const normalizedKeyword = this.normalizeText(rawKeyword);
      return (
        normalizedKeyword.length > 0 &&
        normalizedCorpus.includes(normalizedKeyword)
      );
    });
  }

  private normalizeText(rawText: string): string {
    return rawText
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }
}
