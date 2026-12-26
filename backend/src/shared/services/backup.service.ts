import { Injectable } from '@nestjs/common';
import { AiService } from '../../ai/services/ai.service';
import type { Character } from '../entities/character.entity';
import type { ChatCharacter } from '../entities/chat-character.entity';
import type { Chat } from '../entities/chat.entity';
import type {
  AvatarSource,
  CharacterStatus,
  CharacterVisibility,
  ChatCharacterRole,
  ChatMode,
  DiceBiasMode,
  ImageGenerationMeta,
  MessageRpgEvent,
  MessageSenderRole,
  MessageStatus,
} from '../entities/domain.types';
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
import { CharacterService } from './character.service';
import { ChatBaseService } from './chat-base.service';
import { normalizeSlug } from './slug.helper';

const SUPPORTED_SCHEMA_VERSION = '1.0';
const SUPPORTED_EXPORT_TYPES = ['character', 'chat', 'full_backup'] as const;
type BackupExportType = (typeof SUPPORTED_EXPORT_TYPES)[number];

const VALID_CHAT_MODES: readonly ChatMode[] = ['standard_chat', 'roleplay_game'];
const VALID_CHARACTER_VISIBILITIES: readonly CharacterVisibility[] = [
  'public',
  'private',
];
const VALID_CHARACTER_STATUSES: readonly CharacterStatus[] = [
  'active',
  'archived',
];
const VALID_AVATAR_SOURCES: readonly AvatarSource[] = [
  'external_url',
  's3_storage',
  'ai_generated',
];
const VALID_CHAT_CHARACTER_ROLES: readonly ChatCharacterRole[] = [
  'game_master',
  'primary',
  'companion',
];
const VALID_MESSAGE_SENDER_ROLES: readonly MessageSenderRole[] = [
  'user',
  'assistant',
  'system',
];
const VALID_MESSAGE_STATUSES: readonly MessageStatus[] = [
  'valid',
  'invalidated',
  'failed',
  'incomplete',
];
const VALID_DICE_BIAS_MODES: readonly DiceBiasMode[] = [
  'fair',
  'favorable',
  'epic',
];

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
    private readonly aiService: AiService,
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
    uploadedFileBuffer?: Buffer,
  ): Promise<BackupImportResultView> {
    const resolvedEnvelope = uploadedFileBuffer
      ? this.parseUploadedBackupFile(uploadedFileBuffer)
      : rawEnvelope;
    const { exportType, dataRecord } = this.validateEnvelope(resolvedEnvelope);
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

  private parseUploadedBackupFile(fileBuffer: Buffer): unknown {
    try {
      return JSON.parse(fileBuffer.toString('utf8')) as unknown;
    } catch {
      throw new InvalidBackupPayloadException(
        'Uploaded backup file does not contain valid JSON',
      );
    }
  }

  private validateEnvelope(rawEnvelope: unknown): {
    exportType: BackupExportType;
    dataRecord: Record<string, unknown>;
  } {
    if (!this.isPlainObject(rawEnvelope)) {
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

    if (!this.isPlainObject(envelope.data)) {
      throw new InvalidBackupPayloadException('Missing backup data object');
    }

    return {
      exportType: envelope.exportType as BackupExportType,
      dataRecord: envelope.data,
    };
  }

  private buildImportBundle(
    userId: string,
    exportType: BackupExportType,
    dataRecord: Record<string, unknown>,
  ): BackupImportBundle {
    if (exportType === 'character') {
      if (!this.isPlainObject(dataRecord.character)) {
        throw new InvalidBackupPayloadException('Missing character object');
      }
      return {
        userId,
        personas: [],
        tags: this.validateTags(dataRecord.tags),
        characters: [this.validateCharacterItem(dataRecord.character)],
        lorebookEntries: this.validateLorebookEntries(dataRecord.lorebookEntries),
        chats: [],
        chatCharacters: [],
        gameStates: [],
        memorySummaries: [],
        messages: [],
      };
    }

    if (exportType === 'chat') {
      if (!this.isPlainObject(dataRecord.chat)) {
        throw new InvalidBackupPayloadException('Missing chat object');
      }
      const rawGameStates =
        dataRecord.gameState !== undefined && dataRecord.gameState !== null
          ? [dataRecord.gameState]
          : [];
      return {
        userId,
        personas: [],
        tags: this.validateTags(dataRecord.tags),
        characters: this.validateCharacters(dataRecord.characters),
        lorebookEntries: this.validateLorebookEntries(dataRecord.lorebookEntries),
        chats: [this.validateChatItem(dataRecord.chat)],
        chatCharacters: this.validateChatCharacters(dataRecord.chatCharacters),
        gameStates: this.validateGameStates(rawGameStates),
        memorySummaries: this.validateMemorySummaries(dataRecord.memorySummaries),
        messages: this.validateMessages(dataRecord.messages),
      };
    }

    return {
      userId,
      personas: this.validatePersonas(dataRecord.personas),
      tags: this.validateTags(dataRecord.tags),
      characters: this.validateCharacters(dataRecord.characters),
      lorebookEntries: this.validateLorebookEntries(dataRecord.lorebookEntries),
      chats: this.validateChats(dataRecord.chats),
      chatCharacters: this.validateChatCharacters(dataRecord.chatCharacters),
      gameStates: this.validateGameStates(dataRecord.gameStates),
      memorySummaries: this.validateMemorySummaries(dataRecord.memorySummaries),
      messages: this.validateMessages(dataRecord.messages),
    };
  }

  private validatePersonas(rawValue: unknown): BackupImportBundle['personas'] {
    return this.readRawArray(rawValue, 'personas').map((entry) => {
      const record = this.assertPlainObject(entry, 'persona');
      return {
        id: this.readRequiredNonEmptyString(record, 'id', 'persona'),
        name: this.readRequiredNonEmptyString(record, 'name', 'persona'),
        pronouns: this.readOptionalNullableString(record, 'pronouns', 'persona'),
        description: this.readOptionalNullableString(
          record,
          'description',
          'persona',
        ),
      };
    });
  }

  private validateTags(rawValue: unknown): BackupImportBundle['tags'] {
    return this.readRawArray(rawValue, 'tags').map((entry) => {
      const record = this.assertPlainObject(entry, 'tag');
      const id = this.readRequiredNonEmptyString(record, 'id', 'tag');
      const name = this.readRequiredNonEmptyString(record, 'name', 'tag');
      const rawSlug = this.readOptionalNullableString(record, 'slug', 'tag');
      const normalizedSlug = normalizeSlug(rawSlug ?? name);
      if (normalizedSlug.length === 0) {
        throw new InvalidBackupPayloadException('Invalid tag slug in backup');
      }
      return { id, name, slug: normalizedSlug };
    });
  }

  private validateCharacters(
    rawValue: unknown,
  ): BackupImportBundle['characters'] {
    return this.readRawArray(rawValue, 'characters').map((entry) =>
      this.validateCharacterItem(entry),
    );
  }

  private validateCharacterItem(
    entry: unknown,
  ): BackupImportBundle['characters'][number] {
    const record = this.assertPlainObject(entry, 'character');
    const rawMeta = record.imageGenerationMeta;
    if (rawMeta !== undefined && rawMeta !== null && !this.isPlainObject(rawMeta)) {
      throw new InvalidBackupPayloadException(
        'Invalid character.imageGenerationMeta',
      );
    }

    return {
      id: this.readRequiredNonEmptyString(record, 'id', 'character'),
      name: this.readRequiredNonEmptyString(record, 'name', 'character'),
      introduction: this.readRequiredString(
        record,
        'introduction',
        'character',
      ),
      personality: this.readRequiredNonEmptyString(
        record,
        'personality',
        'character',
      ),
      welcomeMessage: this.readRequiredString(
        record,
        'welcomeMessage',
        'character',
      ),
      suggestedMode: this.readRequiredEnum(
        record,
        'suggestedMode',
        VALID_CHAT_MODES,
        'character',
      ),
      visibility: this.readRequiredEnum(
        record,
        'visibility',
        VALID_CHARACTER_VISIBILITIES,
        'character',
      ),
      allowDerivatives: this.readOptionalBoolean(
        record,
        'allowDerivatives',
        false,
        'character',
      ),
      status: this.readOptionalEnum(
        record,
        'status',
        VALID_CHARACTER_STATUSES,
        'active',
        'character',
      ),
      avatarSource: this.readRequiredEnum(
        record,
        'avatarSource',
        VALID_AVATAR_SOURCES,
        'character',
      ),
      avatarReference: this.readRequiredNonEmptyString(
        record,
        'avatarReference',
        'character',
      ),
      imageGenerationMeta: (rawMeta ?? null) as ImageGenerationMeta | null,
      tagIds: this.readOptionalStringArray(record, 'tagIds', 'character'),
    };
  }

  private validateLorebookEntries(
    rawValue: unknown,
  ): BackupImportBundle['lorebookEntries'] {
    return this.readRawArray(rawValue, 'lorebookEntries').map((entry) => {
      const record = this.assertPlainObject(entry, 'lorebookEntry');
      const priority = this.readOptionalInteger(
        record,
        'priority',
        10,
        'lorebookEntry',
      );
      return {
        id: this.readRequiredNonEmptyString(record, 'id', 'lorebookEntry'),
        characterId: this.readOptionalNullableString(
          record,
          'characterId',
          'lorebookEntry',
        ),
        title: this.readRequiredNonEmptyString(record, 'title', 'lorebookEntry'),
        content: this.readRequiredNonEmptyString(
          record,
          'content',
          'lorebookEntry',
        ),
        keywords: this.readOptionalStringArray(
          record,
          'keywords',
          'lorebookEntry',
        ),
        priority,
        isEnabled: this.readOptionalBoolean(
          record,
          'isEnabled',
          true,
          'lorebookEntry',
        ),
      };
    });
  }

  private validateChats(rawValue: unknown): BackupImportBundle['chats'] {
    return this.readRawArray(rawValue, 'chats').map((entry) =>
      this.validateChatItem(entry),
    );
  }

  private validateChatItem(
    entry: unknown,
  ): BackupImportBundle['chats'][number] {
    const record = this.assertPlainObject(entry, 'chat');
    const maxOutputTokens =
      record.maxOutputTokens === undefined
        ? 600
        : this.readRequiredPositiveInt(record, 'maxOutputTokens', 'chat');
    const lastActivityAt = this.readOptionalNullableString(
      record,
      'lastActivityAt',
      'chat',
    );
    if (lastActivityAt && Number.isNaN(Date.parse(lastActivityAt))) {
      throw new InvalidBackupPayloadException('Invalid chat.lastActivityAt date');
    }

    return {
      id: this.readRequiredNonEmptyString(record, 'id', 'chat'),
      personaId: this.readOptionalNullableString(record, 'personaId', 'chat'),
      personaSnapshot: this.readOptionalNullableString(
        record,
        'personaSnapshot',
        'chat',
      ),
      title: this.readOptionalNullableString(record, 'title', 'chat'),
      mode: this.readRequiredEnum(record, 'mode', VALID_CHAT_MODES, 'chat'),
      activeProvider: this.readRequiredEnum(
        record,
        'activeProvider',
        this.aiService.getSupportedProviders(),
        'chat',
      ),
      activeModelKey: this.readRequiredNonEmptyString(
        record,
        'activeModelKey',
        'chat',
      ),
      maxOutputTokens,
      diceBiasMode: this.readOptionalEnum(
        record,
        'diceBiasMode',
        VALID_DICE_BIAS_MODES,
        'fair',
        'chat',
      ),
      ...(lastActivityAt ? { lastActivityAt } : {}),
    };
  }

  private validateChatCharacters(
    rawValue: unknown,
  ): BackupImportBundle['chatCharacters'] {
    return this.readRawArray(rawValue, 'chatCharacters').map((entry) => {
      const record = this.assertPlainObject(entry, 'chatCharacter');
      return {
        id: this.readRequiredNonEmptyString(record, 'id', 'chatCharacter'),
        chatId: this.readRequiredNonEmptyString(
          record,
          'chatId',
          'chatCharacter',
        ),
        characterId: this.readRequiredNonEmptyString(
          record,
          'characterId',
          'chatCharacter',
        ),
        roleInChat: this.readOptionalEnum(
          record,
          'roleInChat',
          VALID_CHAT_CHARACTER_ROLES,
          'primary',
          'chatCharacter',
        ),
        isActiveInScene: this.readOptionalBoolean(
          record,
          'isActiveInScene',
          true,
          'chatCharacter',
        ),
        localNotes: this.readOptionalNullableString(
          record,
          'localNotes',
          'chatCharacter',
        ),
      };
    });
  }

  private validateGameStates(
    rawValue: unknown,
  ): BackupImportBundle['gameStates'] {
    return this.readRawArray(rawValue, 'gameStates').map((entry) => {
      const record = this.assertPlainObject(entry, 'gameState');
      const location = this.readOptionalNullableString(
        record,
        'location',
        'gameState',
      );
      if (location && location.length > 160) {
        throw new InvalidBackupPayloadException(
          'gameState.location exceeds 160 characters',
        );
      }

      return {
        chatId: this.readRequiredNonEmptyString(record, 'chatId', 'gameState'),
        location,
        currentObjective: this.readOptionalNullableString(
          record,
          'currentObjective',
          'gameState',
        ),
        attributes: this.readRawArray(record.attributes, 'gameState.attributes'),
        inventory: this.readRawArray(record.inventory, 'gameState.inventory'),
        npcNotes: this.readRawArray(record.npcNotes, 'gameState.npcNotes'),
        activeStatuses: this.readOptionalStringArray(
          record,
          'activeStatuses',
          'gameState',
        ),
      };
    });
  }

  private validateMemorySummaries(
    rawValue: unknown,
  ): BackupImportBundle['memorySummaries'] {
    return this.readRawArray(rawValue, 'memorySummaries').map((entry) => {
      const record = this.assertPlainObject(entry, 'memorySummary');
      const startSequence = this.readRequiredPositiveInt(
        record,
        'startSequence',
        'memorySummary',
      );
      const endSequence = this.readRequiredPositiveInt(
        record,
        'endSequence',
        'memorySummary',
      );
      if (endSequence < startSequence) {
        throw new InvalidBackupPayloadException(
          'memorySummary.endSequence must be >= startSequence',
        );
      }
      const tokenCount =
        this.readOptionalNonNegativeInt(record, 'tokenCount', 'memorySummary') ??
        0;

      return {
        id: this.readRequiredNonEmptyString(record, 'id', 'memorySummary'),
        chatId: this.readRequiredNonEmptyString(
          record,
          'chatId',
          'memorySummary',
        ),
        summaryText: this.readRequiredNonEmptyString(
          record,
          'summaryText',
          'memorySummary',
        ),
        startSequence,
        endSequence,
        tokenCount,
      };
    });
  }

  private validateMessages(rawValue: unknown): BackupImportBundle['messages'] {
    return this.readRawArray(rawValue, 'messages').map((entry) => {
      const record = this.assertPlainObject(entry, 'message');
      const rawRpgEvent = record.rpgEvent;
      if (
        rawRpgEvent !== undefined &&
        rawRpgEvent !== null &&
        !this.isPlainObject(rawRpgEvent)
      ) {
        throw new InvalidBackupPayloadException('Invalid message.rpgEvent');
      }

      return {
        id: this.readRequiredNonEmptyString(record, 'id', 'message'),
        chatId: this.readRequiredNonEmptyString(record, 'chatId', 'message'),
        chatCharacterId: this.readOptionalNullableString(
          record,
          'chatCharacterId',
          'message',
        ),
        sequence: this.readRequiredPositiveInt(record, 'sequence', 'message'),
        senderRole: this.readRequiredEnum(
          record,
          'senderRole',
          VALID_MESSAGE_SENDER_ROLES,
          'message',
        ),
        content: this.readRequiredString(record, 'content', 'message'),
        status: this.readOptionalEnum(
          record,
          'status',
          VALID_MESSAGE_STATUSES,
          'valid',
          'message',
        ),
        providerModelId: this.readOptionalNullableString(
          record,
          'providerModelId',
          'message',
        ),
        promptTokens: this.readOptionalNonNegativeInt(
          record,
          'promptTokens',
          'message',
        ),
        completionTokens: this.readOptionalNonNegativeInt(
          record,
          'completionTokens',
          'message',
        ),
        estimatedCostUsd: this.readOptionalNullableString(
          record,
          'estimatedCostUsd',
          'message',
        ),
        rpgEvent: (rawRpgEvent ?? null) as MessageRpgEvent | null,
        isSummarized: this.readOptionalBoolean(
          record,
          'isSummarized',
          false,
          'message',
        ),
      };
    });
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private assertPlainObject(
    value: unknown,
    sectionName: string,
  ): Record<string, unknown> {
    if (!this.isPlainObject(value)) {
      throw new InvalidBackupPayloadException(
        `Expected object entry in ${sectionName}`,
      );
    }
    return value;
  }

  private readRawArray(rawValue: unknown, sectionName: string): unknown[] {
    if (rawValue === undefined || rawValue === null) {
      return [];
    }
    if (!Array.isArray(rawValue)) {
      throw new InvalidBackupPayloadException(
        `Expected array in backup section ${sectionName}`,
      );
    }
    return rawValue;
  }

  private readRequiredNonEmptyString(
    record: Record<string, unknown>,
    fieldName: string,
    sectionName: string,
  ): string {
    const value = record[fieldName];
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new InvalidBackupPayloadException(
        `Missing or invalid ${sectionName}.${fieldName}`,
      );
    }
    return value.trim();
  }

  private readRequiredString(
    record: Record<string, unknown>,
    fieldName: string,
    sectionName: string,
  ): string {
    const value = record[fieldName];
    if (typeof value !== 'string') {
      throw new InvalidBackupPayloadException(
        `Missing or invalid ${sectionName}.${fieldName}`,
      );
    }
    return value;
  }

  private readOptionalNullableString(
    record: Record<string, unknown>,
    fieldName: string,
    sectionName: string,
  ): string | null {
    const value = record[fieldName];
    if (value === undefined || value === null) {
      return null;
    }
    if (typeof value !== 'string') {
      throw new InvalidBackupPayloadException(
        `Invalid ${sectionName}.${fieldName}`,
      );
    }
    return value;
  }

  private readRequiredEnum<T extends string>(
    record: Record<string, unknown>,
    fieldName: string,
    allowedValues: readonly T[],
    sectionName: string,
  ): T {
    const value = record[fieldName];
    if (typeof value !== 'string' || !allowedValues.includes(value as T)) {
      throw new InvalidBackupPayloadException(
        `Invalid enum value for ${sectionName}.${fieldName}`,
      );
    }
    return value as T;
  }

  private readOptionalEnum<T extends string>(
    record: Record<string, unknown>,
    fieldName: string,
    allowedValues: readonly T[],
    defaultValue: T,
    sectionName: string,
  ): T {
    const value = record[fieldName];
    if (value === undefined || value === null) {
      return defaultValue;
    }
    if (typeof value !== 'string' || !allowedValues.includes(value as T)) {
      throw new InvalidBackupPayloadException(
        `Invalid enum value for ${sectionName}.${fieldName}`,
      );
    }
    return value as T;
  }

  private readOptionalBoolean(
    record: Record<string, unknown>,
    fieldName: string,
    defaultValue: boolean,
    sectionName: string,
  ): boolean {
    const value = record[fieldName];
    if (value === undefined || value === null) {
      return defaultValue;
    }
    if (typeof value !== 'boolean') {
      throw new InvalidBackupPayloadException(
        `Expected boolean for ${sectionName}.${fieldName}`,
      );
    }
    return value;
  }

  private readRequiredPositiveInt(
    record: Record<string, unknown>,
    fieldName: string,
    sectionName: string,
  ): number {
    const value = record[fieldName];
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
      throw new InvalidBackupPayloadException(
        `Expected positive integer for ${sectionName}.${fieldName}`,
      );
    }
    return value;
  }

  private readOptionalNonNegativeInt(
    record: Record<string, unknown>,
    fieldName: string,
    sectionName: string,
  ): number | null {
    const value = record[fieldName];
    if (value === undefined || value === null) {
      return null;
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new InvalidBackupPayloadException(
        `Expected non-negative integer for ${sectionName}.${fieldName}`,
      );
    }
    return value;
  }

  private readOptionalInteger(
    record: Record<string, unknown>,
    fieldName: string,
    defaultValue: number,
    sectionName: string,
  ): number {
    const value = record[fieldName];
    if (value === undefined || value === null) {
      return defaultValue;
    }
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new InvalidBackupPayloadException(
        `Expected integer for ${sectionName}.${fieldName}`,
      );
    }
    return value;
  }

  private readOptionalStringArray(
    record: Record<string, unknown>,
    fieldName: string,
    sectionName: string,
  ): string[] {
    const value = record[fieldName];
    if (value === undefined || value === null) {
      return [];
    }
    if (
      !Array.isArray(value) ||
      !value.every((entry) => typeof entry === 'string')
    ) {
      throw new InvalidBackupPayloadException(
        `Expected string array for ${sectionName}.${fieldName}`,
      );
    }
    return value;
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
