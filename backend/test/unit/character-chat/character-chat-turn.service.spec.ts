import type { AiStreamChunk } from '../../../src/ai/adapters/ai-provider.interface';
import {
  InsufficientCreditsException,
  ProviderErrorException,
} from '../../../src/ai/exceptions/ai-provider.exceptions';
import type { AiService } from '../../../src/ai/services/ai.service';
import { PromptBuilderService } from '../../../src/ai/services/prompt-builder.service';
import { CharacterChatTurnService } from '../../../src/character-chat/services/character-chat-turn.service';
import type { SseStreamEvent } from '../../../src/common/types/sse-events.types';
import type { SseStreamSession } from '../../../src/common/types/sse-writer.helper';
import type { Chat } from '../../../src/shared/entities/chat.entity';
import type { Message } from '../../../src/shared/entities/message.entity';
import {
  ChatModeMismatchException,
  NoIncompleteMessageException,
  NoRetryableMessageException,
  NotLastUserTurnException,
} from '../../../src/shared/exceptions/chat.exceptions';
import type { ChatCharacterRepository } from '../../../src/shared/repositories/chat-character.repository';
import type { ChatRepository } from '../../../src/shared/repositories/chat.repository';
import type { LorebookEntryRepository } from '../../../src/shared/repositories/lorebook-entry.repository';
import type { MemorySummaryRepository } from '../../../src/shared/repositories/memory-summary.repository';
import type { MessageRepository } from '../../../src/shared/repositories/message.repository';
import type { PersonaRepository } from '../../../src/shared/repositories/persona.repository';
import type { AiCredentialResolverService } from '../../../src/shared/services/ai-credential-resolver.service';
import type { CharacterService } from '../../../src/shared/services/character.service';
import type { ChatBaseService } from '../../../src/shared/services/chat-base.service';
import { ChatGenerationLockService } from '../../../src/shared/services/chat-generation-lock.service';
import { LorebookMatcherService } from '../../../src/shared/services/lorebook-matcher.service';
import type { MemoryCompactionService } from '../../../src/shared/services/memory-compaction.service';
import { TurnStreamSupportService } from '../../../src/shared/services/turn-stream-support.service';
import {
  buildCharacterEntity,
  buildPersonaEntity,
  TEST_CHARACTER_ID,
  TEST_PERSONA_ID,
  TEST_SECOND_CHARACTER_ID,
} from '../../fixtures/characters.fixture';
import {
  buildChatCharacterEntity,
  buildChatEntity,
  buildMessageEntity,
  TEST_CHAT_ID,
} from '../../fixtures/chats.fixture';
import { TEST_USER_ID } from '../../fixtures/users.fixture';

function createFakeSseSession() {
  const events: SseStreamEvent[] = [];
  const abortController = new AbortController();
  const closeSpy = jest.fn();
  const session: SseStreamSession = {
    abortSignal: abortController.signal,
    sendEvent: (streamEvent: SseStreamEvent) => events.push(streamEvent),
    close: closeSpy,
  };
  return { session, events, closeSpy, abortController };
}

