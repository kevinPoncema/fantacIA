import { ConfigService } from '@nestjs/config';
import type { AiStreamChunk } from '../../../src/ai/adapters/ai-provider.interface';
import type { AiService } from '../../../src/ai/services/ai.service';
import { PromptBuilderService } from '../../../src/ai/services/prompt-builder.service';
import type { SseStreamEvent } from '../../../src/common/types/sse-events.types';
import type { SseStreamSession } from '../../../src/common/types/sse-writer.helper';
import { InvalidRollTokenException } from '../../../src/roleplay/exceptions/dice-roll.exceptions';
import type { GameStateRepository } from '../../../src/roleplay/repositories/game-state.repository';
import { DiceService } from '../../../src/roleplay/services/dice.service';
import { GameStateService } from '../../../src/roleplay/services/game-state.service';
import { RoleplayStatePatchService } from '../../../src/roleplay/services/roleplay-state-patch.service';
import { RoleplayTurnService } from '../../../src/roleplay/services/roleplay-turn.service';
import type { Chat } from '../../../src/shared/entities/chat.entity';
import type { Message } from '../../../src/shared/entities/message.entity';
import { CharacterAlreadyInChatException } from '../../../src/shared/exceptions/chat-character.exceptions';
import { ChatModeMismatchException } from '../../../src/shared/exceptions/chat.exceptions';
import type { ChatCharacterRepository } from '../../../src/shared/repositories/chat-character.repository';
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
} from '../../fixtures/characters.fixture';
import {
  buildChatCharacterEntity,
  buildChatEntity,
  buildMessageEntity,
  TEST_CHAT_ID,
} from '../../fixtures/chats.fixture';
import { buildGameStateEntity } from '../../fixtures/game-state.fixture';
import { TEST_USER_ID } from '../../fixtures/users.fixture';

function createFakeSseSession() {
  const events: SseStreamEvent[] = [];
  const abortController = new AbortController();
  const closeSpy = jest.fn();
  const session: SseStreamSession = {
    abortSignal: abortController.signal,
    sendEvent: (event: SseStreamEvent) => events.push(event),
    close: closeSpy,
  };
  return { session, events, closeSpy };
}

