import type { AiService } from '../../../src/ai/services/ai.service';
import type { SseStreamEvent } from '../../../src/common/types/sse-events.types';
import type { GameStateService } from '../../../src/roleplay/services/game-state.service';
import { RoleplayStatePatchService } from '../../../src/roleplay/services/roleplay-state-patch.service';
import { buildChatEntity, TEST_CHAT_ID } from '../../fixtures/chats.fixture';
import { buildGameStateEntity } from '../../fixtures/game-state.fixture';

const ACTIVE_MODEL = {
  modelKey: 'mimo-v2-6-flash',
  displayName: 'Xiaomi MiMo-V2.6-Flash',
  providerModelId: 'xiaomi/mimo-v2.6-flash',
  modality: 'chat' as const,
  requiresApiKey: true,
  supportsStructuredJson: true,
  contextWindowTokens: 1_000_000,
  isActive: true,
};

describe('RoleplayStatePatchService', () => {
  it('U-RP-03/05: runs Phase 2 with internal task model, emits updating_game_state + game_state_updated, and preserves narration when completeText fails', async () => {
    const currentState = buildGameStateEntity();
    const updatedState = buildGameStateEntity({ location: 'Torre' });

    const aiService = {
      resolveInternalTaskModel: jest.fn().mockReturnValue({
        ...ACTIVE_MODEL,
        modelKey: 'nemotron-3-5-lightning',
        providerModelId: 'nvidia/nemotron-3.5-lightning',
      }),
      completeText: jest.fn().mockResolvedValue({
        content: '{"location":"Torre"}',
      }),
    } as unknown as AiService;

    const gameStateService = {
      applyAiPatchWithSnapshot: jest.fn().mockResolvedValue({
        updatedState,
        stateChanges: [{ target: 'location', summary: 'Torre' }],
      }),
      persistSnapshotWithoutStateChanges: jest
        .fn()
        .mockResolvedValue(currentState),
      toGameStateView: jest.fn().mockReturnValue({
        chatId: TEST_CHAT_ID,
        location: 'Torre',
      }),
    } as unknown as GameStateService;

    const patchService = new RoleplayStatePatchService(
      aiService,
      gameStateService,
    );
    const emitted: SseStreamEvent[] = [];

    const rpgEvent = await patchService.extractAndApplyPatchIfNeeded({
      chat: buildChatEntity({ mode: 'roleplay_game' }),
      activeModelEntry: ACTIVE_MODEL,
      decryptedApiKey: 'sk-or-test',
      streamMode: 'new',
      finishReason: 'stop',
      narrationText: 'Llegas a la torre antigua.',
      currentGameState: currentState,
      diceRollEvent: null,
      turnUserMessageSequence: 4,
      sendEvent: (event) => emitted.push(event),
    });

    expect(aiService.resolveInternalTaskModel).toHaveBeenCalledWith(
      'openrouter',
      'mimo-v2-6-flash',
    );
    expect(emitted.map((e) => e.event)).toEqual([
      'status',
      'game_state_updated',
    ]);
    expect(rpgEvent?.stateChanges).toEqual([
      { target: 'location', summary: 'Torre' },
    ]);

    (aiService.completeText as jest.Mock).mockRejectedValueOnce(
      new Error('Phase 2 timeout'),
    );
    const fallbackResult = await patchService.extractAndApplyPatchIfNeeded({
      chat: buildChatEntity({ mode: 'roleplay_game' }),
      activeModelEntry: ACTIVE_MODEL,
      decryptedApiKey: 'sk-or-test',
      streamMode: 'new',
      finishReason: 'stop',
      narrationText: 'Narración ya transmitida.',
      currentGameState: currentState,
      diceRollEvent: null,
      turnUserMessageSequence: 6,
      sendEvent: jest.fn(),
    });
    expect(fallbackResult).toBeNull();
    expect(
      gameStateService.persistSnapshotWithoutStateChanges,
    ).toHaveBeenCalledWith(TEST_CHAT_ID, currentState, 6);
  });

  it('U-RP-06 [REG-LOG-01]: preserves narration without throwing when applyAiPatchWithSnapshot fails with DB error', async () => {
    const currentState = buildGameStateEntity();
    const persistSnapshotWithoutStateChanges = jest
      .fn()
      .mockResolvedValue(currentState);
    const patchService = new RoleplayStatePatchService(
      {
        resolveInternalTaskModel: jest.fn().mockReturnValue(ACTIVE_MODEL),
        completeText: jest.fn().mockResolvedValue({ content: '{"location":"X"}' }),
      } as unknown as AiService,
      {
        applyAiPatchWithSnapshot: jest
          .fn()
          .mockRejectedValue(new Error('DB write error')),
        persistSnapshotWithoutStateChanges,
      } as unknown as GameStateService,
    );

    const result = await patchService.extractAndApplyPatchIfNeeded({
      chat: buildChatEntity({ mode: 'roleplay_game' }),
      activeModelEntry: ACTIVE_MODEL,
      decryptedApiKey: 'sk-or-test',
      streamMode: 'new',
      finishReason: 'stop',
      narrationText: 'El dragón despierta.',
      currentGameState: currentState,
      diceRollEvent: null,
      turnUserMessageSequence: 4,
      sendEvent: jest.fn(),
    });

    expect(result).toBeNull();
    expect(persistSnapshotWithoutStateChanges).toHaveBeenCalledTimes(1);
  });

  it('U-RP-07: skips Phase 2 completely when turn is aborted or narration is blank', async () => {
    const completeText = jest.fn();
    const sendEvent = jest.fn();
    const patchService = new RoleplayStatePatchService(
      { completeText } as unknown as AiService,
      {} as GameStateService,
    );

    const abortedResult = await patchService.extractAndApplyPatchIfNeeded({
      chat: buildChatEntity({ mode: 'roleplay_game' }),
      activeModelEntry: ACTIVE_MODEL,
      decryptedApiKey: 'sk-or-test',
      streamMode: 'new',
      finishReason: 'aborted',
      narrationText: 'Parcial',
      currentGameState: buildGameStateEntity(),
      diceRollEvent: null,
      turnUserMessageSequence: 4,
      sendEvent,
    });

    const emptyResult = await patchService.extractAndApplyPatchIfNeeded({
      chat: buildChatEntity({ mode: 'roleplay_game' }),
      activeModelEntry: ACTIVE_MODEL,
      decryptedApiKey: 'sk-or-test',
      streamMode: 'new',
      finishReason: 'stop',
      narrationText: '   ',
      currentGameState: buildGameStateEntity(),
      diceRollEvent: null,
      turnUserMessageSequence: 4,
      sendEvent,
    });

    expect(abortedResult).toBeNull();
    expect(emptyResult).toBeNull();
    expect(completeText).not.toHaveBeenCalled();
    expect(sendEvent).not.toHaveBeenCalled();
  });
});
