import { Injectable } from '@nestjs/common';
import type { MessageStateChangeEvent } from '../../shared/entities/domain.types';
import { ChatModeMismatchException } from '../../shared/exceptions/chat.exceptions';
import { ChatBaseService } from '../../shared/services/chat-base.service';
import { ChatGenerationLockService } from '../../shared/services/chat-generation-lock.service';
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

const MAX_LOCATION_LENGTH = 160;

export interface GameStateView {
  chatId: string;
  location: string | null;
  currentObjective: string | null;
  initialScenario: string | null;
  attributes: GameStateAttribute[];
  inventory: GameStateInventoryItem[];
  npcNotes: GameStateNpcNote[];
  activeStatuses: string[];
  canRevertLastTurn: boolean;
  updatedAt: string;
}

interface SanitizedAttributeDelta {
  key: string;
  delta: number;
}

interface SanitizedInventoryAddedItem {
  name: string;
  quantity: number;
  description: string | null;
}

interface SanitizedInventoryRemovedItem {
  name: string;
  quantity: number;
}

interface SanitizedNpcNoteUpsert {
  name: string;
  note: string;
}

interface SanitizedGameStatePatch {
  hasLocation: boolean;
  location: string | null;
  hasCurrentObjective: boolean;
  currentObjective: string | null;
  attributeDeltas: SanitizedAttributeDelta[];
  inventoryAdded: SanitizedInventoryAddedItem[];
  inventoryRemoved: SanitizedInventoryRemovedItem[];
  statusesAdded: string[];
  statusesRemoved: string[];
  npcNotesUpserted: SanitizedNpcNoteUpsert[];
}

@Injectable()
export class GameStateService {
  constructor(
    private readonly gameStateRepository: GameStateRepository,
    private readonly chatBaseService: ChatBaseService,
    private readonly generationLockService: ChatGenerationLockService,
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
    this.generationLockService.acquireLock(chatId);

    try {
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
    } finally {
      this.generationLockService.releaseLock(chatId);
    }
  }

  async getExistingGameState(chatId: string): Promise<GameState> {
    const gameState = await this.gameStateRepository.findByChatId(chatId);
    if (!gameState) {
      throw new GameStateNotFoundException();
    }
    return gameState;
  }

  captureSnapshot(
    gameState: GameState,
    turnUserMessageSequence?: number | null,
  ): GameStatePreviousTurnSnapshot {
    return {
      location: gameState.location,
      currentObjective: gameState.currentObjective,
      attributes: structuredClone(gameState.attributes),
      inventory: structuredClone(gameState.inventory),
      npcNotes: structuredClone(gameState.npcNotes),
      activeStatuses: [...gameState.activeStatuses],
      ...(turnUserMessageSequence !== undefined
        ? { turnUserMessageSequence }
        : {}),
      capturedAt: new Date().toISOString(),
    };
  }

  async persistSnapshotWithoutStateChanges(
    chatId: string,
    currentState: GameState,
    turnUserMessageSequence?: number | null,
  ): Promise<GameState> {
    const snapshot = this.captureSnapshot(currentState, turnUserMessageSequence);
    return this.gameStateRepository.applyPatchWithSnapshot(chatId, snapshot, {
      location: currentState.location,
      currentObjective: currentState.currentObjective,
      attributes: currentState.attributes,
      inventory: currentState.inventory,
      npcNotes: currentState.npcNotes,
      activeStatuses: currentState.activeStatuses,
    });
  }

