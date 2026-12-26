import { Injectable } from '@nestjs/common';
import type { Character } from '../entities/character.entity';
import type { ChatCharacter } from '../entities/chat-character.entity';
import type { Chat } from '../entities/chat.entity';
import type { LorebookEntry } from '../entities/lorebook-entry.entity';
import type { MemorySummary } from '../entities/memory-summary.entity';
import type { Message } from '../entities/message.entity';
import type { Persona } from '../entities/persona.entity';
import type { Tag } from '../entities/tag.entity';
import {
  InvalidBackupPayloadException,
  UnsupportedSchemaVersionException,
} from '../exceptions/backup.exceptions';
import {
  BackupRepository,
  type BackupImportBundle,
  type ExportedGameStateRow,
  type ImportedCounts,
} from '../repositories/backup.repository';
import { normalizeSlug } from './avatar-url.helper';
import { CharacterService } from './character.service';
import { ChatBaseService } from './chat-base.service';

const SUPPORTED_SCHEMA_VERSION = '1.0';
const SUPPORTED_EXPORT_TYPES = ['character', 'chat', 'full_backup'] as const;
type BackupExportType = (typeof SUPPORTED_EXPORT_TYPES)[number];

interface RawBackupEnvelope {
  schemaVersion?: unknown;
  exportType?: unknown;
  data?: unknown;
}

export interface BackupImportResultView {
  exportType: BackupExportType;
  schemaVersion: string;
  importedCounts: ImportedCounts;
}

@Injectable()
export class BackupService {
  constructor(
    private readonly backupRepository: BackupRepository,
    private readonly characterService: CharacterService,
    private readonly chatBaseService: ChatBaseService,
  ) {}

  async exportCharacter(userId: string, characterId: string) {
    await this.characterService.getReadableCharacter(userId, characterId);
    const { character, tags, lorebookEntries } =
      await this.backupRepository.loadCharacterExportBundle(characterId);
    const exportedCharacter = character as Character;

    return {
      filename: `character-${normalizeSlug(exportedCharacter.name) || exportedCharacter.id}.json`,
      payload: {
        schemaVersion: SUPPORTED_SCHEMA_VERSION,
        exportType: 'character' as const,
        exportedAt: new Date().toISOString(),
        data: {
          tags: tags.map((tag) => this.mapTag(tag)),
          character: this.mapCharacter(
            exportedCharacter,
            tags.map((tag) => tag.id),
          ),
          lorebookEntries: lorebookEntries.map((entry) =>
            this.mapLorebookEntry(entry),
          ),
        },
      },
    };
  }

  async exportChat(
    userId: string,
    chatId: string,
    includeInvalidated: boolean,
  ) {
    await this.chatBaseService.getOwnedChat(userId, chatId);
    const bundle = await this.backupRepository.loadChatExportBundle(
      chatId,
      includeInvalidated,
    );
    const exportedChat = bundle.chat as Chat;

    return {
      filename: `chat-${exportedChat.id.slice(0, 8)}.json`,
      payload: {
        schemaVersion: SUPPORTED_SCHEMA_VERSION,
        exportType: 'chat' as const,
        exportedAt: new Date().toISOString(),
        includesInvalidatedMessages: includeInvalidated,
        data: {
          tags: bundle.tags.map((tag) => this.mapTag(tag)),
          characters: bundle.characters.map((character) =>
            this.mapCharacter(
              character,
              bundle.characterTagMap.get(character.id) ?? [],
            ),
          ),
          lorebookEntries: bundle.lorebookEntries.map((entry) =>
            this.mapLorebookEntry(entry),
          ),
          chat: this.mapChat(exportedChat),
          chatCharacters: bundle.chatCharacters.map((link) =>
            this.mapChatCharacter(link),
          ),
          gameState: bundle.gameState
            ? this.mapGameState(bundle.gameState)
            : null,
          memorySummaries: bundle.memorySummaries.map((summary) =>
            this.mapMemorySummary(summary),
          ),
          messages: bundle.messages.map((message) => this.mapMessage(message)),
        },
      },
    };
  }

