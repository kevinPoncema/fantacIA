import type { Character } from '../../src/shared/entities/character.entity';
import type { LorebookEntry } from '../../src/shared/entities/lorebook-entry.entity';
import type { Persona } from '../../src/shared/entities/persona.entity';
import type { Tag } from '../../src/shared/entities/tag.entity';
import { TEST_USER_ID } from './users.fixture';

export const TEST_CHARACTER_ID = 'c7b8a9d0-1234-4567-89ab-cdef01234567';
export const TEST_SECOND_CHARACTER_ID = 'd8c9b0e1-2345-4678-9abc-def012345678';
export const TEST_TAG_ID = 'a1b2c3d4-1111-4222-8333-999988887777';
export const TEST_PERSONA_ID = '11111111-2222-4333-8444-555555555555';
export const TEST_LOREBOOK_ID = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';

export function buildCharacterEntity(
  overrides: Partial<Character> = {},
): Character {
  const timestamp = new Date('2026-12-26T20:12:00.000Z');
  return {
    id: TEST_CHARACTER_ID,
    creatorId: TEST_USER_ID,
    name: 'Lyra de Ceniza',
    introduction: 'SECRET_INTRODUCTION_FOR_CARDS_ONLY',
    personality: 'Analítica, serena y protectora con los archivos prohibidos.',
    welcomeMessage: '*Cierra un tomo polvoriento al escuchar tus pasos.*',
    suggestedMode: 'standard_chat',
    visibility: 'public',
    allowDerivatives: true,
    status: 'active',
    avatarSource: 'external_url',
    avatarReference: 'https://cdn.ejemplo.com/lyra.png',
    imageGenerationMeta: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  } as Character;
}

export function buildTagEntity(overrides: Partial<Tag> = {}): Tag {
  return {
    id: TEST_TAG_ID,
    name: 'Fantasía',
    slug: 'fantasia',
    ...overrides,
  } as Tag;
}

export function buildPersonaEntity(overrides: Partial<Persona> = {}): Persona {
  const timestamp = new Date('2026-12-26T20:05:00.000Z');
  return {
    id: TEST_PERSONA_ID,
    userId: TEST_USER_ID,
    name: 'Kael',
    pronouns: 'él',
    description: 'Explorador taciturno que lleva un mapa incompleto.',
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  } as Persona;
}

export function buildLorebookEntryEntity(
  overrides: Partial<LorebookEntry> = {},
): LorebookEntry {
  const timestamp = new Date('2026-12-26T20:14:00.000Z');
  return {
    id: TEST_LOREBOOK_ID,
    characterId: TEST_CHARACTER_ID,
    title: 'El Sello de Ceniza',
    content: 'El sello solo se abre pronunciando el juramento de los tres archiveros.',
    keywords: ['sello', 'juramento', 'puerta'],
    priority: 10,
    isEnabled: true,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  } as LorebookEntry;
}

export function buildCreateCharacterPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name: 'Lyra de Ceniza',
    introduction: 'SECRET_INTRODUCTION_FOR_CARDS_ONLY',
    personality: 'Analítica, serena y protectora con los archivos prohibidos.',
    welcomeMessage: '*Cierra un tomo polvoriento al escuchar tus pasos.*',
    suggestedMode: 'standard_chat',
    visibility: 'public',
    allowDerivatives: true,
    avatarSource: 'external_url',
    avatarReference: 'https://cdn.ejemplo.com/lyra.png',
    imageGenerationMeta: null,
    tagIds: [],
    ...overrides,
  };
}
