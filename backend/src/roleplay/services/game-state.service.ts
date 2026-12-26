import { Injectable } from '@nestjs/common';
import type { MessageStateChangeEvent } from '../../shared/entities/domain.types';
import { ChatModeMismatchException } from '../../shared/exceptions/chat.exceptions';
import { ChatBaseService } from '../../shared/services/chat-base.service';
import type { UpdateGameStateDto } from '../dto/roleplay.dto';
import type {
  GameState,
  GameStateAttribute,
  GameStateInventoryItem,
  GameStateNpcNote,
  GameStatePreviousTurnSnapshot,
} from '../entities/game-state.entity';
import { GameStateNotFoundException } from '../exceptions/game-state.exceptions';
import {
  GameStateRepository,
  type MutableGameStateFields,
} from '../repositories/game-state.repository';

export interface GameStateView {
  chatId: string;
  location: string | null;
  currentObjective: string | null;
  attributes: GameStateAttribute[];
  inventory: GameStateInventoryItem[];
  npcNotes: GameStateNpcNote[];
  activeStatuses: string[];
  canRevertLastTurn: boolean;
  updatedAt: string;
}

interface RawGameStatePatch {
  location?: string | null;
  currentObjective?: string | null;
  attributeDeltas?: Array<{ key: string; delta: number }>;
  inventoryAdded?: Array<{ name: string; quantity: number; description?: string }>;
  inventoryRemoved?: Array<{ name: string; quantity: number }>;
  statusesAdded?: string[];
  statusesRemoved?: string[];
  npcNotesUpserted?: Array<{ name: string; note: string }>;
}

@Injectable()
export class GameStateService {
  constructor(
    private readonly gameStateRepository: GameStateRepository,
    private readonly chatBaseService: ChatBaseService,
  ) {}

  async getGameState(userId: string, chatId: string): Promise<GameStateView> {
    await this.assertOwnedRoleplayChat(userId, chatId);
    const gameState = await this.getExistingGameState(chatId);
    return this.toGameStateView(gameState);
  }

  async updateGameStateManually(
    userId: string,
    chatId: string,
    dto: UpdateGameStateDto,
  ): Promise<GameStateView> {
    await this.assertOwnedRoleplayChat(userId, chatId);
    await this.getExistingGameState(chatId);

    const updatedState = await this.gameStateRepository.updateMutableFields(
      chatId,
      {
        ...(dto.location !== undefined ? { location: dto.location } : {}),
        ...(dto.currentObjective !== undefined
          ? { currentObjective: dto.currentObjective }
          : {}),
        ...(dto.attributes !== undefined ? { attributes: dto.attributes } : {}),
        ...(dto.inventory !== undefined ? { inventory: dto.inventory } : {}),
        ...(dto.npcNotes !== undefined ? { npcNotes: dto.npcNotes } : {}),
        ...(dto.activeStatuses !== undefined
          ? { activeStatuses: dto.activeStatuses }
          : {}),
      },
    );

    if (!updatedState) {
      throw new GameStateNotFoundException();
    }
    return this.toGameStateView(updatedState);
  }

  async getExistingGameState(chatId: string): Promise<GameState> {
    const gameState = await this.gameStateRepository.findByChatId(chatId);
    if (!gameState) {
      throw new GameStateNotFoundException();
    }
    return gameState;
  }

  captureSnapshot(gameState: GameState): GameStatePreviousTurnSnapshot {
    return {
      location: gameState.location,
      currentObjective: gameState.currentObjective,
      attributes: structuredClone(gameState.attributes),
      inventory: structuredClone(gameState.inventory),
      npcNotes: structuredClone(gameState.npcNotes),
      activeStatuses: [...gameState.activeStatuses],
      capturedAt: new Date().toISOString(),
    };
  }

