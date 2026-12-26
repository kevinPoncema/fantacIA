import type { AiAdapterFactory } from '../../../src/ai/adapters/ai-adapter.factory';
import { InvalidModelForProviderException } from '../../../src/ai/exceptions/ai-provider.exceptions';
import { AiService } from '../../../src/ai/services/ai.service';
import {
  CharacterArchivedException,
  CharacterPrivateException,
} from '../../../src/shared/exceptions/character.exceptions';
import { CharacterAlreadyInChatException } from '../../../src/shared/exceptions/chat-character.exceptions';
import { InvalidMaxOutputTokensException } from '../../../src/shared/exceptions/chat.exceptions';
import type { ChatCharacterRepository } from '../../../src/shared/repositories/chat-character.repository';
import type { ChatRepository } from '../../../src/shared/repositories/chat.repository';
import type { MemorySummaryRepository } from '../../../src/shared/repositories/memory-summary.repository';
import type { MessageRepository } from '../../../src/shared/repositories/message.repository';
import type { CharacterService } from '../../../src/shared/services/character.service';
import { ChatBaseService } from '../../../src/shared/services/chat-base.service';
import {
  buildCharacterEntity,
  TEST_CHARACTER_ID,
} from '../../fixtures/characters.fixture';
import {
  buildChatCharacterEntity,
  buildChatEntity,
  TEST_CHAT_ID,
} from '../../fixtures/chats.fixture';
import { TEST_USER_ID } from '../../fixtures/users.fixture';

describe('ChatBaseService', () => {
  function buildService(options?: {
    chatRepository?: Partial<ChatRepository>;
    chatCharacterRepository?: Partial<ChatCharacterRepository>;
    messageRepository?: Partial<MessageRepository>;
    characterService?: Partial<CharacterService>;
  }) {
    const chatRepository = {
      findOwnedById: jest.fn().mockResolvedValue(buildChatEntity()),
      updateSettings: jest.fn().mockResolvedValue(buildChatEntity()),
      deleteOwnedById: jest.fn().mockResolvedValue(true),
      findPaginatedByUser: jest
        .fn()
        .mockResolvedValue({ items: [buildChatEntity()], total: 1 }),
      ...options?.chatRepository,
    } as unknown as ChatRepository;

    const chatCharacterRepository = {
      findByChatIdWithCharacter: jest
        .fn()
        .mockResolvedValue([buildChatCharacterEntity()]),
      findByChatIdsWithCharacter: jest
        .fn()
        .mockResolvedValue(new Map([[TEST_CHAT_ID, [buildChatCharacterEntity()]]])),
      findByChatAndCharacter: jest.fn().mockResolvedValue(null),
      addCharacter: jest.fn().mockResolvedValue(buildChatCharacterEntity()),
      ...options?.chatCharacterRepository,
    } as unknown as ChatCharacterRepository;

    const messageRepository = {
      getUsageTotals: jest.fn().mockResolvedValue({
        totalMessagesCount: '18',
        totalPromptTokens: '9420',
        totalCompletionTokens: '3180',
        totalEstimatedCostUsd: '0.00142000',
      }),
      getUsageByModel: jest.fn().mockResolvedValue([
        {
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          messageCount: '9',
          promptTokens: '9420',
          completionTokens: '3180',
          estimatedCostUsd: '0.00142000',
        },
      ]),
      ...options?.messageRepository,
    } as unknown as MessageRepository;

    const memorySummaryRepository = {
      findByChatId: jest.fn().mockResolvedValue([]),
    } as unknown as MemorySummaryRepository;

    const characterService = {
      getReadableCharacter: jest
        .fn()
        .mockResolvedValue(buildCharacterEntity()),
      ...options?.characterService,
    } as unknown as CharacterService;

    const aiService = new AiService({} as AiAdapterFactory);

    return {
      service: new ChatBaseService(
        chatRepository,
        chatCharacterRepository,
        messageRepository,
        memorySummaryRepository,
        characterService,
        aiService,
      ),
    };
  }

  it('U-CHB-01: parses PostgreSQL numeric strings into exact numeric counters and 8-decimal cost strings in getChatUsage', async () => {
    const { service } = buildService();

    const usage = await service.getChatUsage(TEST_USER_ID, TEST_CHAT_ID);

    expect(usage).toEqual({
      chatId: TEST_CHAT_ID,
      totalMessagesCount: 18,
      totalPromptTokens: 9420,
      totalCompletionTokens: 3180,
      totalEstimatedCostUsd: '0.00142000',
      byModel: [
        {
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          messageCount: 9,
          promptTokens: 9420,
          completionTokens: 3180,
          estimatedCostUsd: '0.00142000',
        },
      ],
    });
  });

  it('U-CHB-04: rejects maxOutputTokens < 1 and invalid (provider, modelKey) combinations on updateChat', async () => {
    const { service } = buildService();

    await expect(
      service.updateChat(TEST_USER_ID, TEST_CHAT_ID, { maxOutputTokens: 0 }),
    ).rejects.toThrow(InvalidMaxOutputTokensException);

    await expect(
      service.updateChat(TEST_USER_ID, TEST_CHAT_ID, {
        activeProvider: 'ollama',
        activeModelKey: 'mimo-v2-6-flash',
      }),
    ).rejects.toThrow(InvalidModelForProviderException);
  });

  it('U-CHB-05: rejects adding archived, foreign private, or already-linked characters to a chat', async () => {
    const archived = buildService({
      characterService: {
        getReadableCharacter: jest
          .fn()
          .mockResolvedValue(buildCharacterEntity({ status: 'archived' })),
      },
    });
    await expect(
      archived.service.addChatCharacter(TEST_USER_ID, TEST_CHAT_ID, {
        characterId: TEST_CHARACTER_ID,
      }),
    ).rejects.toThrow(CharacterArchivedException);

    const privateChar = buildService({
      characterService: {
        getReadableCharacter: jest
          .fn()
          .mockRejectedValue(new CharacterPrivateException()),
      },
    });
    await expect(
      privateChar.service.addChatCharacter(TEST_USER_ID, TEST_CHAT_ID, {
        characterId: TEST_CHARACTER_ID,
      }),
    ).rejects.toThrow(CharacterPrivateException);

    const duplicateLink = buildService({
      chatCharacterRepository: {
        findByChatAndCharacter: jest
          .fn()
          .mockResolvedValue(buildChatCharacterEntity()),
      },
    });
    await expect(
      duplicateLink.service.addChatCharacter(TEST_USER_ID, TEST_CHAT_ID, {
        characterId: TEST_CHARACTER_ID,
      }),
    ).rejects.toThrow(CharacterAlreadyInChatException);
  });
});