  async applyAiPatchWithSnapshot(
    chatId: string,
    currentState: GameState,
    rawPatchText: string,
    turnUserMessageSequence?: number | null,
  ): Promise<{
    updatedState: GameState;
    stateChanges: MessageStateChangeEvent[];
  }> {
    const snapshot = this.captureSnapshot(currentState, turnUserMessageSequence);
    const rawPatchRecord = this.parseRawPatchRecord(rawPatchText);

    if (!rawPatchRecord) {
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

    const sanitizedPatch = this.sanitizeRawPatchRecord(rawPatchRecord);
    const { nextFields, stateChanges } = this.mergePatchIntoState(
      currentState,
      sanitizedPatch,
    );
    const updatedState = await this.gameStateRepository.applyPatchWithSnapshot(
      chatId,
      snapshot,
      nextFields,
    );

    return { updatedState, stateChanges };
  }

  async restorePreviousSnapshot(
    chatId: string,
    expectedTurnUserSequence?: number,
  ): Promise<GameState> {
    const restoredState =
      await this.gameStateRepository.restoreFromPreviousSnapshot(
        chatId,
        expectedTurnUserSequence,
      );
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
      initialScenario: gameState.initialScenario ?? null,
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

  private parseRawPatchRecord(rawText: string): Record<string, unknown> | null {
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
      if (
        typeof parsedValue !== 'object' ||
        parsedValue === null ||
        Array.isArray(parsedValue)
      ) {
        return null;
      }
      return parsedValue as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private sanitizeRawPatchRecord(
    rawRecord: Record<string, unknown>,
  ): SanitizedGameStatePatch {
    const sanitizedLocation = this.sanitizeNullableString(
      rawRecord.location,
      MAX_LOCATION_LENGTH,
    );
    const sanitizedObjective = this.sanitizeNullableString(
      rawRecord.currentObjective,
    );

    return {
      hasLocation: sanitizedLocation.isValid,
      location: sanitizedLocation.value,
      hasCurrentObjective: sanitizedObjective.isValid,
      currentObjective: sanitizedObjective.value,
      attributeDeltas: this.sanitizeAttributeDeltas(rawRecord.attributeDeltas),
      inventoryAdded: this.sanitizeInventoryAdded(rawRecord.inventoryAdded),
      inventoryRemoved: this.sanitizeInventoryRemoved(rawRecord.inventoryRemoved),
      statusesAdded: this.sanitizeStringArray(rawRecord.statusesAdded),
      statusesRemoved: this.sanitizeStringArray(rawRecord.statusesRemoved),
      npcNotesUpserted: this.sanitizeNpcNotesUpserted(rawRecord.npcNotesUpserted),
    };
  }

  private sanitizeNullableString(
    rawValue: unknown,
    maxLength?: number,
  ): { isValid: boolean; value: string | null } {
    if (rawValue === null) {
      return { isValid: true, value: null };
    }
    if (typeof rawValue !== 'string') {
      return { isValid: false, value: null };
    }
    const trimmed = rawValue.trim();
    const bounded = maxLength ? trimmed.slice(0, maxLength) : trimmed;
    return { isValid: true, value: bounded };
  }

  private sanitizeAttributeDeltas(rawValue: unknown): SanitizedAttributeDelta[] {
    if (!Array.isArray(rawValue)) {
      return [];
    }

    const sanitizedDeltas: SanitizedAttributeDelta[] = [];
    for (const candidate of rawValue) {
      if (!this.isPlainRecord(candidate)) {
        continue;
      }
      const key = typeof candidate.key === 'string' ? candidate.key.trim() : '';
      const delta = candidate.delta;
      if (key.length === 0 || typeof delta !== 'number' || !Number.isFinite(delta)) {
        continue;
      }
      sanitizedDeltas.push({ key, delta });
    }
    return sanitizedDeltas;
  }

  private sanitizeInventoryAdded(
    rawValue: unknown,
  ): SanitizedInventoryAddedItem[] {
    if (!Array.isArray(rawValue)) {
      return [];
    }

    const sanitizedItems: SanitizedInventoryAddedItem[] = [];
    for (const candidate of rawValue) {
      if (!this.isPlainRecord(candidate)) {
        continue;
      }
      const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
      const quantity = candidate.quantity;
      const isValidQuantity =
        typeof quantity === 'number' && Number.isFinite(quantity) && quantity > 0;
      if (name.length === 0 || !isValidQuantity) {
        continue;
      }
      const description =
        typeof candidate.description === 'string'
          ? candidate.description.trim()
          : null;
      sanitizedItems.push({ name, quantity, description });
    }
    return sanitizedItems;
  }

  private sanitizeInventoryRemoved(
    rawValue: unknown,
  ): SanitizedInventoryRemovedItem[] {
    if (!Array.isArray(rawValue)) {
      return [];
    }

    const sanitizedItems: SanitizedInventoryRemovedItem[] = [];
    for (const candidate of rawValue) {
      if (!this.isPlainRecord(candidate)) {
        continue;
      }
      const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
      const quantity = candidate.quantity;
      const isValidQuantity =
        typeof quantity === 'number' && Number.isFinite(quantity) && quantity > 0;
      if (name.length === 0 || !isValidQuantity) {
        continue;
      }
      sanitizedItems.push({ name, quantity });
    }
    return sanitizedItems;
  }

  private sanitizeStringArray(rawValue: unknown): string[] {
    if (!Array.isArray(rawValue)) {
      return [];
    }

    return rawValue
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }

  private sanitizeNpcNotesUpserted(rawValue: unknown): SanitizedNpcNoteUpsert[] {
    if (!Array.isArray(rawValue)) {
      return [];
    }

    const sanitizedNotes: SanitizedNpcNoteUpsert[] = [];
    for (const candidate of rawValue) {
      if (!this.isPlainRecord(candidate)) {
        continue;
      }
      const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
      const note = typeof candidate.note === 'string' ? candidate.note.trim() : '';
      if (name.length === 0 || note.length === 0) {
        continue;
      }
      sanitizedNotes.push({ name, note });
    }
    return sanitizedNotes;
  }

  private isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private mergePatchIntoState(
    currentState: GameState,
    patch: SanitizedGameStatePatch,
  ): {
    nextFields: MutableGameStateFields;
    stateChanges: MessageStateChangeEvent[];
  } {
    const stateChanges: MessageStateChangeEvent[] = [];

    const location = patch.hasLocation ? patch.location : currentState.location;
    if (patch.hasLocation && patch.location !== currentState.location) {
      stateChanges.push({ target: 'location', summary: String(patch.location) });
    }

    const currentObjective = patch.hasCurrentObjective
      ? patch.currentObjective
      : currentState.currentObjective;
    if (
      patch.hasCurrentObjective &&
      patch.currentObjective !== currentState.currentObjective
    ) {
      stateChanges.push({
        target: 'objective',
        summary: String(patch.currentObjective),
      });
    }

    const attributes = this.applyAttributeDeltas(
      currentState.attributes,
      patch.attributeDeltas,
      stateChanges,
    );
    const inventory = this.applyInventoryChanges(
      currentState.inventory,
      patch.inventoryAdded,
      patch.inventoryRemoved,
      stateChanges,
    );
    const activeStatuses = this.applyStatusChanges(
      currentState.activeStatuses,
      patch.statusesAdded,
      patch.statusesRemoved,
      stateChanges,
    );
    const npcNotes = this.applyNpcNoteChanges(
      currentState.npcNotes,
      patch.npcNotesUpserted,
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
    deltas: SanitizedAttributeDelta[],
    stateChanges: MessageStateChangeEvent[],
  ): GameStateAttribute[] {
    const nextAttributes = structuredClone(currentAttributes);

    for (const deltaEntry of deltas) {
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
    addedItems: SanitizedInventoryAddedItem[],
    removedItems: SanitizedInventoryRemovedItem[],
    stateChanges: MessageStateChangeEvent[],
  ): GameStateInventoryItem[] {
    const nextInventory = structuredClone(currentInventory);

    for (const addedEntry of addedItems) {
      const existing = nextInventory.find(
        (inventoryItem) =>
          inventoryItem.name.toLowerCase() === addedEntry.name.toLowerCase(),
      );
      if (existing) {
        existing.quantity += addedEntry.quantity;
      } else {
        nextInventory.push({
          name: addedEntry.name,
          quantity: addedEntry.quantity,
          description: addedEntry.description,
        });
      }
      stateChanges.push({
        target: 'inventory',
        delta: addedEntry.quantity,
        summary: addedEntry.name,
      });
    }

    for (const removedEntry of removedItems) {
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
        summary: removedEntry.name,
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
      if (!statusSet.has(addedStatus)) {
        statusSet.add(addedStatus);
        stateChanges.push({ target: 'status', summary: `+${addedStatus}` });
      }
    }

    for (const removedStatus of removedStatuses) {
      if (statusSet.delete(removedStatus)) {
        stateChanges.push({ target: 'status', summary: `-${removedStatus}` });
      }
    }

    return [...statusSet];
  }

  private applyNpcNoteChanges(
    currentNpcNotes: GameStateNpcNote[],
    upsertedNotes: SanitizedNpcNoteUpsert[],
    stateChanges: MessageStateChangeEvent[],
  ): GameStateNpcNote[] {
    const nextNotes = structuredClone(currentNpcNotes);

    for (const noteEntry of upsertedNotes) {
      const existing = nextNotes.find(
        (npc) => npc.name.toLowerCase() === noteEntry.name.toLowerCase(),
      );
      if (existing) {
        existing.note = noteEntry.note;
      } else {
        nextNotes.push({ name: noteEntry.name, note: noteEntry.note });
      }
      stateChanges.push({ target: 'npc', summary: noteEntry.name });
    }

    return nextNotes;
  }
}