  async applyAiPatchWithSnapshot(
    chatId: string,
    currentState: GameState,
    rawPatchText: string,
  ): Promise<{
    updatedState: GameState;
    stateChanges: MessageStateChangeEvent[];
  }> {
    const snapshot = this.captureSnapshot(currentState);
    const parsedPatch = this.parseRawPatchJson(rawPatchText);

    if (!parsedPatch) {
      const stateWithSnapshot =
        await this.gameStateRepository.applyPatchWithSnapshot(chatId, snapshot, {
          location: currentState.location,
          currentObjective: currentState.currentObjective,
          attributes: currentState.attributes,
          inventory: currentState.inventory,
          npcNotes: currentState.npcNotes,
          activeStatuses: currentState.activeStatuses,
        });
      return { updatedState: stateWithSnapshot, stateChanges: [] };
    }

    const { nextFields, stateChanges } = this.mergePatchIntoState(
      currentState,
      parsedPatch,
    );
    const updatedState = await this.gameStateRepository.applyPatchWithSnapshot(
      chatId,
      snapshot,
      nextFields,
    );

    return { updatedState, stateChanges };
  }

  async restorePreviousSnapshot(chatId: string): Promise<GameState> {
    const restoredState =
      await this.gameStateRepository.restoreFromPreviousSnapshot(chatId);
    if (!restoredState) {
      throw new GameStateNotFoundException();
    }
    return restoredState;
  }

  toGameStateView(gameState: GameState): GameStateView {
    return {
      chatId: gameState.chatId,
      location: gameState.location,
      currentObjective: gameState.currentObjective,
      attributes: gameState.attributes,
      inventory: gameState.inventory,
      npcNotes: gameState.npcNotes,
      activeStatuses: gameState.activeStatuses,
      canRevertLastTurn: gameState.previousTurnSnapshot !== null,
      updatedAt: gameState.updatedAt.toISOString(),
    };
  }

  private async assertOwnedRoleplayChat(
    userId: string,
    chatId: string,
  ): Promise<void> {
    const chat = await this.chatBaseService.getOwnedChat(userId, chatId);
    if (chat.mode !== 'roleplay_game') {
      throw new ChatModeMismatchException();
    }
  }

  private parseRawPatchJson(rawText: string): RawGameStatePatch | null {
    const cleanedText = rawText
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();

    if (cleanedText.length === 0) {
      return null;
    }

    try {
      const parsedValue = JSON.parse(cleanedText) as unknown;
      if (typeof parsedValue !== 'object' || parsedValue === null) {
        return null;
      }
      return parsedValue as RawGameStatePatch;
    } catch {
      return null;
    }
  }

  private mergePatchIntoState(
    currentState: GameState,
    patch: RawGameStatePatch,
  ): {
    nextFields: MutableGameStateFields;
    stateChanges: MessageStateChangeEvent[];
  } {
    const stateChanges: MessageStateChangeEvent[] = [];

    const location =
      patch.location !== undefined ? patch.location : currentState.location;
    if (patch.location !== undefined && patch.location !== currentState.location) {
      stateChanges.push({ target: 'location', summary: String(patch.location) });
    }

    const currentObjective =
      patch.currentObjective !== undefined
        ? patch.currentObjective
        : currentState.currentObjective;
    if (
      patch.currentObjective !== undefined &&
      patch.currentObjective !== currentState.currentObjective
    ) {
      stateChanges.push({
        target: 'objective',
        summary: String(patch.currentObjective),
      });
    }

    const attributes = this.applyAttributeDeltas(
      currentState.attributes,
      patch.attributeDeltas ?? [],
      stateChanges,
    );
    const inventory = this.applyInventoryChanges(
      currentState.inventory,
      patch.inventoryAdded ?? [],
      patch.inventoryRemoved ?? [],
      stateChanges,
    );
    const activeStatuses = this.applyStatusChanges(
      currentState.activeStatuses,
      patch.statusesAdded ?? [],
      patch.statusesRemoved ?? [],
      stateChanges,
    );
    const npcNotes = this.applyNpcNoteChanges(
      currentState.npcNotes,
      patch.npcNotesUpserted ?? [],
      stateChanges,
    );

    return {
      nextFields: {
        location,
        currentObjective,
        attributes,
        inventory,
        npcNotes,
        activeStatuses,
      },
      stateChanges,
    };
  }

