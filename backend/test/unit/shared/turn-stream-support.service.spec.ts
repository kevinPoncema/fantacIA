import type { AiService } from '../../../src/ai/services/ai.service';
import type { SseStreamEvent } from '../../../src/common/types/sse-events.types';
import { CharacterArchivedException } from '../../../src/shared/exceptions/character.exceptions';
import { PersonaNotFoundException } from '../../../src/shared/exceptions/persona.exceptions';
import { InsufficientCreditsException } from '../../../src/ai/exceptions/ai-provider.exceptions';
import type { ChatCharacterRepository } from '../../../src/shared/repositories/chat-character.repository';
import type { LorebookEntryRepository } from '../../../src/shared/repositories/lorebook-entry.repository';
import type { MemorySummaryRepository } from '../../../src/shared/repositories/memory-summary.repository';
import type { MessageRepository } from '../../../src/shared/repositories/message.repository';
import type { PersonaRepository } from '../../../src/shared/repositories/persona.repository';
import type { CharacterService } from '../../../src/shared/services/character.service';
import { LorebookMatcherService } from '../../../src/shared/services/lorebook-matcher.service';
import { TurnStreamSupportService } from '../../../src/shared/services/turn-stream-support.service';
import {
  buildCharacterEntity,
  buildLorebookEntryEntity,
  buildPersonaEntity,
  TEST_CHARACTER_ID,
  TEST_PERSONA_ID,
} from '../../fixtures/characters.fixture';
import {
  buildChatCharacterEntity,
  buildMessageEntity,
  TEST_CHAT_CHARACTER_ID,
  TEST_CHAT_ID,
} from '../../fixtures/chats.fixture';
import { TEST_USER_ID } from '../../fixtures/users.fixture';

