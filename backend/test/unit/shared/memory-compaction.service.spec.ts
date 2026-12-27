import { ProviderErrorException } from '../../../src/ai/exceptions/ai-provider.exceptions';
import type { AiService } from '../../../src/ai/services/ai.service';
import { PromptBuilderService } from '../../../src/ai/services/prompt-builder.service';
import { GenerationInProgressException } from '../../../src/shared/exceptions/chat.exceptions';
import type { ChatRepository } from '../../../src/shared/repositories/chat.repository';
import type { MemorySummaryRepository } from '../../../src/shared/repositories/memory-summary.repository';
import type { MessageRepository } from '../../../src/shared/repositories/message.repository';
import type { AiCredentialResolverService } from '../../../src/shared/services/ai-credential-resolver.service';
import { ChatGenerationLockService } from '../../../src/shared/services/chat-generation-lock.service';
import { MemoryCompactionService } from '../../../src/shared/services/memory-compaction.service';
import {
  buildChatEntity,
  buildMemorySummaryEntity,
  buildMessageEntity,
  TEST_CHAT_ID,
} from '../../fixtures/chats.fixture';
import { TEST_USER_ID } from '../../fixtures/users.fixture';

function createMessageList(count: number) {
  return Array.from({ length: count }, (_, index) =>
    buildMessageEntity({
      id: `msg-${index + 1}`,
      sequence: index + 1,
      senderRole: index % 2 === 0 ? 'user' : 'assistant',
      content: `Contenido del turno ${index + 1}`,
    }),
  );
}

describe('MemoryCompactionService', () => {
  function buildService(options?: {
    messagesCount?: number;
    completionContent?: string;
    lockService?: ChatGenerationLockService;
  }) {
    const lockService = options?.lockService ?? new ChatGenerationLockService();
    const chatRepository = {
      findOwnedById: jest.fn().mockResolvedValue(buildChatEntity()),
    } as unknown as ChatRepository;
    const messageRepository = {
      findUnsummarizedValidMessages: jest
        .fn()
        .mockResolvedValue(createMessageList(options?.messagesCount ?? 15)),
    } as unknown as MessageRepository;
    const memorySummaryRepository = {
      createSummaryAndMarkMessages: jest.fn(async (input) =>
        buildMemorySummaryEntity({
          summaryText: input.summaryText,
          startSequence: input.startSequence,
          endSequence: input.endSequence,
          tokenCount: input.tokenCount,
        }),
      ),
    } as unknown as MemorySummaryRepository;
    const aiCredentialResolverService = {
      resolveDecryptedApiKey: jest.fn().mockResolvedValue('sk-or-test'),
    } as unknown as AiCredentialResolverService;
    const aiService = {
      resolveInternalTaskModel: jest.fn().mockReturnValue({
        modelKey: 'nemotron-3-5-lightning',
        providerModelId: 'nvidia/nemotron-3.5-lightning',
        requiresApiKey: true,
      }),
      completeText: jest.fn().mockResolvedValue({
        content:
          options?.completionContent ??
          'Resumen conciso de los primeros tres mensajes.',
      }),
    } as unknown as AiService;

    const service = new MemoryCompactionService(
      chatRepository,
      messageRepository,
      memorySummaryRepository,
      lockService,
      aiCredentialResolverService,
      aiService,
      new PromptBuilderService(),
    );

    return {
      service,
      lockService,
      memorySummaryRepository,
      aiService,
    };
  }

  it('U-CHB-02: compacts oldest messages outside the 12-message recent window using internal model', async () => {
    const { service, memorySummaryRepository, aiService, lockService } =
      buildService({ messagesCount: 15 });

    const summary = await service.compactMemory(TEST_USER_ID, TEST_CHAT_ID);

    expect(aiService.resolveInternalTaskModel).toHaveBeenCalledWith(
      'openrouter',
      'mimo-v2-6-flash',
    );
    expect(memorySummaryRepository.createSummaryAndMarkMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: TEST_CHAT_ID,
        startSequence: 1,
        endSequence: 3,
      }),
      ['msg-1', 'msg-2', 'msg-3'],
    );
    expect(summary?.startSequence).toBe(1);
    expect(summary?.endSequence).toBe(3);
    expect(() => lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();
  });

  it('U-CHB-03: returns null without invoking AiService when unsummarized messages <= 12', async () => {
    const { service, aiService, memorySummaryRepository } = buildService({
      messagesCount: 12,
    });

    const summary = await service.compactMemory(TEST_USER_ID, TEST_CHAT_ID);

    expect(summary).toBeNull();
    expect(aiService.completeText).not.toHaveBeenCalled();
    expect(
      memorySummaryRepository.createSummaryAndMarkMessages,
    ).not.toHaveBeenCalled();
  });

  it('U-CHB-06 [REG-LOG-08]: rejects empty LLM summary without marking messages and rejects concurrent compaction via lock', async () => {
    const { service, memorySummaryRepository, lockService } = buildService({
      messagesCount: 15,
      completionContent: '   ',
    });

    await expect(
      service.compactMemory(TEST_USER_ID, TEST_CHAT_ID),
    ).rejects.toThrow(ProviderErrorException);
    expect(
      memorySummaryRepository.createSummaryAndMarkMessages,
    ).not.toHaveBeenCalled();
    expect(() => lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();

    await expect(
      service.compactMemory(TEST_USER_ID, TEST_CHAT_ID),
    ).rejects.toThrow(GenerationInProgressException);
  });

  it('U-CHB-07: schedules background auto-compaction only when unsummarized messages reach threshold and lock is free', async () => {
    const aboveThreshold = buildService({ messagesCount: 28 });
    aboveThreshold.service.scheduleAutoCompactionIfNeeded(
      TEST_USER_ID,
      TEST_CHAT_ID,
    );
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(aboveThreshold.aiService.completeText).toHaveBeenCalledTimes(1);
    expect(
      aboveThreshold.memorySummaryRepository.createSummaryAndMarkMessages,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: TEST_CHAT_ID,
        startSequence: 1,
        endSequence: 16,
      }),
      expect.arrayContaining(['msg-1', 'msg-16']),
    );
    expect(() => aboveThreshold.lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();

    const belowThreshold = buildService({ messagesCount: 20 });
    belowThreshold.service.scheduleAutoCompactionIfNeeded(
      TEST_USER_ID,
      TEST_CHAT_ID,
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(belowThreshold.aiService.completeText).not.toHaveBeenCalled();

    const lockedService = buildService({ messagesCount: 30 });
    lockedService.lockService.acquireLock(TEST_CHAT_ID);
    lockedService.service.scheduleAutoCompactionIfNeeded(
      TEST_USER_ID,
      TEST_CHAT_ID,
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(lockedService.aiService.completeText).not.toHaveBeenCalled();
  });
});