  private applyAttributeDeltas(
    currentAttributes: GameStateAttribute[],
    deltas: Array<{ key: string; delta: number }>,
    stateChanges: MessageStateChangeEvent[],
  ): GameStateAttribute[] {
    const nextAttributes = structuredClone(currentAttributes);

    for (const deltaEntry of deltas) {
      if (typeof deltaEntry.key !== 'string' || typeof deltaEntry.delta !== 'number') {
        continue;
      }
      const targetAttribute = nextAttributes.find(
        (attribute) => attribute.key === deltaEntry.key,
      );
      if (!targetAttribute) {
        continue;
      }

      const rawUpdatedValue = targetAttribute.currentValue + deltaEntry.delta;
      targetAttribute.currentValue =
        targetAttribute.maxValue !== null && targetAttribute.maxValue !== undefined
          ? Math.min(targetAttribute.maxValue, Math.max(0, rawUpdatedValue))
          : rawUpdatedValue;

      stateChanges.push({
        target: 'attribute',
        key: deltaEntry.key,
        delta: deltaEntry.delta,
      });
    }

    return nextAttributes;
  }

  private applyInventoryChanges(
    currentInventory: GameStateInventoryItem[],
    addedItems: Array<{ name: string; quantity: number; description?: string }>,
    removedItems: Array<{ name: string; quantity: number }>,
    stateChanges: MessageStateChangeEvent[],
  ): GameStateInventoryItem[] {
    const nextInventory = structuredClone(currentInventory);

    for (const addedEntry of addedItems) {
      if (!addedEntry.name || typeof addedEntry.quantity !== 'number' || addedEntry.quantity <= 0) {
        continue;
      }
      const existing = nextInventory.find(
        (inventoryItem) =>
          inventoryItem.name.toLowerCase() === addedEntry.name.toLowerCase(),
      );
      if (existing) {
        existing.quantity += addedEntry.quantity;
      } else {
        nextInventory.push({
          name: addedEntry.name.trim(),
          quantity: addedEntry.quantity,
          description: addedEntry.description ?? null,
        });
      }
      stateChanges.push({
        target: 'inventory',
        delta: addedEntry.quantity,
        summary: addedEntry.name.trim(),
      });
    }

    for (const removedEntry of removedItems) {
      if (!removedEntry.name || typeof removedEntry.quantity !== 'number' || removedEntry.quantity <= 0) {
        continue;
      }
      const targetIndex = nextInventory.findIndex(
        (inventoryItem) =>
          inventoryItem.name.toLowerCase() === removedEntry.name.toLowerCase(),
      );
      if (targetIndex === -1) {
        continue;
      }
      nextInventory[targetIndex].quantity -= removedEntry.quantity;
      if (nextInventory[targetIndex].quantity <= 0) {
        nextInventory.splice(targetIndex, 1);
      }
      stateChanges.push({
        target: 'inventory',
        delta: -removedEntry.quantity,
        summary: removedEntry.name.trim(),
      });
    }

    return nextInventory;
  }

  private applyStatusChanges(
    currentStatuses: string[],
    addedStatuses: string[],
    removedStatuses: string[],
    stateChanges: MessageStateChangeEvent[],
  ): string[] {
    const statusSet = new Set(currentStatuses);

    for (const addedStatus of addedStatuses) {
      const trimmedStatus = addedStatus.trim();
      if (trimmedStatus.length > 0 && !statusSet.has(trimmedStatus)) {
        statusSet.add(trimmedStatus);
        stateChanges.push({ target: 'status', summary: `+${trimmedStatus}` });
      }
    }

    for (const removedStatus of removedStatuses) {
      const trimmedStatus = removedStatus.trim();
      if (statusSet.delete(trimmedStatus)) {
        stateChanges.push({ target: 'status', summary: `-${trimmedStatus}` });
      }
    }

    return [...statusSet];
  }

  private applyNpcNoteChanges(
    currentNpcNotes: GameStateNpcNote[],
    upsertedNotes: Array<{ name: string; note: string }>,
    stateChanges: MessageStateChangeEvent[],
  ): GameStateNpcNote[] {
    const nextNotes = structuredClone(currentNpcNotes);

    for (const noteEntry of upsertedNotes) {
      const trimmedName = noteEntry.name?.trim();
      const trimmedNote = noteEntry.note?.trim();
      if (!trimmedName || !trimmedNote) {
        continue;
      }
      const existing = nextNotes.find(
        (npc) => npc.name.toLowerCase() === trimmedName.toLowerCase(),
      );
      if (existing) {
        existing.note = trimmedNote;
      } else {
        nextNotes.push({ name: trimmedName, note: trimmedNote });
      }
      stateChanges.push({ target: 'npc', summary: trimmedName });
    }

    return nextNotes;
  }
}
