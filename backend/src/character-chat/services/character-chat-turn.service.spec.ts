import { ProviderErrorException } from '../../ai/exceptions/ai-provider.exceptions';
import type { AiService } from '../../ai/services/ai.service';
import { PromptBuilderService } from '../../ai/services/prompt-builder.service';
import type { SseStreamEvent } from '../../common/types/sse-events.types';
import type { SseStreamSession } from '../../common/types/sse-writer.helper';
import type { Chat } from '../../shared/entities/chat.entity';
import type { Message } from '../../shared/entities/message.entity';
import type { ChatCharacterRepository } from '../../shared/repositories/chat-character.repository';
import type { ChatRepository } from '../../shared/repositories/chat.repository';
import type { LorebookEntryRepository } from '../../shared/repositories/lorebook-entry.repository';
import type { MemorySummaryRepository } from '../../shared/repositories/memory-summary.repository';
import type { MessageRepository } from '../../shared/repositories/message.repository';
import type { PersonaRepository } from '../../shared/repositories/persona.repository';
import type { AiCredentialResolverService } from '../../shared/services/ai-credential-resolver.service';
import type { CharacterService } from '../../shared/services/character.service';
import type { ChatBaseService } from '../../shared/services/chat-base.service';
import { ChatGenerationLockService } from '../../shared/services/chat-generation-lock.service';
import { LorebookMatcherService } from '../../shared/services/lorebook-matcher.service';
import { TurnStreamSupportService } from '../../shared/services/turn-stream-support.service';
import { CharacterChatTurnService } from './character-chat-turn.service';

function createFakeSseSession(): {
  session: SseStreamSession;
  events: SseStreamEvent[];
  closeSpy: jest.Mock;
} {
  const events: SseStreamEvent[] = [];
  const abortController = new AbortController();
  const closeSpy = jest.fn();

  return {
    events,
    closeSpy,
    session: {
      abortSignal: abortController.signal,
      sendEvent: (streamEvent: SseStreamEvent) => events.push(streamEvent),
      close: closeSpy,
    },
  };
}