describe('RoleplayTurnService', () => {
  function buildServices(overrides?: {
    chat?: Partial<Chat>;
    latestMessage?: Message | null;
    latestUserMessage?: Message | null;
    nonInvalidatedFromSequence?: Message[];
    aiStreamGenerator?: () => AsyncGenerator<AiStreamChunk>;
    phase2Content?: string;
    phase2Error?: Error;
  }) {
    const lockService = new ChatGenerationLockService();
    const diceService = new DiceService({
      getOrThrow: jest.fn().mockReturnValue('dice-signing-secret-rp-unit-123456'),
    } as unknown as ConfigService);

    const gmCharacter = buildCharacterEntity({
      id: TEST_CHARACTER_ID,
      name: 'Maestro de Juego',
      suggestedMode: 'roleplay_game',
      welcomeMessage: 'El bosque oscuro os recibe.',
    });
    const currentGameState = buildGameStateEntity();

    const chatBaseService = {
      getOwnedChat: jest.fn().mockResolvedValue(
        buildChatEntity({
          mode: 'roleplay_game',
          diceBiasMode: 'favorable',
          ...overrides?.chat,
        }),
      ),
    } as unknown as ChatBaseService;

    const invalidateReplaceUserTurnAndRestoreSnapshot = jest.fn().mockResolvedValue({
      replacedMessage: buildMessageEntity({
        id: 'msg-replaced',
        sequence: 5,
        senderRole: 'user',
        content: 'Nuevo intento',
      }),
      gameState: currentGameState,
    });
    const invalidateMessagesAndRestoreSnapshot = jest
      .fn()
      .mockResolvedValue(currentGameState);
    const createRoleplayChatBundle = jest.fn(async (input) => ({
      chat: buildChatEntity({
        mode: 'roleplay_game',
        title: input.title,
        diceBiasMode: input.diceBiasMode,
        personaId: input.personaId,
        personaSnapshot: input.personaSnapshot,
      }),
      chatCharacters: [
        buildChatCharacterEntity({
          character: gmCharacter,
          roleInChat: 'game_master',
        }),
      ],
      gameState: currentGameState,
      initialMessages: input.welcomeMessageContent
        ? [
            buildMessageEntity({
              sequence: 1,
              senderRole: 'assistant',
              content: input.welcomeMessageContent,
            }),
          ]
        : [],
    }));

    const gameStateRepository = {
      findByChatId: jest.fn().mockResolvedValue(currentGameState),
      createRoleplayChatBundle,
      applyPatchWithSnapshot: jest.fn(
        async (_chatId: string, snapshot, nextFields) => ({
          ...currentGameState,
          ...nextFields,
          previousTurnSnapshot: snapshot,
        }),
      ),
      invalidateMessagesAndRestoreSnapshot,
      invalidateReplaceUserTurnAndRestoreSnapshot,
    } as unknown as GameStateRepository;

    const gameStateService = new GameStateService(
      gameStateRepository,
      chatBaseService,
      lockService,
    );

    const insertNextMessage = jest.fn(async (input: Partial<Message>) =>
      buildMessageEntity({
        id: `msg-${Math.random().toString(16).slice(2, 8)}`,
        sequence: 4,
        ...input,
      }),
    );

    const defaultUserMsg = buildMessageEntity({
      id: 'user-msg-3',
      sequence: 3,
      senderRole: 'user',
      content: 'Inspecciono la taberna',
      rpgEvent: {
        diceRoll: {
          sides: 20,
          rawRolls: [8, 16],
          chosenRoll: 16,
          modifier: 3,
          total: 19,
          difficulty: 14,
          biasMode: 'favorable',
          outcome: 'success',
          reason: 'Percepción',
        },
      },
    });

    const messageRepository = {
      insertNextMessage,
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
            buildMessageEntity({
              id: 'gm-msg-4',
              sequence: 4,
              senderRole: 'assistant',
              status: 'failed',
            }),
          ],
        ),
      findContextMessages: jest.fn().mockResolvedValue([defaultUserMsg]),
    } as unknown as MessageRepository;

    const capturedPrompts: unknown[] = [];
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
      resolveInternalTaskModel: jest.fn().mockReturnValue({
        modelKey: 'nemotron-3-5-lightning',
        displayName: 'Nemotron',
        providerModelId: 'nvidia/nemotron-3.5-lightning',
        modality: 'chat',
        requiresApiKey: true,
        supportsStructuredJson: true,
        contextWindowTokens: 262_000,
        isActive: true,
      }),
      streamChat: jest.fn((request: { messages: unknown[] }) => {
        capturedPrompts.push(request.messages);
        if (overrides?.aiStreamGenerator) {
          return overrides.aiStreamGenerator();
        }
        return (async function* () {
          yield { type: 'token' as const, content: 'Encuentras la llave oculta.' };
          yield {
            type: 'usage' as const,
            usage: {
              providerModelId: 'xiaomi/mimo-v2.6-flash',
              promptTokens: 200,
              completionTokens: 30,
              estimatedCostUsd: '0.00004000',
            },
          };
          yield { type: 'done' as const, finishReason: 'stop' as const };
        })();
      }),
      completeText: overrides?.phase2Error
        ? jest.fn().mockRejectedValue(overrides.phase2Error)
        : jest.fn().mockResolvedValue({
            content:
              overrides?.phase2Content ??
              '{"inventoryAdded":[{"name":"Llave oculta","quantity":1}]}',
          }),
    } as unknown as AiService;

    const roleplayStatePatchService = new RoleplayStatePatchService(
      aiService,
      gameStateService,
    );

    const turnStreamSupportService = new TurnStreamSupportService(
      {
        getReadableCharacter: jest.fn().mockResolvedValue(gmCharacter),
      } as unknown as CharacterService,
      {
        findOwnedById: jest.fn().mockResolvedValue(buildPersonaEntity()),
      } as unknown as PersonaRepository,
      {
        findByChatIdWithCharacter: jest.fn().mockResolvedValue([
          buildChatCharacterEntity({
            character: gmCharacter,
            roleInChat: 'game_master',
          }),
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

    const service = new RoleplayTurnService(
      chatBaseService,
      gameStateService,
      roleplayStatePatchService,
      diceService,
      gameStateRepository,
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
      diceService,
      lockService,
      aiService,
      insertNextMessage,
      createRoleplayChatBundle,
      invalidateReplaceUserTurnAndRestoreSnapshot,
      invalidateMessagesAndRestoreSnapshot,
      capturedPrompts,
    };
  }

  it('U-RP-01: creates roleplay_game chat transactionally with initialGameState, personaSnapshot, and GM welcome message', async () => {
    const { service, createRoleplayChatBundle } = buildServices();

    const created = await service.createChat(TEST_USER_ID, {
      title: 'Las Ruinas del Alba',
      personaId: TEST_PERSONA_ID,
      participants: [
        { characterId: TEST_CHARACTER_ID, roleInChat: 'game_master' },
      ],
      activeProvider: 'openrouter',
      activeModelKey: 'mimo-v2-6-flash',
      diceBiasMode: 'favorable',
      includeWelcomeMessage: true,
      initialGameState: {
        location: 'Bosque de Ceniza',
      },
    });

    expect(createRoleplayChatBundle).toHaveBeenCalledTimes(1);
    expect(created.mode).toBe('roleplay_game');
    expect(created.gameState.location).toBe('Bosque de Ceniza');
    expect(created.initialMessages).toHaveLength(1);
  });

  it('U-RP-02: resolves attribute modifier from GameState and applies chat.diceBiasMode in rollDice', async () => {
    const { service } = buildServices();

    const rolled = await service.rollDice(TEST_USER_ID, TEST_CHAT_ID, {
      sides: 20,
      attributeKey: 'wits',
      difficulty: 14,
      reason: 'Detectar engaño',
    });

    expect(rolled.diceRoll.modifier).toBe(3);
    expect(rolled.diceRoll.biasMode).toBe('favorable');
    expect(rolled.diceRoll.rawRolls).toHaveLength(2);
    expect(rolled.rollToken).toContain('.');
  });

  it('U-RP-03: executes full GM turn with rollToken and Phase 2 nemotron patch emitting all expected SSE events', async () => {
    const { service, aiService, insertNextMessage } = buildServices();
    const rolled = await service.rollDice(TEST_USER_ID, TEST_CHAT_ID, {
      sides: 20,
      attributeKey: 'wits',
      difficulty: 14,
    });
    const { session, events } = createFakeSseSession();

    await service.streamNewTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      'Busco el compartimento secreto.',
      rolled.rollToken,
      () => session,
    );

    expect(events.map((e) => e.event)).toEqual([
      'status',
      'status',
      'token',
      'usage',
      'status',
      'game_state_updated',
      'done',
    ]);
    expect(events[4].payload).toEqual({ stage: 'updating_game_state' });
    expect(aiService.completeText).toHaveBeenCalledWith(
      expect.objectContaining({
        providerModelId: 'nvidia/nemotron-3.5-lightning',
      }),
    );
    expect(insertNextMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        senderRole: 'assistant',
        status: 'valid',
        rpgEvent: expect.objectContaining({
          diceRoll: rolled.diceRoll,
          stateChanges: [
            { target: 'inventory', delta: 1, summary: 'Llave oculta' },
          ],
        }),
      }),
    );
  });

  it('U-RP-04: rejects standard_chat mode or invalid rollToken and releases lock', async () => {
    const { session } = createFakeSseSession();

    const wrongMode = buildServices({ chat: { mode: 'standard_chat' } });
    await expect(
      wrongMode.service.streamNewTurn(
        TEST_USER_ID,
        TEST_CHAT_ID,
        'Acción',
        null,
        () => session,
      ),
    ).rejects.toThrow(ChatModeMismatchException);
    expect(() => wrongMode.lockService.acquireLock(TEST_CHAT_ID)).not.toThrow();

    const invalidToken = buildServices();
    await expect(
      invalidToken.service.streamNewTurn(
        TEST_USER_ID,
        TEST_CHAT_ID,
        'Acción',
        'bad.token',
        () => session,
      ),
    ).rejects.toThrow(InvalidRollTokenException);
    expect(() =>
      invalidToken.lockService.acquireLock(TEST_CHAT_ID),
    ).not.toThrow();
  });

  it('U-RP-05: preserves streamed GM narration as valid even when Phase 2 completeText throws', async () => {
    const { service, insertNextMessage } = buildServices({
      phase2Error: new Error('Phase 2 provider failure'),
    });
    const { session, events } = createFakeSseSession();

    await service.streamNewTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      'Avanzo',
      null,
      () => session,
    );

    expect(insertNextMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        senderRole: 'assistant',
        content: 'Encuentras la llave oculta.',
        status: 'valid',
      }),
    );
    expect(events[events.length - 1]).toMatchObject({
      event: 'done',
      payload: { status: 'valid' },
    });
  });

  it('U-RP-08: retries last user turn reusing original diceRoll without duplicating user message', async () => {
    const { service, insertNextMessage, capturedPrompts } = buildServices();
    const { session } = createFakeSseSession();

    await service.streamRetryTurn(
      TEST_USER_ID,
      TEST_CHAT_ID,
      null,
      () => session,
    );

    expect(insertNextMessage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(capturedPrompts[0])).toContain(
      'resultado interpretado: success',
    );
  });

  it('U-RP-09 [REG-LOG-02]: avoids reverting GameState snapshot when displaced turn only had failed assistant attempt', async () => {
    const { service, invalidateReplaceUserTurnAndRestoreSnapshot } =
      buildServices();

    await service.editLastUserTurn(TEST_USER_ID, TEST_CHAT_ID, {
      content: 'Nuevo intento',
    });

    expect(invalidateReplaceUserTurnAndRestoreSnapshot).toHaveBeenCalledWith({
      chatId: TEST_CHAT_ID,
      displacedMessageIds: ['user-msg-3', 'gm-msg-4'],
      newUserContent: 'Nuevo intento',
      shouldRestoreSnapshot: false,
      expectedTurnUserSequence: 3,
    });
  });

  it('U-RP-10 [REG-LOG-12]: rejects duplicate characterId in participants with 409 CharacterAlreadyInChatException', async () => {
    const { service } = buildServices();

    await expect(
      service.createChat(TEST_USER_ID, {
        participants: [
          { characterId: TEST_CHARACTER_ID, roleInChat: 'game_master' },
          { characterId: TEST_CHARACTER_ID, roleInChat: 'companion' },
        ],
        activeProvider: 'ollama',
        activeModelKey: 'qwen-9b-local',
      }),
    ).rejects.toThrow(CharacterAlreadyInChatException);
  });
});