  async exportFullBackup(userId: string, includeInvalidated: boolean) {
    const bundle = await this.backupRepository.loadFullExportBundle(
      userId,
      includeInvalidated,
    );
    const dateSuffix = new Date().toISOString().slice(0, 10);

    return {
      filename: `backup-${dateSuffix}.json`,
      payload: {
        schemaVersion: SUPPORTED_SCHEMA_VERSION,
        exportType: 'full_backup' as const,
        exportedAt: new Date().toISOString(),
        includesInvalidatedMessages: includeInvalidated,
        data: {
          personas: bundle.personas.map((persona) => this.mapPersona(persona)),
          tags: bundle.tags.map((tag) => this.mapTag(tag)),
          characters: bundle.characters.map((character) =>
            this.mapCharacter(
              character,
              bundle.characterTagMap.get(character.id) ?? [],
            ),
          ),
          lorebookEntries: bundle.lorebookEntries.map((entry) =>
            this.mapLorebookEntry(entry),
          ),
          chats: bundle.chats.map((chat) => this.mapChat(chat)),
          chatCharacters: bundle.chatCharacters.map((link) =>
            this.mapChatCharacter(link),
          ),
          gameStates: bundle.gameStates.map((state) => this.mapGameState(state)),
          memorySummaries: bundle.memorySummaries.map((summary) =>
            this.mapMemorySummary(summary),
          ),
          messages: bundle.messages.map((message) => this.mapMessage(message)),
        },
      },
    };
  }

  async importBackup(
    userId: string,
    rawEnvelope: unknown,
  ): Promise<BackupImportResultView> {
    const { exportType, dataRecord } = this.validateEnvelope(rawEnvelope);
    const normalizedBundle = this.buildImportBundle(
      userId,
      exportType,
      dataRecord,
    );
    const importedCounts =
      await this.backupRepository.importBundleTransactionally(normalizedBundle);

    return {
      exportType,
      schemaVersion: SUPPORTED_SCHEMA_VERSION,
      importedCounts,
    };
  }

  private validateEnvelope(rawEnvelope: unknown): {
    exportType: BackupExportType;
    dataRecord: Record<string, unknown>;
  } {
    if (typeof rawEnvelope !== 'object' || rawEnvelope === null) {
      throw new InvalidBackupPayloadException('Backup root must be a JSON object');
    }

    const envelope = rawEnvelope as RawBackupEnvelope;
    if (envelope.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
      throw new UnsupportedSchemaVersionException();
    }

    if (
      typeof envelope.exportType !== 'string' ||
      !SUPPORTED_EXPORT_TYPES.includes(envelope.exportType as BackupExportType)
    ) {
      throw new InvalidBackupPayloadException('Unsupported exportType value');
    }

    if (typeof envelope.data !== 'object' || envelope.data === null) {
      throw new InvalidBackupPayloadException('Missing backup data object');
    }

    return {
      exportType: envelope.exportType as BackupExportType,
      dataRecord: envelope.data as Record<string, unknown>,
    };
  }

  private buildImportBundle(
    userId: string,
    exportType: BackupExportType,
    dataRecord: Record<string, unknown>,
  ): BackupImportBundle {
    if (exportType === 'character') {
      const singleCharacter = dataRecord.character;
      if (typeof singleCharacter !== 'object' || singleCharacter === null) {
        throw new InvalidBackupPayloadException('Missing character object');
      }
      return {
        userId,
        personas: [],
        tags: this.readArray(dataRecord.tags),
        characters: [singleCharacter as BackupImportBundle['characters'][number]],
        lorebookEntries: this.readArray(dataRecord.lorebookEntries),
        chats: [],
        chatCharacters: [],
        gameStates: [],
        memorySummaries: [],
        messages: [],
      };
    }

    if (exportType === 'chat') {
      const singleChat = dataRecord.chat;
      if (typeof singleChat !== 'object' || singleChat === null) {
        throw new InvalidBackupPayloadException('Missing chat object');
      }
      const singleGameState = dataRecord.gameState;
      return {
        userId,
        personas: [],
        tags: this.readArray(dataRecord.tags),
        characters: this.readArray(dataRecord.characters),
        lorebookEntries: this.readArray(dataRecord.lorebookEntries),
        chats: [singleChat as BackupImportBundle['chats'][number]],
        chatCharacters: this.readArray(dataRecord.chatCharacters),
        gameStates:
          typeof singleGameState === 'object' && singleGameState !== null
            ? [singleGameState as BackupImportBundle['gameStates'][number]]
            : [],
        memorySummaries: this.readArray(dataRecord.memorySummaries),
        messages: this.readArray(dataRecord.messages),
      };
    }

    return {
      userId,
      personas: this.readArray(dataRecord.personas),
      tags: this.readArray(dataRecord.tags),
      characters: this.readArray(dataRecord.characters),
      lorebookEntries: this.readArray(dataRecord.lorebookEntries),
      chats: this.readArray(dataRecord.chats),
      chatCharacters: this.readArray(dataRecord.chatCharacters),
      gameStates: this.readArray(dataRecord.gameStates),
      memorySummaries: this.readArray(dataRecord.memorySummaries),
      messages: this.readArray(dataRecord.messages),
    };
  }

