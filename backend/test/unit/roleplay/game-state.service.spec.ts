import { GameStateNotFoundException } from '../../../src/roleplay/exceptions/game-state.exceptions';
import type { GameStateRepository } from '../../../src/roleplay/repositories/game-state.repository';
import { GameStateService } from '../../../src/roleplay/services/game-state.service';
import {
  ChatModeMismatchException,
  ChatNotFoundException,
  GenerationInProgressException,
} from '../../../src/shared/exceptions/chat.exceptions';
import type { ChatBaseService } from '../../../src/shared/services/chat-base.service';
import { ChatGenerationLockService } from '../../../src/shared/services/chat-generation-lock.service';
import { buildChatEntity, TEST_CHAT_ID } from '../../fixtures/chats.fixture';
import { buildGameStateEntity } from '../../fixtures/game-state.fixture';
import { TEST_USER_ID } from '../../fixtures/users.fixture';

describe('GameStateService', () => {
  function buildService(options?: {
    chatMode?: 'standard_chat' | 'roleplay_game';
    chatNotFound?: boolean;
    gameState?: ReturnType<typeof buildGameStateEntity> | null;
    lockService?: ChatGenerationLockService;
  }) {
    const baseState = buildGameStateEntity();
    const lockService = options?.lockService ?? new ChatGenerationLockService();

    const gameStateRepository = {
      findByChatId: jest
        .fn()
        .mockResolvedValue(
          options?.gameState === undefined ? baseState : options.gameState,
        ),
      updateMutableFields: jest.fn(async (_chatId: string, fields) => ({
        ...baseState,
        ...fields,
      })),
      applyPatchWithSnapshot: jest.fn(
        async (_chatId: string, snapshot, nextFields) => ({
          ...baseState,
          ...nextFields,
          previousTurnSnapshot: snapshot,
        }),
      ),
      restoreFromPreviousSnapshot: jest.fn().mockResolvedValue(baseState),
    } as unknown as GameStateRepository;

    const chatBaseService = {
      getOwnedChat: options?.chatNotFound
        ? jest.fn().mockRejectedValue(new ChatNotFoundException())
        : jest.fn().mockResolvedValue(
            buildChatEntity({
              mode: options?.chatMode ?? 'roleplay_game',
            }),
          ),
    } as unknown as ChatBaseService;

    return {
      service: new GameStateService(
        gameStateRepository,
        chatBaseService,
        lockService,
      ),
      gameStateRepository,
      lockService,
    };
  }

  it('U-GS-01: captureSnapshot creates an independent deep copy without nested previousTurnSnapshot', () => {
    const { service } = buildService();
    const state = buildGameStateEntity();

    const snapshot = service.captureSnapshot(state, 4);
    expect(snapshot).not.toHaveProperty('previousTurnSnapshot');
    expect(snapshot.turnUserMessageSequence).toBe(4);

    state.attributes[0].currentValue = 1;
    state.inventory[0].quantity = 99;
    expect(snapshot.attributes[0].currentValue).toBe(16);
    expect(snapshot.inventory[0].quantity).toBe(1);
  });

  it('U-GS-02: applyAiPatchWithSnapshot clamps attributes to [0, maxValue], merges/removes inventory case-insensitively, deduplicates statuses, and upserts NPC notes', async () => {
    const { service } = buildService();
    const currentState = buildGameStateEntity();

    const rawPatch = JSON.stringify({
      location: 'Santuario Interior',
      currentObjective: 'Derrotar al guardián',
      attributeDeltas: [
        { key: 'health', delta: 10 },
        { key: 'wits', delta: 2 },
      ],
      inventoryAdded: [
        { name: 'daga de hierro', quantity: 2 },
        { name: 'Llave de bronce', quantity: 1, description: 'Abre el sello' },
      ],
      inventoryRemoved: [{ name: 'DAGA DE HIERRO', quantity: 3 }],
      statusesAdded: ['Alerta', 'Bendecido'],
      statusesRemoved: ['Alerta'],
      npcNotesUpserted: [
        { name: 'borm', note: 'Ahora confía plenamente en el grupo.' },
        { name: 'Vael', note: 'Guía silencioso.' },
      ],
    });

    const { updatedState, stateChanges } = await service.applyAiPatchWithSnapshot(
      TEST_CHAT_ID,
      currentState,
      rawPatch,
      6,
    );

    expect(updatedState.location).toBe('Santuario Interior');
    expect(updatedState.currentObjective).toBe('Derrotar al guardián');
    expect(updatedState.attributes[0].currentValue).toBe(20);
    expect(updatedState.attributes[1].currentValue).toBe(5);
    expect(updatedState.inventory).toEqual([
      { name: 'Llave de bronce', quantity: 1, description: 'Abre el sello' },
    ]);
    expect(updatedState.activeStatuses).toEqual(['Bendecido']);
    expect(updatedState.npcNotes).toEqual([
      { name: 'Borm', note: 'Ahora confía plenamente en el grupo.' },
      { name: 'Vael', note: 'Guía silencioso.' },
    ]);
    expect(stateChanges.length).toBeGreaterThanOrEqual(7);
  });

  it('U-GS-03: unwraps JSON patches wrapped in markdown ```json fences', async () => {
    const { service } = buildService();
    const fencedPatch = '```json\n{"location": "Cripta Sellada"}\n```';

    const { updatedState, stateChanges } = await service.applyAiPatchWithSnapshot(
      TEST_CHAT_ID,
      buildGameStateEntity(),
      fencedPatch,
      2,
    );

    expect(updatedState.location).toBe('Cripta Sellada');
    expect(stateChanges).toEqual([
      { target: 'location', summary: 'Cripta Sellada' },
    ]);
  });

  it('U-GS-04: preserves snapshot without altering fields or throwing on invalid/empty/null JSON patches', async () => {
    const { service } = buildService();
    const currentState = buildGameStateEntity();

    for (const badRaw of ['{bad', '', 'null', '[]']) {
      const result = await service.applyAiPatchWithSnapshot(
        TEST_CHAT_ID,
        currentState,
        badRaw,
        4,
      );
      expect(result.stateChanges).toEqual([]);
      expect(result.updatedState.location).toBe(currentState.location);
    }
  });

  it('U-GS-05: throws ChatNotFoundException, ChatModeMismatchException, and GameStateNotFoundException on invalid preconditions', async () => {
    const missingChat = buildService({ chatNotFound: true });
    await expect(
      missingChat.service.getGameState(TEST_USER_ID, TEST_CHAT_ID),
    ).rejects.toThrow(ChatNotFoundException);

    const standardChat = buildService({ chatMode: 'standard_chat' });
    await expect(
      standardChat.service.getGameState(TEST_USER_ID, TEST_CHAT_ID),
    ).rejects.toThrow(ChatModeMismatchException);

    const missingState = buildService({ gameState: null });
    await expect(
      missingState.service.getGameState(TEST_USER_ID, TEST_CHAT_ID),
    ).rejects.toThrow(GameStateNotFoundException);
  });

  it('U-GS-06 [REG-LOG-01]: sanitizes hostile field types and clamps location to 160 chars without throwing', async () => {
    const { service } = buildService();
    const hostilePatch = JSON.stringify({
      location: 'X'.repeat(200),
      attributeDeltas: 'bad',
      statusesAdded: [123, '  Herido  '],
      inventoryAdded: [{ name: 42, quantity: 1 }],
    });

    const { updatedState } = await service.applyAiPatchWithSnapshot(
      TEST_CHAT_ID,
      buildGameStateEntity(),
      hostilePatch,
      8,
    );

    expect(updatedState.location).toHaveLength(160);
    expect(updatedState.activeStatuses).toEqual(['Alerta', 'Herido']);
    expect(updatedState.inventory).toHaveLength(1);
  });

  it('U-GS-07 [REG-LOG-02]: rejects concurrent manual GameState updates with 409 GenerationInProgressException when stream lock is held', async () => {
    const lockService = new ChatGenerationLockService();
    lockService.acquireLock(TEST_CHAT_ID);
    const { service } = buildService({ lockService });

    await expect(
      service.updateGameStateManually(TEST_USER_ID, TEST_CHAT_ID, {
        location: 'Taberna',
      }),
    ).rejects.toThrow(GenerationInProgressException);
  });
});