describe('CharacterChatTurnService', () => {
  function buildTurnService(overrides?: {
    chat?: Partial<Chat>;
    latestMessage?: Message | null;
    latestUserMessage?: Message | null;
    nonInvalidatedFromSequence?: Message[];
    aiStreamGenerator?: () => AsyncGenerator<AiStreamChunk>;
    insertNextMessageImpl?: (input: Partial<Message>) => Promise<Message>;
  }) {
    const lockService = new ChatGenerationLockService();
    const capturedPrompts: unknown[] = [];

    const primaryChar = buildCharacterEntity({
      id: TEST_CHARACTER_ID,
      name: 'Lyra',
      introduction: 'SECRET_INTRODUCTION_NEVER_IN_PROMPT',
      personality: 'Serena y analítica.',
      welcomeMessage: 'Bienvenida de Lyra.',
    });
    const companionChar = buildCharacterEntity({
      id: TEST_SECOND_CHARACTER_ID,
      name: 'Dorian',
      introduction: 'SECOND_SECRET_INTRO',
      personality: 'Espadachín leal.',
      welcomeMessage: 'Hola de Dorian.',
    });

    const insertNextMessage = jest.fn(
      overrides?.insertNextMessageImpl ??
        (async (input: Partial<Message>) =>
          buildMessageEntity({
            id: `saved-${Math.random().toString(16).slice(2, 8)}`,
            sequence: 5,
            chatCharacterId: input.chatCharacterId ?? null,
            ...input,
          })),
    );
    const appendContinuedMessage = jest.fn(
      async (msg: Message, input: { appendedContent: string; status: 'valid' | 'incomplete' }) => ({
        ...msg,
        content: `${msg.content}${input.appendedContent}`,
        status: input.status,
      }),
    );
    const invalidateMessagesByIds = jest.fn().mockResolvedValue(undefined);
    const invalidateAndReplaceLastUserTurn = jest.fn().mockResolvedValue(
      buildMessageEntity({
        id: 'edited-user-msg',
        sequence: 6,
        senderRole: 'user',
        content: 'Mensaje editado',
        status: 'valid',
      }),
    );

    const defaultUserMsg = buildMessageEntity({
      id: 'user-msg-1',
      sequence: 2,
      senderRole: 'user',
      content: 'Hola Lyra',
      status: 'valid',
    });
    const defaultAssistantMsg = buildMessageEntity({
      id: 'assistant-msg-1',
      sequence: 3,
      senderRole: 'assistant',
      content: 'Saludos anteriores.',
      status: 'valid',
    });

    const messageRepository = {
      insertNextMessage,
      appendContinuedMessage,
      findLatestNonInvalidatedMessage: jest
        .fn()
        .mockResolvedValue(
          overrides?.latestMessage === undefined
            ? defaultUserMsg
            : overrides.latestMessage,
        ),
      findLatestValidUserMessage: jest
        .fn()
        .mockResolvedValue(
          overrides?.latestUserMessage === undefined
            ? defaultUserMsg
            : overrides.latestUserMessage,
        ),
      findNonInvalidatedFromSequence: jest
        .fn()
        .mockResolvedValue(
          overrides?.nonInvalidatedFromSequence ?? [
            defaultUserMsg,
            defaultAssistantMsg,
          ],
        ),
      findContextMessages: jest.fn().mockResolvedValue([defaultUserMsg]),
      invalidateMessagesByIds,
      invalidateAndReplaceLastUserTurn,
    } as unknown as MessageRepository;

    const chatRepository = {
      createChatWithParticipants: jest.fn(async (input) => ({
        chat: buildChatEntity({
          title: input.title,
          personaId: input.personaId,
          personaSnapshot: input.personaSnapshot,
        }),
        chatCharacters: [
          buildChatCharacterEntity({ character: primaryChar, roleInChat: 'primary' }),
        ],
        initialMessages: input.welcomeMessageContent
          ? [
              buildMessageEntity({
                sequence: 1,
                senderRole: 'assistant',
                content: input.welcomeMessageContent,
              }),
            ]
          : [],
      })),
    } as unknown as ChatRepository;

    const aiService = {
      resolveActiveModel: jest.fn().mockReturnValue({
        modelKey: 'mimo-v2-6-flash',
        displayName: 'Xiaomi MiMo-V2.6-Flash',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        modality: 'chat',
        requiresApiKey: true,
        supportsStructuredJson: true,
        contextWindowTokens: 1_000_000,
        isActive: true,
      }),
      streamChat: jest.fn((request: { messages: unknown[] }) => {
        capturedPrompts.push(request.messages);
        if (overrides?.aiStreamGenerator) {
          return overrides.aiStreamGenerator();
        }
        return (async function* () {
          yield { type: 'token' as const, content: 'Saludos, viajero.' };
          yield {
            type: 'usage' as const,
            usage: {
              providerModelId: 'xiaomi/mimo-v2.6-flash',
              promptTokens: 120,
              completionTokens: 20,
              estimatedCostUsd: '0.00002000',
            },
          };
          yield { type: 'done' as const, finishReason: 'stop' as const };
        })();
      }),
    } as unknown as AiService;

    const characterService = {
      getReadableCharacter: jest.fn(async (_uid: string, id: string) =>
        id === TEST_SECOND_CHARACTER_ID ? companionChar : primaryChar,
      ),
    } as unknown as CharacterService;

    const turnStreamSupportService = new TurnStreamSupportService(
      characterService,
      {
        findOwnedById: jest.fn().mockResolvedValue(buildPersonaEntity()),
      } as unknown as PersonaRepository,
      {
        findByChatIdWithCharacter: jest
          .fn()
          .mockResolvedValue([
            buildChatCharacterEntity({ character: primaryChar }),
          ]),
      } as unknown as ChatCharacterRepository,
      {
        findEnabledByCharacterIds: jest.fn().mockResolvedValue([]),
      } as unknown as LorebookEntryRepository,
      {
        findByChatId: jest.fn().mockResolvedValue([]),
      } as unknown as MemorySummaryRepository,
      messageRepository,
      new LorebookMatcherService(),
      aiService,
    );

    const service = new CharacterChatTurnService(
      {
        getOwnedChat: jest
          .fn()
          .mockResolvedValue(buildChatEntity(overrides?.chat)),
      } as unknown as ChatBaseService,
      chatRepository,
      messageRepository,
      lockService,
      {
        resolveDecryptedApiKey: jest.fn().mockResolvedValue('sk-or-test'),
      } as unknown as AiCredentialResolverService,
      turnStreamSupportService,
      {
        scheduleAutoCompactionIfNeeded: jest.fn(),
      } as unknown as MemoryCompactionService,
      aiService,
      new PromptBuilderService(),
    );

    return {
      service,
      lockService,
      chatRepository,
      insertNextMessage,
      appendContinuedMessage,
      invalidateMessagesByIds,
      invalidateAndReplaceLastUserTurn,
      capturedPrompts,
    };
  }

  it('U-CC-01: creates standard_chat freezing personaSnapshot, assigning primary/companion roles, and respecting includeWelcomeMessage', async () => {
    const { service, chatRepository } = buildTurnService();

    const withWelcome = await service.createChat(TEST_USER_ID, {
      title: 'Biblioteca',
      characterIds: [TEST_CHARACTER_ID, TEST_SECOND_CHARACTER_ID],
      personaId: TEST_PERSONA_ID,
      activeProvider: 'openrouter',
      activeModelKey: 'mimo-v2-6-flash',
      includeWelcomeMessage: true,
    });
    expect(withWelcome.initialMessages).toHaveLength(1);
    expect(withWelcome.personaSnapshot).toContain('Nombre: Kael');
    expect(chatRepository.createChatWithParticipants).toHaveBeenCalledWith(
      expect.objectContaining({
        participants: [
          expect.objectContaining({
            characterId: TEST_CHARACTER_ID,
            roleInChat: 'primary',
          }),
          expect.objectContaining({
            characterId: TEST_SECOND_CHARACTER_ID,
            roleInChat: 'companion',
          }),
        ],
      }),
    );

    const withoutWelcome = await service.createChat(TEST_USER_ID, {
      characterIds: [TEST_CHARACTER_ID],
      activeProvider: 'openrouter',
      activeModelKey: 'mimo-v2-6-flash',
      includeWelcomeMessage: false,
    });
    expect(withoutWelcome.initialMessages).toEqual([]);
  });

  it('U-CC-02: executes full streaming turn emitting status, token, usage, done(valid) and releasing lock', async () => {
    const { service, insertNextMessage, lockService } = buildTurnService();
    const { session, events, closeSpy } = createFakeSseSession();

    await service.streamNewMessageTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      '¿Qué contiene el tomo?',
      () => session,
    );

    expect(events.map((e) => e.event)).toEqual([
      'status',
      'status',
      'token',
      'usage',
      'done',
    ]);
    expect(events[0].payload).toEqual({ stage: 'building_context' });
    expect(events[1].payload).toEqual({ stage: 'awaiting_model' });
    expect(events[4].payload).toMatchObject({
      status: 'valid',
      finishReason: 'stop',
    });
    expect(insertNextMessage).toHaveBeenCalledTimes(2);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(() => lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();
  });

  it('U-CC-03: retries last user turn without duplicating the user message', async () => {
    const { service, insertNextMessage } = buildTurnService();
    const { session } = createFakeSseSession();

    await service.streamRetryTurn(TEST_USER_ID, TEST_CHAT_ID, () => session);

    expect(insertNextMessage).toHaveBeenCalledTimes(1);
    expect(insertNextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ senderRole: 'assistant', status: 'valid' }),
    );
  });

  it('U-CC-04: invalidates displaced trailing assistant messages on regenerate without deleting them', async () => {
    const { service, invalidateMessagesByIds } = buildTurnService();
    const { session } = createFakeSseSession();

    await service.streamRegenerateTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      () => session,
    );

    expect(invalidateMessagesByIds).toHaveBeenCalledWith(['assistant-msg-1']);
  });

  it('U-CC-05: continues an incomplete assistant message appending continuation directive and updating message', async () => {
    const incompleteAssistant = buildMessageEntity({
      id: 'inc-msg-1',
      sequence: 3,
      senderRole: 'assistant',
      content: 'Había una vez...',
      status: 'incomplete',
    });
    const { service, appendContinuedMessage, capturedPrompts } =
      buildTurnService({ latestMessage: incompleteAssistant });
    const { session, events } = createFakeSseSession();

    await service.streamContinueTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      () => session,
    );

    expect(JSON.stringify(capturedPrompts[0])).toContain(
      'Continúa exactamente desde donde se cortó',
    );
    expect(appendContinuedMessage).toHaveBeenCalledWith(
      incompleteAssistant,
      expect.objectContaining({
        appendedContent: 'Saludos, viajero.',
        status: 'valid',
      }),
    );
    expect(events[events.length - 1]).toMatchObject({
      event: 'done',
      payload: { messageId: 'inc-msg-1', status: 'valid' },
    });
  });

  it('U-CC-06: edits last user turn invalidating original user + assistant messages and returning requiresResponseRetry=true', async () => {
    const { service, invalidateAndReplaceLastUserTurn } = buildTurnService();

    const result = await service.editLastUserTurn(TEST_USER_ID, TEST_CHAT_ID, {
      content: 'Mensaje editado',
    });

    expect(invalidateAndReplaceLastUserTurn).toHaveBeenCalledWith(
      TEST_CHAT_ID,
      ['user-msg-1', 'assistant-msg-1'],
      'Mensaje editado',
    );
    expect(result.invalidatedMessageIds).toEqual([
      'user-msg-1',
      'assistant-msg-1',
    ]);
    expect(result.requiresResponseRetry).toBe(true);
  });

  it('U-CC-07: throws ChatModeMismatchException when operating on a roleplay_game chat without locking', async () => {
    const { service, lockService } = buildTurnService({
      chat: { mode: 'roleplay_game' },
    });
    const { session } = createFakeSseSession();

    await expect(
      service.streamNewMessageTurn(
        TEST_USER_ID,
        TEST_CHAT_ID,
        'Hola',
        () => session,
      ),
    ).rejects.toThrow(ChatModeMismatchException);
    expect(() => lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();
  });

  it('U-CC-08: rejects incompatible states on retry/continue/regenerate and releases the lock', async () => {
    const { session } = createFakeSseSession();

    const retryInvalid = buildTurnService({
      latestMessage: buildMessageEntity({ senderRole: 'assistant', status: 'valid' }),
    });
    await expect(
      retryInvalid.service.streamRetryTurn(
        TEST_USER_ID,
        TEST_CHAT_ID,
        () => session,
      ),
    ).rejects.toThrow(NoRetryableMessageException);
    expect(() => retryInvalid.lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();

    const continueInvalid = buildTurnService({
      latestMessage: buildMessageEntity({ senderRole: 'assistant', status: 'valid' }),
    });
    await expect(
      continueInvalid.service.streamContinueTurn(
        TEST_USER_ID,
        TEST_CHAT_ID,
        () => session,
      ),
    ).rejects.toThrow(NoIncompleteMessageException);
    expect(() =>
      continueInvalid.lockService.acquireLock(TEST_CHAT_ID),
    ).not.toThrow();

    const regenInvalid = buildTurnService({ nonInvalidatedFromSequence: [] });
    await expect(
      regenInvalid.service.streamRegenerateTurn(
        TEST_USER_ID,
        TEST_CHAT_ID,
        () => session,
      ),
    ).rejects.toThrow(NotLastUserTurnException);
    expect(() => regenInvalid.lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();
  });

  it('U-CC-09: preserves user message, records failed assistant attempt, emits retryable error event, and releases lock on InsufficientCreditsException', async () => {
    const { service, insertNextMessage, lockService } = buildTurnService({
      aiStreamGenerator: () => {
        const failingIterator: AsyncGenerator<AiStreamChunk> = {
          async next() {
            throw new InsufficientCreditsException();
          },
          async return() {
            return { value: undefined, done: true };
          },
          async throw(error: unknown) {
            throw error;
          },
          [Symbol.asyncIterator]() {
            return this;
          },
        };
        return failingIterator;
      },
    });
    const { session, events } = createFakeSseSession();

    await service.streamNewMessageTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      'Hola',
      () => session,
    );

    expect(insertNextMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ senderRole: 'user', status: 'valid' }),
    );
    expect(insertNextMessage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ senderRole: 'assistant', status: 'failed' }),
    );
    expect(events.find((e) => e.event === 'error')?.payload).toMatchObject({
      code: 'insufficient_credits',
      retryable: true,
      failedMessageId: expect.any(String),
    });
    expect(() => lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();
  });

  it('U-CC-10 & U-CC-11: saves length/aborted partial output as incomplete, and omits empty assistant row on zero-token abort', async () => {
    const lengthTurn = buildTurnService({
      aiStreamGenerator: async function* () {
        yield { type: 'token' as const, content: 'Texto truncado...' };
        yield { type: 'done' as const, finishReason: 'length' as const };
      },
    });
    const lengthSse = createFakeSseSession();
    await lengthTurn.service.streamRetryTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      () => lengthSse.session,
    );
    expect(lengthTurn.insertNextMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Texto truncado...',
        status: 'incomplete',
      }),
    );

    const zeroTokenAbort = buildTurnService({
      aiStreamGenerator: async function* () {
        yield { type: 'done' as const, finishReason: 'aborted' as const };
      },
    });
    const abortSse = createFakeSseSession();
    await zeroTokenAbort.service.streamRetryTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      () => abortSse.session,
    );
    expect(zeroTokenAbort.insertNextMessage).not.toHaveBeenCalled();
    expect(abortSse.events[abortSse.events.length - 1]).toMatchObject({
      event: 'done',
      payload: { finishReason: 'aborted' },
    });
  });

  it('U-CC-12 [REG-LOG-05]: saves streamed partial text as incomplete when network error occurs mid-stream', async () => {
    const { service, insertNextMessage, lockService } = buildTurnService({
      aiStreamGenerator: async function* () {
        yield { type: 'token' as const, content: 'Token 1 ' };
        yield { type: 'token' as const, content: 'Token 2' };
        throw new ProviderErrorException('Network dropped');
      },
    });
    const { session, events } = createFakeSseSession();

    await service.streamRetryTurn(TEST_USER_ID, TEST_CHAT_ID, () => session);

    expect(insertNextMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        senderRole: 'assistant',
        content: 'Token 1 Token 2',
        status: 'incomplete',
      }),
    );
    expect(events.some((e) => e.event === 'error')).toBe(true);
    expect(() => lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();
  });

  it('U-CC-13: never passes Character.introduction to PromptBuilderService and releases lock when DB insert fails', async () => {
    const { service, capturedPrompts } = buildTurnService();
    const { session } = createFakeSseSession();
    await service.streamRetryTurn(TEST_USER_ID, TEST_CHAT_ID, () => session);

    expect(JSON.stringify(capturedPrompts[0])).not.toContain(
      'SECRET_INTRODUCTION_NEVER_IN_PROMPT',
    );

    const failingDb = buildTurnService({
      insertNextMessageImpl: async () => {
        throw new Error('DB connection lost');
      },
    });
    await expect(
      failingDb.service.streamNewMessageTurn(
        TEST_USER_ID,
        TEST_CHAT_ID,
        'Hola',
        () => session,
      ),
    ).rejects.toThrow('DB connection lost');
    expect(() => failingDb.lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();
  });
});
