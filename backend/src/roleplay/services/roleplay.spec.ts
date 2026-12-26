import { ConfigService } from '@nestjs/config';
import type { AiService } from '../../ai/services/ai.service';
import type { PromptBuilderService } from '../../ai/services/prompt-builder.service';
import type { SseStreamEvent } from '../../common/types/sse-events.types';
import type { Chat } from '../../shared/entities/chat.entity';
import type { Message } from '../../shared/entities/message.entity';
import { CharacterAlreadyInChatException } from '../../shared/exceptions/chat-character.exceptions';
import { GenerationInProgressException } from '../../shared/exceptions/chat.exceptions';
import type { MessageRepository } from '../../shared/repositories/message.repository';
import type { AiCredentialResolverService } from '../../shared/services/ai-credential-resolver.service';
import type { ChatBaseService } from '../../shared/services/chat-base.service';
import { ChatGenerationLockService } from '../../shared/services/chat-generation-lock.service';
import type { TurnStreamSupportService } from '../../shared/services/turn-stream-support.service';
import type { GameState } from '../entities/game-state.entity';
import { InvalidRollTokenException } from '../exceptions/dice-roll.exceptions';
import type { GameStateRepository } from '../repositories/game-state.repository';
import { DiceService } from './dice.service';
import { GameStateService } from './game-state.service';
import { RoleplayStatePatchService } from './roleplay-state-patch.service';
import { RoleplayTurnService } from './roleplay-turn.service';

function createDiceService(): DiceService {
  const configService = {
    getOrThrow: jest.fn().mockReturnValue('dice-signing-secret-for-tests-123456'),
  } as unknown as ConfigService;
  return new DiceService(configService);
}

function createSampleGameState(overrides: Partial<GameState> = {}): GameState {
  return {
    chatId: 'chat-rpg-1',
    location: 'Bosque de Ceniza',
    currentObjective: 'Encontrar la llave',
    attributes: [
      {
        key: 'health',
        name: 'Vida',
        description: null,
        currentValue: 18,
        maxValue: 20,
      },
    ],
    inventory: [{ name: 'Daga', quantity: 1, description: null }],
    npcNotes: [],
    activeStatuses: ['Alerta'],
    previousTurnSnapshot: {
      location: 'Posada del Roble',
      currentObjective: 'Salir al bosque',
      attributes: [
        { key: 'health', name: 'Vida', currentValue: 20, maxValue: 20 },
      ],
      inventory: [],
      npcNotes: [],
      activeStatuses: [],
      turnUserMessageSequence: 2,
      capturedAt: '2026-12-26T20:00:00.000Z',
    },
    updatedAt: new Date('2026-12-26T20:10:00.000Z'),
    ...overrides,
  } as GameState;
}