describe('TurnStreamSupportService', () => {
  function buildSupportService(options?: {
    characterStatus?: 'active' | 'archived';
    personaFound?: boolean;
  }) {
    const characterService = {
      getReadableCharacter: jest.fn().mockResolvedValue(
        buildCharacterEntity({
          status: options?.characterStatus ?? 'active',
        }),
      ),
    } as unknown as CharacterService;
    const personaRepository = {
      findOwnedById: jest
        .fn()
        .mockResolvedValue(
          options?.personaFound === false ? null : buildPersonaEntity(),
        ),
    } as unknown as PersonaRepository;
    const chatCharacterRepository = {
      findByChatIdWithCharacter: jest
        .fn()
        .mockResolvedValue([buildChatCharacterEntity()]),
    } as unknown as ChatCharacterRepository;
    const lorebookEntryRepository = {
      findEnabledByCharacterIds: jest
        .fn()
        .mockResolvedValue([buildLorebookEntryEntity()]),
    } as unknown as LorebookEntryRepository;
    const memorySummaryRepository = {
      findByChatId: jest.fn().mockResolvedValue([]),
    } as unknown as MemorySummaryRepository;
    const messageRepository = {
      findContextMessages: jest.fn().mockResolvedValue([
        buildMessageEntity({ content: 'Necesito abrir el sello de la puerta.' }),
      ]),
      insertNextMessage: jest.fn(async (input) => ({
        id: 'persisted-msg-1',
        sequence: 2,
        chatCharacterId: input.chatCharacterId ?? null,
        createdAt: new Date(),
        ...input,
      })),
      appendContinuedMessage: jest.fn(async (msg, input) => ({
        ...msg,
        content: `${msg.content}${input.appendedContent}`,
        status: input.status,
      })),
    } as unknown as MessageRepository;
    const aiService = {
      streamChat: jest.fn(async function* () {
        yield { type: 'token' as const, content: 'Parte A ' };
        yield { type: 'token' as const, content: 'Parte B' };
        yield {
          type: 'usage' as const,
          usage: {
            providerModelId: 'xiaomi/mimo-v2.6-flash',
            promptTokens: 50,
            completionTokens: 12,
            estimatedCostUsd: '0.00001000',
          },
        };
        yield { type: 'done' as const, finishReason: 'stop' as const };
      }),
    } as unknown as AiService;

    const service = new TurnStreamSupportService(
      characterService,
      personaRepository,
      chatCharacterRepository,
      lorebookEntryRepository,
      memorySummaryRepository,
      messageRepository,
      new LorebookMatcherService(),
      aiService,
    );

    return { service, messageRepository };
  }

  it('U-TSS-01: validates new chat characters/personas, loads matched lorebook context, streams SSE events, and persists outcomes/failures', async () => {
    const { service, messageRepository } = buildSupportService();

    const validatedChars = await service.validateCharactersForNewChat(
      TEST_USER_ID,
      [TEST_CHARACTER_ID],
    );
    expect(validatedChars.get(TEST_CHARACTER_ID)?.name).toBe('Lyra de Ceniza');

    const snapshot = await service.resolvePersonaSnapshot(
      TEST_USER_ID,
      TEST_PERSONA_ID,
    );
    expect(snapshot.personaSnapshot).toContain('Nombre: Kael');

    const context = await service.loadSharedTurnContext(TEST_CHAT_ID);
    expect(context.matchedLorebookEntries).toHaveLength(1);

    const streamState = service.createEmptyStreamState();
    const events: SseStreamEvent[] = [];
    await service.streamAiOutput(
      {
        provider: 'openrouter',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        messages: [{ role: 'user', content: 'Hola' }],
        maxOutputTokens: 300,
        decryptedApiKey: 'sk-or-test',
        abortSignal: new AbortController().signal,
      },
      streamState,
      (event) => events.push(event),
    );

    expect(streamState.generatedText).toBe('Parte A Parte B');
    expect(events.map((e) => e.event)).toEqual(['token', 'token', 'usage']);

    await service.persistAndEmitOutcome({
      chatId: TEST_CHAT_ID,
      modelEntry: {
        modelKey: 'mimo-v2-6-flash',
        displayName: 'MiMo',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        modality: 'chat',
        requiresApiKey: true,
        supportsStructuredJson: true,
        contextWindowTokens: 1_000_000,
        isActive: true,
      },
      streamMode: 'new',
      incompleteMessage: null,
      speakerChatCharacterId: TEST_CHAT_CHARACTER_ID,
      streamState,
      sendEvent: (event) => events.push(event),
    });
    expect(events[events.length - 1]).toMatchObject({
      event: 'done',
      payload: { status: 'valid', finishReason: 'stop' },
    });

    const failureEvents: SseStreamEvent[] = [];
    await service.handleTurnStreamFailure({
      chatId: TEST_CHAT_ID,
      modelEntry: {
        modelKey: 'mimo-v2-6-flash',
        displayName: 'MiMo',
        providerModelId: 'xiaomi/mimo-v2.6-flash',
        modality: 'chat',
        requiresApiKey: true,
        supportsStructuredJson: true,
        contextWindowTokens: 1_000_000,
        isActive: true,
      },
      streamMode: 'new',
      incompleteMessage: null,
      speakerChatCharacterId: TEST_CHAT_CHARACTER_ID,
      streamState: service.createEmptyStreamState(),
      caughtError: new InsufficientCreditsException(),
      sendEvent: (event) => failureEvents.push(event),
    });
    expect(failureEvents[0]).toMatchObject({
      event: 'error',
      payload: {
        code: 'insufficient_credits',
        retryable: true,
        failedMessageId: 'persisted-msg-1',
      },
    });
    expect(messageRepository.insertNextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed' }),
    );

    const archivedSupport = buildSupportService({ characterStatus: 'archived' });
    await expect(
      archivedSupport.service.validateCharactersForNewChat(TEST_USER_ID, [
        TEST_CHARACTER_ID,
      ]),
    ).rejects.toThrow(CharacterArchivedException);

    const missingPersonaSupport = buildSupportService({ personaFound: false });
    await expect(
      missingPersonaSupport.service.resolvePersonaSnapshot(
        TEST_USER_ID,
        TEST_PERSONA_ID,
      ),
    ).rejects.toThrow(PersonaNotFoundException);
  });
});
