import { LorebookMatcherService } from '../../../src/shared/services/lorebook-matcher.service';
import { buildLorebookEntryEntity } from '../../fixtures/characters.fixture';

describe('LorebookMatcherService', () => {
  const matcher = new LorebookMatcherService();

  it('U-LOM-01: matches accent- and case-insensitively and sorts matched entries by priority DESC', () => {
    const lowPriority = buildLorebookEntryEntity({
      id: 'entry-low',
      title: 'Baja',
      keywords: ['corazon'],
      priority: 5,
    });
    const highPriority = buildLorebookEntryEntity({
      id: 'entry-high',
      title: 'Alta',
      keywords: ['PIEDRA'],
      priority: 25,
    });
    const unmatched = buildLorebookEntryEntity({
      id: 'entry-miss',
      title: 'Sin coincidencia',
      keywords: ['dragón'],
      priority: 50,
    });

    const matched = matcher.matchRelevantEntries(
      [lowPriority, highPriority, unmatched],
      ['Hallamos el CORAZÓN de piedra antigua.'],
    );

    expect(matched.map((entry) => entry.id)).toEqual([
      'entry-high',
      'entry-low',
    ]);
  });

  it('U-LOM-02: ignores disabled entries and blank keywords and treats regex metacharacters as literal strings', () => {
    const disabledEntry = buildLorebookEntryEntity({
      id: 'entry-disabled',
      keywords: ['sello'],
      isEnabled: false,
    });
    const blankKeywordsEntry = buildLorebookEntryEntity({
      id: 'entry-blank',
      keywords: ['', '   '],
      isEnabled: true,
    });
    const regexCharsEntry = buildLorebookEntryEntity({
      id: 'entry-regex',
      keywords: ['(a+)+$'],
      isEnabled: true,
    });

    const matched = matcher.matchRelevantEntries(
      [disabledEntry, blankKeywordsEntry, regexCharsEntry],
      [`El sello contiene el símbolo (a+)+$ y ${'a'.repeat(5_000)}!`],
    );

    expect(matched.map((entry) => entry.id)).toEqual(['entry-regex']);
    expect(matcher.matchRelevantEntries([regexCharsEntry], ['   '])).toEqual([]);
  });
});
