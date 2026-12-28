import { Injectable } from '@nestjs/common';
import type { AiChatMessage } from '../adapters/ai-provider.interface';

// Character.introduction se omite deliberadamente del contrato para impedir que entre al prompt.
export interface PromptCharacterContext {
  name: string;
  roleInChat: 'game_master' | 'primary' | 'companion';
  personality: string;
  localNotes?: string | null;
  isActiveInScene: boolean;
}

export interface PromptLorebookEntry {
  title: string;
  content: string;
  priority: number;
}

export interface PromptMemorySummary {
  summaryText: string;
  endSequence: number;
}

export interface PromptCompactAttribute {
  name: string;
  currentValue: number;
  maxValue?: number | null;
}

export interface PromptCompactInventoryItem {
  name: string;
  quantity: number;
}

export interface PromptCompactNpcNote {
  name: string;
  note: string;
}

export interface PromptDiceRollContext {
  sides: number;
  chosenRoll: number;
  modifier: number;
  total: number;
  difficulty?: number | null;
  outcome: 'success' | 'partial_success' | 'failure';
  reason?: string | null;
}

export interface PromptGameStateContext {
  location?: string | null;
  currentObjective?: string | null;
  initialScenario?: string | null;
  attributes: PromptCompactAttribute[];
  inventory: PromptCompactInventoryItem[];
  activeStatuses: string[];
  npcNotes: PromptCompactNpcNote[];
  diceRoll?: PromptDiceRollContext | null;
}

export interface PromptMessageEntry {
  senderRole: 'user' | 'assistant' | 'system';
  content: string;
  speakerName?: string | null;
}

export interface BuildPromptInput {
  mode: 'standard_chat' | 'roleplay_game';
  characters: PromptCharacterContext[];
  personaSnapshot?: string | null;
  lorebookEntries?: PromptLorebookEntry[];
  memorySummaries?: PromptMemorySummary[];
  gameState?: PromptGameStateContext | null;
  recentMessages: PromptMessageEntry[];
  contextWindowTokens: number;
  maxOutputTokens: number;
}

const CHARS_PER_TOKEN_ESTIMATE = 4;
const LOREBOOK_BUDGET_RATIO = 0.15;
const MEMORY_SUMMARY_BUDGET_RATIO = 0.25;
const MINIMUM_INPUT_BUDGET_TOKENS = 512;

@Injectable()
export class PromptBuilderService {
  buildMessages(input: BuildPromptInput): AiChatMessage[] {
    const inputBudgetTokens = this.calculateInputTokenBudget(
      input.contextWindowTokens,
      input.maxOutputTokens,
    );

    const staticSystemMessages = [
      this.buildCharacterIdentityLayer(input.mode, input.characters),
      this.buildPersonaLayer(input.personaSnapshot),
    ].filter((message): message is AiChatMessage => message !== null);

    const lorebookLayer = this.buildLorebookLayer(
      input.lorebookEntries ?? [],
      Math.floor(inputBudgetTokens * LOREBOOK_BUDGET_RATIO),
    );
    const memoryLayer = this.buildMemorySummaryLayer(
      input.memorySummaries ?? [],
      Math.floor(inputBudgetTokens * MEMORY_SUMMARY_BUDGET_RATIO),
    );
    const gameStateLayer =
      input.mode === 'roleplay_game' && input.gameState
        ? this.buildGameStateLayer(input.gameState)
        : null;

    const systemLayers = [
      ...staticSystemMessages,
      lorebookLayer,
      memoryLayer,
      gameStateLayer,
    ].filter((message): message is AiChatMessage => message !== null);

    const usedSystemTokens = this.estimateMessagesTokenCount(systemLayers);
    const remainingBudgetTokens = Math.max(
      0,
      inputBudgetTokens - usedSystemTokens,
    );

    const existingSystemContents = new Set(
      systemLayers.map((layer) => layer.content.trim()),
    );
    const deduplicatedRecentMessages = input.recentMessages.filter(
      (entry) =>
        entry.senderRole !== 'system' ||
        !existingSystemContents.has(entry.content.trim()),
    );

    const windowedMessages = this.selectRecentMessagesWithinBudget(
      deduplicatedRecentMessages,
      remainingBudgetTokens,
    );

    return [...systemLayers, ...windowedMessages];
  }

  estimateTokenCount(text: string): number {
    if (text.length === 0) {
      return 0;
    }
    return Math.ceil(text.length / CHARS_PER_TOKEN_ESTIMATE);
  }

  private calculateInputTokenBudget(
    contextWindowTokens: number,
    maxOutputTokens: number,
  ): number {
    return Math.max(
      MINIMUM_INPUT_BUDGET_TOKENS,
      contextWindowTokens - maxOutputTokens,
    );
  }