describe('CharacterChatTurnService', () => {
  function buildTurnService(overrides?: {
    aiStreamGenerator?: () => AsyncGenerator<
      | { type: 'token'; content: string }
      | { type: 'done'; finishReason: 'stop' | 'length' | 'aborted' }
    >;
    latestMessage?: Message | null;
    contextMessages?: Message[];
  }) {
    const lockService = new ChatGenerationLockService();
    const promptBuilderService = new PromptBuilderService();
    const insertNextMessage = jest.fn(async (input: Partial<Message>) => ({
      id: 'saved-msg-1',
      sequence: 5,
      chatCharacterId: input.chatCharacterId ?? null,
      createdAt: new Date(),
      ...input,
    }));
    const invalidateMessagesByIds = jest.fn().mockResolvedValue(undefined);
    const invalidateAndReplaceLastUserTurn = jest.fn().mockResolvedValue({
      id: 'edited-user-msg',
      sequence: 4,
      senderRole: 'user',
      content: 'Mensaje editado',
      status: 'valid',
      createdAt: new Date('2026-12-26T20:00:00.000Z'),
    });

    const messageRepository = {
      insertNextMessage,
      findLatestNonInvalidatedMessage: jest.fn().mockResolvedValue(
        overrides?.latestMessage ?? {
          id: 'user-msg-1',
          sequence: 2,
          senderRole: 'user',
          content: 'Hola Lyra',
          status: 'valid',
        },
      ),
      findLatestValidUserMessage: jest.fn().mockResolvedValue({
        id: 'user-msg-1',
        sequence: 2,
        senderRole: 'user',
        content: 'Hola Lyra',
        status: 'valid',
      }),
      findNonInvalidatedFromSequence: jest.fn().mockResolvedValue([
        {
          id: 'user-msg-1',
          sequence: 2,
          senderRole: 'user',
          content: 'Hola Lyra',
          status: 'valid',
        },
        {
          id: 'assistant-msg-1',
          sequence: 3,
          senderRole: 'assistant',
          content: 'Respuesta previa',
          status: 'valid',
        },
      ]),
      findContextMessages: jest.fn().mockResolvedValue(
        overrides?.contextMessages ?? [
          {
            id: 'user-msg-1',
            sequence: 2,
            senderRole: 'user',
            content: 'Hola Lyra',
            status: 'valid',
            isSummarized: false,
            chatCharacterId: null,
          } as Message,
        ],
      ),
      invalidateMessagesByIds,
      invalidateAndReplaceLastUserTurn,
    } as unknown as MessageRepository;

    const capturedPromptInputs: unknown[] = [];
    const aiService = {
      resolveActiveModel: jest.fn().mockReturnValue({
        modelKey: 'mimo-v2-6-flash',
        displayName: 'MiMo',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        modality: 'chat',
        requiresApiKey: true,
        supportsStructuredJson: true,
        contextWindowTokens: 1_000_000,
        isActive: true,
      }),
      streamChat: jest.fn((request: { messages: unknown[] }) => {
        capturedPromptInputs.push(request.messages);
        if (overrides?.aiStreamGenerator) {
          return overrides.aiStreamGenerator();
        }
        return (async function* () {
          yield { type: 'token' as const, content: 'Saludos, viajero.' };
          yield { type: 'done' as const, finishReason: 'stop' as const };
        })();
      }),
    } as unknown as AiService;

    const chatCharacterRepository = {
      findByChatIdWithCharacter: jest.fn().mockResolvedValue([
        {
          id: 'cc-1',
          characterId: 'char-1',
          roleInChat: 'primary',
          isActiveInScene: true,
          localNotes: null,
          character: {
            id: 'char-1',
            name: 'Lyra',
            introduction: 'SECRET_INTRODUCTION_MUST_NEVER_BE_IN_PROMPT',
            personality: 'Serena y analítica.',
          },
        },
      ]),
    } as unknown as ChatCharacterRepository;

    const turnStreamSupportService = new TurnStreamSupportService(
      {} as CharacterService,
      {} as PersonaRepository,
      chatCharacterRepository,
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
        getOwnedChat: jest.fn().mockResolvedValue({
          id: 'chat-std-1',
          userId: 'user-1',
          mode: 'standard_chat',
          activeProvider: 'openrouter',
          activeModelKey: 'mimo-v2-6-flash',
          maxOutputTokens: 600,
          personaSnapshot: 'Nombre: Kael',
        } as Chat),
      } as unknown as ChatBaseService,
      {} as ChatRepository,
      messageRepository,
      lockService,
      {
        resolveDecryptedApiKey: jest.fn().mockResolvedValue('sk-or-test'),
      } as unknown as AiCredentialResolverService,
      turnStreamSupportService,
      aiService,
      promptBuilderService,
    );

    return {
      service,
      lockService,
      insertNextMessage,
      invalidateMessagesByIds,
      invalidateAndReplaceLastUserTurn,
      capturedPromptInputs,
    };
  }

  it('retries last user turn without duplicating the user message and never injects Character.introduction into the prompt', async () => {
    const { service, insertNextMessage, capturedPromptInputs, lockService } =
      buildTurnService();
    const { session, events, closeSpy } = createFakeSseSession();

    await service.streamRetryTurn('user-1', 'chat-std-1', () => session);

    // Only the assistant response is inserted; user message is NOT duplicated
    expect(insertNextMessage).toHaveBeenCalledTimes(1);
    expect(insertNextMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        senderRole: 'assistant',
        content: 'Saludos, viajero.',
        status: 'valid',
      }),
    );

    const serializedPrompt = JSON.stringify(capturedPromptInputs[0]);
    expect(serializedPrompt).not.toContain(
      'SECRET_INTRODUCTION_MUST_NEVER_BE_IN_PROMPT',
    );
    expect(serializedPrompt).toContain('Serena y analítica.');
    expect(events.some((e) => e.event === 'done')).toBe(true);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Lock was released cleanly
    expect(() => lockService.acquireLock('chat-std-1')).not.toThrow();
  });

  it('invalidates displaced messages without physical deletion on regenerate and edit', async () => {
    const {
      service,
      invalidateMessagesByIds,
      invalidateAndReplaceLastUserTurn,
    } = buildTurnService();
    const { session } = createFakeSseSession();

    await service.streamRegenerateTurn('user-1', 'chat-std-1', () => session);
    expect(invalidateMessagesByIds).toHaveBeenCalledWith(['assistant-msg-1']);

    const editResult = await service.editLastUserTurn('user-1', 'chat-std-1', {
      content: 'Mensaje editado',
    });
    expect(invalidateAndReplaceLastUserTurn).toHaveBeenCalledWith(
      'chat-std-1',
      ['user-msg-1', 'assistant-msg-1'],
      'Mensaje editado',
    );
    expect(editResult.invalidatedMessageIds).toEqual([
      'user-msg-1',
      'assistant-msg-1',
    ]);
  });

  it('preserves partial streamed text as incomplete when provider fails mid-stream and releases the lock', async () => {
    const { service, insertNextMessage, lockService } = buildTurnService({
      aiStreamGenerator: async function* () {
        yield { type: 'token' as const, content: 'Texto parcial recibido...' };
        throw new ProviderErrorException('Connection dropped mid-stream');
      },
    });
    const { session, events, closeSpy } = createFakeSseSession();

    await service.streamRetryTurn('user-1', 'chat-std-1', () => session);

    expect(insertNextMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        senderRole: 'assistant',
        content: 'Texto parcial recibido...',
        status: 'incomplete',
      }),
    );
    expect(events.some((event) => event.event === 'error')).toBe(true);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(() => lockService.acquireLock('chat-std-1')).not.toThrow();
  });
});