describe('Roleplay domain services (DiceService, GameStateService, RoleplayStatePatchService, RoleplayTurnService)', () => {
  describe('DiceService', () => {
    it('applies fair, favorable, and epic bias roll counts and rejects replayed, tampered, foreign, or expired tokens', () => {
      const diceService = createDiceService();

      const fairResult = diceService.rollDice({
        chatId: 'chat-1',
        userId: 'user-1',
        sides: 20,
        modifier: 2,
        difficulty: 12,
        biasMode: 'fair',
        reason: 'Prueba justa',
      });
      expect(fairResult.diceRoll.rawRolls).toHaveLength(1);
      expect(fairResult.diceRoll.chosenRoll).toBe(fairResult.diceRoll.rawRolls[0]);

      const favorableResult = diceService.rollDice({
        chatId: 'chat-1',
        userId: 'user-1',
        sides: 20,
        modifier: 0,
        difficulty: null,
        biasMode: 'favorable',
        reason: null,
      });
      expect(favorableResult.diceRoll.rawRolls).toHaveLength(2);
      expect(favorableResult.diceRoll.chosenRoll).toBe(
        Math.max(...favorableResult.diceRoll.rawRolls),
      );

      const epicResult = diceService.rollDice({
        chatId: 'chat-1',
        userId: 'user-1',
        sides: 20,
        modifier: 10,
        difficulty: null,
        biasMode: 'epic',
        reason: null,
      });
      expect(epicResult.diceRoll.rawRolls).toHaveLength(3);

      // Foreign chat / user rejected before consumption
      expect(() =>
        diceService.consumeRollToken(fairResult.rollToken, 'chat-2', 'user-1'),
      ).toThrow(InvalidRollTokenException);
      expect(() =>
        diceService.consumeRollToken(fairResult.rollToken, 'chat-1', 'user-2'),
      ).toThrow(InvalidRollTokenException);

      // Tampered signature rejected
      expect(() =>
        diceService.consumeRollToken(
          `${fairResult.rollToken}tampered`,
          'chat-1',
          'user-1',
        ),
      ).toThrow(InvalidRollTokenException);

      // First valid consumption succeeds
      const consumed = diceService.consumeRollToken(
        fairResult.rollToken,
        'chat-1',
        'user-1',
      );
      expect(consumed.total).toBe(fairResult.diceRoll.total);

      // Replay of same token is rejected
      expect(() =>
        diceService.consumeRollToken(fairResult.rollToken, 'chat-1', 'user-1'),
      ).toThrow(InvalidRollTokenException);

      // Expired token is rejected
      const expiredNow = Date.now() + 10 * 60 * 1_000;
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(expiredNow);
      expect(() =>
        diceService.consumeRollToken(favorableResult.rollToken, 'chat-1', 'user-1'),
      ).toThrow(InvalidRollTokenException);
      nowSpy.mockRestore();
    });
  });

  describe('GameStateService', () => {
    it('sanitizes malformed Phase 2 JSON fields and clamps location to 160 characters without throwing', async () => {
      const currentState = createSampleGameState();
      const applyPatchWithSnapshot = jest.fn(
        async (_chatId: string, snapshot, nextFields) => ({
          ...currentState,
          ...nextFields,
          previousTurnSnapshot: snapshot,
        }),
      );
      const gameStateRepository = {
        applyPatchWithSnapshot,
      } as unknown as GameStateRepository;
      const chatBaseService = {} as ChatBaseService;
      const lockService = new ChatGenerationLockService();

      const service = new GameStateService(
        gameStateRepository,
        chatBaseService,
        lockService,
      );

      const hostilePatch = JSON.stringify({
        location: 'L'.repeat(220),
        currentObjective: 12345, // invalid type -> ignored
        attributeDeltas: 'not-an-array',
        inventoryAdded: [
          { name: 999, quantity: 2 },
          { name: 'Poción', quantity: 'two' },
          { name: 'Antorcha', quantity: 2 },
        ],
        inventoryRemoved: null,
        statusesAdded: [42, '  Envenenado  ', ''],
        statusesRemoved: { bad: true },
        npcNotesUpserted: [{ name: 1, note: 'x' }, { name: 'Borm', note: 'Aliado' }],
      });

      const { updatedState, stateChanges } = await service.applyAiPatchWithSnapshot(
        'chat-rpg-1',
        currentState,
        hostilePatch,
        4,
      );

      expect(updatedState.location).toHaveLength(160);
      expect(updatedState.currentObjective).toBe('Encontrar la llave');
      expect(updatedState.inventory).toEqual([
        { name: 'Daga', quantity: 1, description: null },
        { name: 'Antorcha', quantity: 2, description: null },
      ]);
      expect(updatedState.activeStatuses).toEqual(['Alerta', 'Envenenado']);
      expect(updatedState.npcNotes).toEqual([{ name: 'Borm', note: 'Aliado' }]);
      expect(updatedState.previousTurnSnapshot?.turnUserMessageSequence).toBe(4);
      expect(stateChanges.length).toBeGreaterThan(0);
    });

    it('acquires ChatGenerationLockService during manual updates and rejects concurrent modifications', async () => {
      const lockService = new ChatGenerationLockService();
      lockService.acquireLock('chat-rpg-1');

      const service = new GameStateService(
        {} as GameStateRepository,
        {
          getOwnedChat: jest
            .fn()
            .mockResolvedValue({ id: 'chat-rpg-1', mode: 'roleplay_game' }),
        } as unknown as ChatBaseService,
        lockService,
      );

      await expect(
        service.updateGameStateManually('user-1', 'chat-rpg-1', {
          location: 'Taberna',
        }),
      ).rejects.toThrow(GenerationInProgressException);
    });
  });

  describe('RoleplayStatePatchService & RoleplayTurnService', () => {
    it('preserves narration when Phase 2 applyAiPatchWithSnapshot throws an unexpected error', async () => {
      const currentGameState = createSampleGameState();
      const persistSnapshotWithoutStateChanges = jest
        .fn()
        .mockResolvedValue(currentGameState);
      const aiService = {
        resolveInternalTaskModel: jest.fn().mockReturnValue({
          modelKey: 'nemotron-3-5-lightning',
          providerModelId: 'nvidia/nemotron-3.5-lightning',
          supportsStructuredJson: true,
        }),
        completeText: jest.fn().mockResolvedValue({
          content: '{"location": "Nueva zona"}',
        }),
      } as unknown as AiService;
      const gameStateService = {
        applyAiPatchWithSnapshot: jest
          .fn()
          .mockRejectedValue(new Error('DB write error in phase 2')),
        persistSnapshotWithoutStateChanges,
      } as unknown as GameStateService;

      const patchService = new RoleplayStatePatchService(
        aiService,
        gameStateService,
      );
      const emittedEvents: SseStreamEvent[] = [];

      const result = await patchService.extractAndApplyPatchIfNeeded({
        chat: {
          id: 'chat-rpg-1',
          activeProvider: 'openrouter',
          activeModelKey: 'mimo-v2-6-flash',
        } as Chat,
        activeModelEntry: {
          modelKey: 'mimo-v2-6-flash',
          displayName: 'MiMo',
          providerModelId: 'xiaomi/mimo-v2.6-flash',
          modality: 'chat',
          requiresApiKey: true,
          supportsStructuredJson: true,
          contextWindowTokens: 1_000_000,
          isActive: true,
        },
        decryptedApiKey: 'sk-or-test',
        streamMode: 'new',
        finishReason: 'stop',
        narrationText: 'El dragón despierta sobre las ruinas.',
        currentGameState,
        diceRollEvent: null,
        turnUserMessageSequence: 4,
        sendEvent: (event) => emittedEvents.push(event),
      });

      expect(result).toBeNull();
      expect(persistSnapshotWithoutStateChanges).toHaveBeenCalledWith(
        'chat-rpg-1',
        currentGameState,
        4,
      );
      expect(emittedEvents).toEqual([
        { event: 'status', payload: { stage: 'updating_game_state' } },
      ]);
    });

    it('does NOT restore previous turn GameState when editing a user turn whose only assistant attempt failed', async () => {
      const lockService = new ChatGenerationLockService();
      const invalidateReplaceUserTurnAndRestoreSnapshot = jest
        .fn()
        .mockResolvedValue({
          replacedMessage: {
            id: 'msg-5',
            sequence: 5,
            senderRole: 'user',
            content: 'Nuevo intento',
            status: 'valid',
            createdAt: new Date('2026-12-26T20:20:00.000Z'),
          } as Message,
          gameState: createSampleGameState(),
        });

      const roleplayTurnService = new RoleplayTurnService(
        {
          getOwnedChat: jest
            .fn()
            .mockResolvedValue({ id: 'chat-rpg-1', mode: 'roleplay_game' }),
        } as unknown as ChatBaseService,
        new GameStateService(
          {} as GameStateRepository,
          {} as ChatBaseService,
          lockService,
        ),
        {} as RoleplayStatePatchService,
        createDiceService(),
        {
          invalidateReplaceUserTurnAndRestoreSnapshot,
        } as unknown as GameStateRepository,
        {
          findLatestValidUserMessage: jest.fn().mockResolvedValue({
            id: 'msg-3',
            sequence: 3,
            senderRole: 'user',
            status: 'valid',
          }),
          findNonInvalidatedFromSequence: jest.fn().mockResolvedValue([
            { id: 'msg-3', sequence: 3, senderRole: 'user', status: 'valid' },
            { id: 'msg-4', sequence: 4, senderRole: 'assistant', status: 'failed' },
          ]),
        } as unknown as MessageRepository,
        lockService,
        {} as AiCredentialResolverService,
        {} as TurnStreamSupportService,
        {} as AiService,
        {} as PromptBuilderService,
      );

      await roleplayTurnService.editLastUserTurn('user-1', 'chat-rpg-1', {
        content: 'Nuevo intento',
      });

      expect(invalidateReplaceUserTurnAndRestoreSnapshot).toHaveBeenCalledWith({
        chatId: 'chat-rpg-1',
        displacedMessageIds: ['msg-3', 'msg-4'],
        newUserContent: 'Nuevo intento',
        shouldRestoreSnapshot: false,
        expectedTurnUserSequence: 3,
      });
    });

    it('rejects duplicate participants when creating a roleplay chat', async () => {
      const service = new RoleplayTurnService(
        {} as ChatBaseService,
        {} as GameStateService,
        {} as RoleplayStatePatchService,
        createDiceService(),
        {} as GameStateRepository,
        {} as MessageRepository,
        new ChatGenerationLockService(),
        {} as AiCredentialResolverService,
        {} as TurnStreamSupportService,
        {} as AiService,
        {} as PromptBuilderService,
      );

      await expect(
        service.createChat('user-1', {
          participants: [
            { characterId: 'char-1', roleInChat: 'game_master' },
            { characterId: 'char-1', roleInChat: 'companion' },
          ],
          activeProvider: 'ollama',
          activeModelKey: 'qwen-9b-local',
        }),
      ).rejects.toThrow(CharacterAlreadyInChatException);
    });
  });
});