  private buildCharacterIdentityLayer(
    mode: 'standard_chat' | 'roleplay_game',
    characters: PromptCharacterContext[],
  ): AiChatMessage | null {
    const activeCharacters = this.deduplicateActiveCharacters(characters);
    if (activeCharacters.length === 0) {
      return null;
    }

    const modeDirective =
      mode === 'roleplay_game'
        ? 'Actúa como Maestro de Juego (GM): narra el mundo con coherencia, controla NPCs secundarios y respeta el estado de partida y el resultado interpretado de cada tirada de dado.'
        : 'Mantén una interpretación coherente con la personalidad, voz y tono de los personajes activos en la escena.';

    const characterSections = activeCharacters.map((character) => {
      const lines = [
        `### ${character.name} (${character.roleInChat})`,
        character.personality.trim(),
      ];
      if (character.localNotes && character.localNotes.trim().length > 0) {
        lines.push(`Notas locales de escena: ${character.localNotes.trim()}`);
      }
      return lines.join('\n');
    });

    return {
      role: 'system',
      content: `${modeDirective}\n\n${characterSections.join('\n\n')}`,
    };
  }

  private deduplicateActiveCharacters(
    characters: PromptCharacterContext[],
  ): PromptCharacterContext[] {
    const seenKeys = new Set<string>();
    const uniqueCharacters: PromptCharacterContext[] = [];

    for (const character of characters) {
      if (!character.isActiveInScene) {
        continue;
      }
      const dedupeKey = `${character.name.trim().toLowerCase()}::${character.roleInChat}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);
      uniqueCharacters.push(character);
    }

    return uniqueCharacters;
  }

  private buildPersonaLayer(
    personaSnapshot: string | null | undefined,
  ): AiChatMessage | null {
    if (!personaSnapshot || personaSnapshot.trim().length === 0) {
      return null;
    }

    return {
      role: 'system',
      content: `Identidad del jugador en la historia:\n${personaSnapshot.trim()}`,
    };
  }

  private buildLorebookLayer(
    entries: PromptLorebookEntry[],
    lorebookBudgetTokens: number,
  ): AiChatMessage | null {
    if (entries.length === 0 || lorebookBudgetTokens <= 0) {
      return null;
    }

    const sortedEntries = [...entries].sort(
      (leftEntry, rightEntry) => rightEntry.priority - leftEntry.priority,
    );

    const selectedBlocks: string[] = [];
    let consumedTokens = 0;

    for (const entry of sortedEntries) {
      const formattedBlock = `- ${entry.title}: ${entry.content.trim()}`;
      const blockTokens = this.estimateTokenCount(formattedBlock);
      if (consumedTokens + blockTokens > lorebookBudgetTokens) {
        continue;
      }
      selectedBlocks.push(formattedBlock);
      consumedTokens += blockTokens;
    }

    if (selectedBlocks.length === 0) {
      return null;
    }

    return {
      role: 'system',
      content: `Reglas de mundo relevantes:\n${selectedBlocks.join('\n')}`,
    };
  }

  private buildMemorySummaryLayer(
    summaries: PromptMemorySummary[],
    memoryBudgetTokens: number,
  ): AiChatMessage | null {
    if (summaries.length === 0) {
      return null;
    }

    const orderedSummaries = [...summaries].sort(
      (leftSummary, rightSummary) =>
        leftSummary.endSequence - rightSummary.endSequence,
    );
    const fullContent = this.formatMemorySummariesContent(orderedSummaries);
    if (this.estimateTokenCount(fullContent) <= memoryBudgetTokens) {
      return { role: 'system', content: fullContent };
    }

    // Solo recorta resúmenes antiguos al acercarse al límite de la ventana, conservando siempre el más reciente.
    const selectedSummaries = this.selectRecentSummariesWithinBudget(
      orderedSummaries,
      memoryBudgetTokens,
    );
    return {
      role: 'system',
      content: this.formatMemorySummariesContent(selectedSummaries),
    };
  }

  private selectRecentSummariesWithinBudget(
    orderedSummaries: PromptMemorySummary[],
    memoryBudgetTokens: number,
  ): PromptMemorySummary[] {
    const selectedDescending: PromptMemorySummary[] = [];
    let usedTokens = this.estimateTokenCount(
      'Resumen de eventos anteriores:\n',
    );

    for (let index = orderedSummaries.length - 1; index >= 0; index--) {
      const candidate = orderedSummaries[index];
      const lineTokens = this.estimateTokenCount(
        `- ${candidate.summaryText.trim()}\n`,
      );
      const mustKeepLatest = selectedDescending.length === 0;
      if (!mustKeepLatest && usedTokens + lineTokens > memoryBudgetTokens) {
        break;
      }
      selectedDescending.push(candidate);
      usedTokens += lineTokens;
    }

    return selectedDescending.reverse();
  }

  private formatMemorySummariesContent(
    orderedSummaries: PromptMemorySummary[],
  ): string {
    const summaryLines = orderedSummaries.map(
      (summary) => `- ${summary.summaryText.trim()}`,
    );
    return `Resumen de eventos anteriores:\n${summaryLines.join('\n')}`;
  }

  private buildGameStateLayer(gameState: PromptGameStateContext): AiChatMessage {
    const stateLines: string[] = ['Estado actual de la partida:'];

    if (gameState.initialScenario) {
      stateLines.push(`Escenario inicial: ${gameState.initialScenario}`);
    }
    if (gameState.location) {
      stateLines.push(`Ubicación: ${gameState.location}`);
    }
    if (gameState.currentObjective) {
      stateLines.push(`Objetivo: ${gameState.currentObjective}`);
    }
    if (gameState.attributes.length > 0) {
      const compactAttributes = gameState.attributes.map((attribute) =>
        attribute.maxValue !== null && attribute.maxValue !== undefined
          ? `${attribute.name}: ${attribute.currentValue}/${attribute.maxValue}`
          : `${attribute.name}: ${attribute.currentValue}`,
      );
      stateLines.push(`Atributos: ${compactAttributes.join(', ')}`);
    }
    if (gameState.inventory.length > 0) {
      const compactInventory = gameState.inventory.map(
        (inventoryItem) => `${inventoryItem.name} x${inventoryItem.quantity}`,
      );
      stateLines.push(`Inventario: ${compactInventory.join(', ')}`);
    }
    if (gameState.activeStatuses.length > 0) {
      stateLines.push(`Estados activos: ${gameState.activeStatuses.join(', ')}`);
    }
    if (gameState.npcNotes.length > 0) {
      const formattedNpcs = gameState.npcNotes.map(
        (npc) => `${npc.name} (${npc.note})`,
      );
      stateLines.push(`NPCs conocidos: ${formattedNpcs.join('; ')}`);
    }
    if (gameState.diceRoll) {
      stateLines.push(this.formatDiceRollLine(gameState.diceRoll));
    }

    return {
      role: 'system',
      content: stateLines.join('\n'),
    };
  }

  private formatDiceRollLine(diceRoll: PromptDiceRollContext): string {
    const modifierLabel =
      diceRoll.modifier >= 0 ? `+${diceRoll.modifier}` : `${diceRoll.modifier}`;
    const difficultySegment =
      diceRoll.difficulty !== null && diceRoll.difficulty !== undefined
        ? ` vs dificultad ${diceRoll.difficulty}`
        : '';
    const reasonSegment = diceRoll.reason ? ` (${diceRoll.reason})` : '';

    return `Tirada del turno${reasonSegment}: d${diceRoll.sides}=${diceRoll.chosenRoll} ${modifierLabel} => total ${diceRoll.total}${difficultySegment} | resultado interpretado: ${diceRoll.outcome}`;
  }

  private selectRecentMessagesWithinBudget(
    recentMessages: PromptMessageEntry[],
    budgetTokens: number,
  ): AiChatMessage[] {
    if (recentMessages.length === 0) {
      return [];
    }

    const formattedMessages = recentMessages.map((entry) =>
      this.toAiChatMessage(entry),
    );
    const selectedMessages: AiChatMessage[] = [];
    let consumedTokens = 0;

    for (let i = formattedMessages.length - 1; i >= 0; i--) {
      const candidateMessage = formattedMessages[i];
      const messageTokens = this.estimateTokenCount(candidateMessage.content);
      const isMandatoryLatestMessage = i === formattedMessages.length - 1;

      if (!isMandatoryLatestMessage && consumedTokens + messageTokens > budgetTokens) {
        break;
      }

      selectedMessages.push(candidateMessage);
      consumedTokens += messageTokens;
    }

    return selectedMessages.reverse();
  }

  private toAiChatMessage(entry: PromptMessageEntry): AiChatMessage {
    if (entry.senderRole === 'assistant' && entry.speakerName) {
      return {
        role: 'assistant',
        content: `[${entry.speakerName}]: ${entry.content}`,
      };
    }
    return {
      role: entry.senderRole,
      content: entry.content,
    };
  }

  private estimateMessagesTokenCount(messages: AiChatMessage[]): number {
    return messages.reduce(
      (totalTokens, message) => totalTokens + this.estimateTokenCount(message.content),
      0,
    );
  }
}
