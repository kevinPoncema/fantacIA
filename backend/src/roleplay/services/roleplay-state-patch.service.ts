import { Injectable, Logger } from '@nestjs/common';
import type { AiUsageMetrics } from '../../ai/adapters/ai-provider.interface';
import type { AiModelCatalogEntry } from '../../ai/catalogs/ai-provider.types';
import { AiService } from '../../ai/services/ai.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import type {
  SseFinishReason,
  SseStreamEvent,
} from '../../common/types/sse-events.types';
import type { Chat } from '../../shared/entities/chat.entity';
import type {
  MessageDiceRollEvent,
  MessageRpgEvent,
} from '../../shared/entities/domain.types';
import type { GameState } from '../entities/game-state.entity';
import { GameStateService } from './game-state.service';

const STATE_PATCH_MAX_OUTPUT_TOKENS = 600;
const OPENROUTER_STATE_PATCH_TIMEOUT_MS = 20_000;
const OLLAMA_STATE_PATCH_TIMEOUT_MS = 45_000;

export interface StatePatchOutcome {
  rpgEvent: MessageRpgEvent | null;
  patchUsage: AiUsageMetrics | null;
}

export interface ExtractAndApplyStatePatchInput {
  chat: Chat;
  activeModelEntry: AiModelCatalogEntry;
  decryptedApiKey: string | undefined;
  streamMode: 'new' | 'continue';
  finishReason: SseFinishReason;
  narrationText: string;
  currentGameState: GameState;
  diceRollEvent: MessageDiceRollEvent | null;
  turnUserMessageSequence: number | null;
  sendEvent: (streamEvent: SseStreamEvent) => void;
}

@Injectable()
export class RoleplayStatePatchService {
  private readonly logger = new Logger(RoleplayStatePatchService.name);

  constructor(
    private readonly aiService: AiService,
    private readonly gameStateService: GameStateService,
  ) {}

  async extractAndApplyPatchIfNeeded(
    input: ExtractAndApplyStatePatchInput,
  ): Promise<StatePatchOutcome> {
    if (!this.shouldRunStatePatch(input)) {
      return {
        rpgEvent: input.diceRollEvent ? { diceRoll: input.diceRollEvent } : null,
        patchUsage: null,
      };
    }

    input.sendEvent({
      event: 'status',
      payload: { stage: 'updating_game_state' },
    });

    const patchModelEntry = this.aiService.resolveInternalTaskModel(
      input.chat.activeProvider,
      input.activeModelEntry.modelKey,
    );

    try {
      const patchCompletion = await this.requestStatePatchCompletion(
        input,
        patchModelEntry,
      );
      if (patchCompletion.content.trim().length === 0) {
        this.logger.warn(
          `Phase 2 state patch returned empty content for chat ${input.chat.id} (${input.chat.activeProvider}/${patchModelEntry.modelKey}, finishReason=${patchCompletion.finishReason})`,
        );
      }

      const { updatedState, stateChanges } =
        await this.gameStateService.applyAiPatchWithSnapshot(
          input.chat.id,
          input.currentGameState,
          patchCompletion.content,
          input.turnUserMessageSequence,
        );

      const rpgEvent: MessageRpgEvent = {
        ...(input.diceRollEvent ? { diceRoll: input.diceRollEvent } : {}),
        stateChanges,
      };

      input.sendEvent({
        event: 'game_state_updated',
        payload: {
          gameState: this.gameStateService.toGameStateView(updatedState),
          rpgEvent,
        },
      });

      return { rpgEvent, patchUsage: patchCompletion.usage ?? null };
    } catch (caughtError: unknown) {
      // Si Fase 2 falla por proveedor, JSON inválido o timeout, la narración ya entregada se preserva intacta.
      const sanitizedReason =
        caughtError instanceof DomainException
          ? `${caughtError.code} (${caughtError.message})`
          : 'unexpected_error';
      this.logger.warn(
        `Phase 2 state patch failed for chat ${input.chat.id} (${input.chat.activeProvider}/${patchModelEntry.modelKey}): ${sanitizedReason}; preserving narration`,
      );
      await this.preserveSnapshotSafely(
        input.chat.id,
        input.currentGameState,
        input.turnUserMessageSequence,
      );

      return {
        rpgEvent: input.diceRollEvent
          ? { diceRoll: input.diceRollEvent, stateChanges: [] }
          : null,
        patchUsage: null,
      };
    }
  }

  private shouldRunStatePatch(input: ExtractAndApplyStatePatchInput): boolean {
    if (
      input.finishReason === 'aborted' ||
      input.narrationText.trim().length === 0
    ) {
      return false;
    }
    if (input.streamMode === 'new') {
      return true;
    }
    return input.streamMode === 'continue' && input.finishReason === 'stop';
  }

  private async requestStatePatchCompletion(
    input: ExtractAndApplyStatePatchInput,
    patchModelEntry: AiModelCatalogEntry,
  ) {
    const patchTimeoutMs =
      input.chat.activeProvider === 'ollama'
        ? OLLAMA_STATE_PATCH_TIMEOUT_MS
        : OPENROUTER_STATE_PATCH_TIMEOUT_MS;

    return this.aiService.completeText({
      provider: input.chat.activeProvider,
      providerModelId: patchModelEntry.providerModelId,
      decryptedApiKey: input.decryptedApiKey,
      maxOutputTokens: STATE_PATCH_MAX_OUTPUT_TOKENS,
      responseFormatJson: patchModelEntry.supportsStructuredJson,
      abortSignal: AbortSignal.timeout(patchTimeoutMs),
      messages: [
        {
          role: 'system',
          content:
            'Extrae únicamente cambios mecánicos ocurridos en la narración en JSON estricto con claves opcionales: location, currentObjective, attributeDeltas ([{key, delta}]), inventoryAdded ([{name, quantity, description?}]), inventoryRemoved ([{name, quantity}]), statusesAdded (string[]), statusesRemoved (string[]), npcNotesUpserted ([{name, note}]). Si no hay cambios, responde {}.',
        },
        {
          role: 'user',
          content: `Estado previo: ${JSON.stringify({
            location: input.currentGameState.location,
            currentObjective: input.currentGameState.currentObjective,
            attributes: input.currentGameState.attributes.map((attribute) => ({
              key: attribute.key,
              name: attribute.name,
              currentValue: attribute.currentValue,
              maxValue: attribute.maxValue,
            })),
            inventory: input.currentGameState.inventory.map((inventoryItem) => ({
              name: inventoryItem.name,
              quantity: inventoryItem.quantity,
            })),
            activeStatuses: input.currentGameState.activeStatuses,
          })}\n\nNarración del turno:\n${input.narrationText}`,
        },
      ],
    });
  }

  private async preserveSnapshotSafely(
    chatId: string,
    currentGameState: GameState,
    turnUserMessageSequence: number | null,
  ): Promise<void> {
    try {
      await this.gameStateService.persistSnapshotWithoutStateChanges(
        chatId,
        currentGameState,
        turnUserMessageSequence,
      );
    } catch {
      this.logger.warn(
        `Could not persist fallback snapshot for chat ${chatId}; continuing to save narration`,
      );
    }
  }
}
