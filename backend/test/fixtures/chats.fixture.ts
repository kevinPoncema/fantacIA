import type { ChatCharacter } from '../../src/shared/entities/chat-character.entity';
import type { Chat } from '../../src/shared/entities/chat.entity';
import type { MemorySummary } from '../../src/shared/entities/memory-summary.entity';
import type { Message } from '../../src/shared/entities/message.entity';
import {
  buildCharacterEntity,
  TEST_CHARACTER_ID,
  TEST_PERSONA_ID,
} from './characters.fixture';
import { TEST_USER_ID } from './users.fixture';

export const TEST_CHAT_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
export const TEST_CHAT_CHARACTER_ID = '55555555-6666-4777-8888-999999999999';
export const TEST_MESSAGE_ID = 'e1d2c3b4-1111-4222-8333-444455556666';

export function buildChatEntity(overrides: Partial<Chat> = {}): Chat {
  const timestamp = new Date('2026-12-26T20:20:00.000Z');
  return {
    id: TEST_CHAT_ID,
    userId: TEST_USER_ID,
    personaId: TEST_PERSONA_ID,
    personaSnapshot:
      'Nombre: Kael (él). Explorador taciturno que lleva un mapa incompleto.',
    title: 'El archivo bajo la montaña',
    mode: 'standard_chat',
    activeProvider: 'openrouter',
    activeModelKey: 'mimo-v2-6-flash',
    maxOutputTokens: 600,
    diceBiasMode: 'fair',
    lastActivityAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  } as Chat;
}

export function buildChatCharacterEntity(
  overrides: Partial<ChatCharacter> = {},
): ChatCharacter {
  const character = overrides.character ?? buildCharacterEntity();
  return {
    id: TEST_CHAT_CHARACTER_ID,
    chatId: TEST_CHAT_ID,
    characterId: character.id ?? TEST_CHARACTER_ID,
    roleInChat: 'primary',
    isActiveInScene: true,
    localNotes: null,
    character,
    ...overrides,
  } as ChatCharacter;
}

export function buildMessageEntity(overrides: Partial<Message> = {}): Message {
  return {
    id: TEST_MESSAGE_ID,
    chatId: TEST_CHAT_ID,
    chatCharacterId: null,
    sequence: 1,
    senderRole: 'user',
    content: 'Hola, busco respuestas en la biblioteca.',
    status: 'valid',
    providerModelId: null,
    promptTokens: null,
    completionTokens: null,
    estimatedCostUsd: null,
    rpgEvent: null,
    isSummarized: false,
    createdAt: new Date('2026-12-26T20:25:00.000Z'),
    ...overrides,
  } as Message;
}

export function buildMemorySummaryEntity(
  overrides: Partial<MemorySummary> = {},
): MemorySummary {
  return {
    id: '99998888-7777-4666-8555-444433332222',
    chatId: TEST_CHAT_ID,
    summaryText: 'Kael negoció acceso al segundo nivel de la biblioteca.',
    startSequence: 1,
    endSequence: 4,
    tokenCount: 15,
    createdAt: new Date('2026-12-26T20:45:00.000Z'),
    ...overrides,
  } as MemorySummary;
}