  private readArray<T>(rawValue: unknown): T[] {
    if (rawValue === undefined || rawValue === null) {
      return [];
    }
    if (!Array.isArray(rawValue)) {
      throw new InvalidBackupPayloadException('Expected array in backup section');
    }
    return rawValue as T[];
  }

  private mapPersona(persona: Persona) {
    return {
      id: persona.id,
      name: persona.name,
      pronouns: persona.pronouns,
      description: persona.description,
    };
  }

  private mapTag(tag: Tag) {
    return {
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
    };
  }

  private mapCharacter(character: Character, tagIds: string[]) {
    return {
      id: character.id,
      name: character.name,
      introduction: character.introduction,
      personality: character.personality,
      welcomeMessage: character.welcomeMessage,
      suggestedMode: character.suggestedMode,
      visibility: character.visibility,
      allowDerivatives: character.allowDerivatives,
      status: character.status,
      avatarSource: character.avatarSource,
      avatarReference: character.avatarReference,
      imageGenerationMeta: character.imageGenerationMeta,
      tagIds,
    };
  }

  private mapLorebookEntry(entry: LorebookEntry) {
    return {
      id: entry.id,
      characterId: entry.characterId,
      title: entry.title,
      content: entry.content,
      keywords: entry.keywords,
      priority: entry.priority,
      isEnabled: entry.isEnabled,
    };
  }

  private mapChat(chat: Chat) {
    return {
      id: chat.id,
      personaId: chat.personaId,
      personaSnapshot: chat.personaSnapshot,
      title: chat.title,
      mode: chat.mode,
      activeProvider: chat.activeProvider,
      activeModelKey: chat.activeModelKey,
      maxOutputTokens: chat.maxOutputTokens,
      diceBiasMode: chat.diceBiasMode,
      lastActivityAt: chat.lastActivityAt.toISOString(),
    };
  }

  private mapChatCharacter(link: ChatCharacter) {
    return {
      id: link.id,
      chatId: link.chatId,
      characterId: link.characterId,
      roleInChat: link.roleInChat,
      isActiveInScene: link.isActiveInScene,
      localNotes: link.localNotes,
    };
  }

  private mapGameState(gameState: ExportedGameStateRow) {
    return {
      chatId: gameState.chatId,
      location: gameState.location,
      currentObjective: gameState.currentObjective,
      attributes: gameState.attributes,
      inventory: gameState.inventory,
      npcNotes: gameState.npcNotes,
      activeStatuses: gameState.activeStatuses,
    };
  }

  private mapMemorySummary(summary: MemorySummary) {
    return {
      id: summary.id,
      chatId: summary.chatId,
      summaryText: summary.summaryText,
      startSequence: summary.startSequence,
      endSequence: summary.endSequence,
      tokenCount: summary.tokenCount,
    };
  }

  private mapMessage(message: Message) {
    return {
      id: message.id,
      chatId: message.chatId,
      chatCharacterId: message.chatCharacterId,
      sequence: message.sequence,
      senderRole: message.senderRole,
      content: message.content,
      status: message.status,
      providerModelId: message.providerModelId,
      promptTokens: message.promptTokens,
      completionTokens: message.completionTokens,
      estimatedCostUsd: message.estimatedCostUsd,
      rpgEvent: message.rpgEvent,
      isSummarized: message.isSummarized,
    };
  }
}
