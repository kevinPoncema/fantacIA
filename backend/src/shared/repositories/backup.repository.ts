import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { CharacterTag } from '../entities/character-tag.entity';
import { Character } from '../entities/character.entity';
import { ChatCharacter } from '../entities/chat-character.entity';
import { Chat } from '../entities/chat.entity';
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
import { LorebookEntry } from '../entities/lorebook-entry.entity';
import { MemorySummary } from '../entities/memory-summary.entity';
import { Message } from '../entities/message.entity';
import { Persona } from '../entities/persona.entity';
import { Tag } from '../entities/tag.entity';
import { InvalidBackupPayloadException } from '../exceptions/backup.exceptions';
import { normalizeSlug } from '../services/slug.helper';

export interface ExportedGameStateRow {
  chatId: string;
  location: string | null;
  currentObjective: string | null;
  attributes: unknown[];
  inventory: unknown[];
  npcNotes: unknown[];
  activeStatuses: string[];
  updatedAt: Date;
}

export interface BackupImportBundle {
  userId: string;
  personas: Array<{
    id: string;
    name: string;
    pronouns?: string | null;
    description?: string | null;
  }>;
  tags: Array<{
    id: string;
    name: string;
    slug: string;
  }>;
  characters: Array<{
    id: string;
    name: string;
    introduction: string;
    personality: string;
    welcomeMessage: string;
    suggestedMode: ChatMode;
    visibility: CharacterVisibility;
    allowDerivatives?: boolean;
    status?: CharacterStatus;
    avatarSource: AvatarSource;
    avatarReference: string;
    imageGenerationMeta?: ImageGenerationMeta | null;
    tagIds?: string[];
  }>;
  lorebookEntries: Array<{
    id: string;
    characterId?: string | null;
    title: string;
    content: string;
    keywords?: string[];
    priority?: number;
    isEnabled?: boolean;
  }>;
  chats: Array<{
    id: string;
    personaId?: string | null;
    personaSnapshot?: string | null;
    title?: string | null;
    mode: ChatMode;
    activeProvider: AiProvider;
    activeModelKey: string;
    maxOutputTokens?: number;
    diceBiasMode?: DiceBiasMode;
    lastActivityAt?: string;
  }>;
  chatCharacters: Array<{
    id: string;
    chatId: string;
    characterId: string;
    roleInChat?: ChatCharacterRole;
    isActiveInScene?: boolean;
    localNotes?: string | null;
  }>;
  gameStates: Array<{
    chatId: string;
    location?: string | null;
    currentObjective?: string | null;
    attributes?: unknown[];
    inventory?: unknown[];
    npcNotes?: unknown[];
    activeStatuses?: string[];
  }>;
  memorySummaries: Array<{
    id: string;
    chatId: string;
    summaryText: string;
    startSequence: number;
    endSequence: number;
    tokenCount?: number;
  }>;
  messages: Array<{
    id: string;
    chatId: string;
    chatCharacterId?: string | null;
    sequence: number;
    senderRole: MessageSenderRole;
    content: string;
    status?: MessageStatus;
    providerModelId?: string | null;
    promptTokens?: number | null;
    completionTokens?: number | null;
    estimatedCostUsd?: string | null;
    rpgEvent?: MessageRpgEvent | null;
    isSummarized?: boolean;
  }>;
}

export interface ImportedCounts {
  personas: number;
  tags: number;
  characters: number;
  lorebookEntries: number;
  chats: number;
  gameStates: number;
  memorySummaries: number;
  messages: number;
}

interface RawGameStateDbRow {
  chat_id: string;
  location: string | null;
  current_objective: string | null;
  attributes: unknown[];
  inventory: unknown[];
  npc_notes: unknown[];
  active_statuses: string[];
  updated_at: Date;
}

@Injectable()
export class BackupRepository {
  constructor(private readonly dataSource: DataSource) {}

  async loadCharacterExportBundle(characterId: string): Promise<{
    character: Character | null;
    tags: Tag[];
    lorebookEntries: LorebookEntry[];
  }> {
    const character = await this.dataSource.manager.findOne(Character, {
      where: { id: characterId },
    });
    if (!character) {
      return { character: null, tags: [], lorebookEntries: [] };
    }

    const [links, lorebookEntries] = await Promise.all([
      this.dataSource.manager.find(CharacterTag, {
        where: { characterId },
        relations: { tag: true },
      }),
      this.dataSource.manager.find(LorebookEntry, {
        where: { characterId },
        order: { priority: 'DESC', createdAt: 'ASC' },
      }),
    ]);

    return {
      character,
      tags: links.map((link) => link.tag),
      lorebookEntries,
    };
  }

  async loadChatExportBundle(
    chatId: string,
    includeInvalidated: boolean,
  ): Promise<{
    chat: Chat | null;
    chatCharacters: ChatCharacter[];
    characters: Character[];
    tags: Tag[];
    characterTagMap: Map<string, string[]>;
    lorebookEntries: LorebookEntry[];
    gameState: ExportedGameStateRow | null;
    memorySummaries: MemorySummary[];
    messages: Message[];
  }> {
    const chat = await this.dataSource.manager.findOne(Chat, {
      where: { id: chatId },
    });
    if (!chat) {
      return {
        chat: null,
        chatCharacters: [],
        characters: [],
        tags: [],
        characterTagMap: new Map(),
        lorebookEntries: [],
        gameState: null,
        memorySummaries: [],
        messages: [],
      };
    }

    const [chatCharacters, gameStates, memorySummaries, messages] =
      await Promise.all([
        this.dataSource.manager.find(ChatCharacter, { where: { chatId } }),
        this.loadGameStatesByChatIds([chatId]),
        this.dataSource.manager.find(MemorySummary, {
          where: { chatId },
          order: { endSequence: 'ASC' },
        }),
        this.loadMessagesByChatIds([chatId], includeInvalidated),
      ]);

    const characterIds = [
      ...new Set(chatCharacters.map((link) => link.characterId)),
    ];
    const { characters, tags, characterTagMap, lorebookEntries } =
      await this.loadCharactersWithRelations(characterIds);

    return {
      chat,
      chatCharacters,
      characters,
      tags,
      characterTagMap,
      lorebookEntries,
      gameState: gameStates[0] ?? null,
      memorySummaries,
      messages,
    };
  }

  async loadFullExportBundle(
    userId: string,
    includeInvalidated: boolean,
  ): Promise<{
    personas: Persona[];
    tags: Tag[];
    characters: Character[];
    characterTagMap: Map<string, string[]>;
    lorebookEntries: LorebookEntry[];
    chats: Chat[];
    chatCharacters: ChatCharacter[];
    gameStates: ExportedGameStateRow[];
    memorySummaries: MemorySummary[];
    messages: Message[];
  }> {
    const [personas, ownedCharacters, chats] = await Promise.all([
      this.dataSource.manager.find(Persona, { where: { userId } }),
      this.dataSource.manager.find(Character, { where: { creatorId: userId } }),
      this.dataSource.manager.find(Chat, {
        where: { userId },
        order: { lastActivityAt: 'DESC' },
      }),
    ]);

    const chatIds = chats.map((chat) => chat.id);
    const [chatCharacters, gameStates, memorySummaries, messages] =
      await Promise.all([
        chatIds.length > 0
          ? this.dataSource.manager.find(ChatCharacter, {
              where: { chatId: In(chatIds) },
            })
          : Promise.resolve([]),
        this.loadGameStatesByChatIds(chatIds),
        chatIds.length > 0
          ? this.dataSource.manager.find(MemorySummary, {
              where: { chatId: In(chatIds) },
              order: { endSequence: 'ASC' },
            })
          : Promise.resolve([]),
        this.loadMessagesByChatIds(chatIds, includeInvalidated),
      ]);

    const characterIds = [
      ...new Set([
        ...ownedCharacters.map((character) => character.id),
        ...chatCharacters.map((link) => link.characterId),
      ]),
    ];
    const { characters, tags, characterTagMap, lorebookEntries } =
      await this.loadCharactersWithRelations(characterIds);

    return {
      personas,
      tags,
      characters,
      characterTagMap,
      lorebookEntries,
      chats,
      chatCharacters,
      gameStates,
      memorySummaries,
      messages,
    };
  }

  async importBundleTransactionally(
    bundle: BackupImportBundle,
  ): Promise<ImportedCounts> {
    return this.dataSource.transaction(async (entityManager) => {
      const personaIdMap = await this.insertPersonas(entityManager, bundle);
      const tagIdMap = await this.upsertTags(entityManager, bundle);
      const characterIdMap = await this.insertCharactersAndTags(
        entityManager,
        bundle,
        tagIdMap,
      );
      const lorebookCount = await this.insertLorebookEntries(
        entityManager,
        bundle,
        characterIdMap,
      );
      const chatIdMap = await this.insertChats(
        entityManager,
        bundle,
        personaIdMap,
      );
      const chatCharacterIdMap = await this.insertChatCharacters(
        entityManager,
        bundle,
        chatIdMap,
        characterIdMap,
      );
      const gameStateCount = await this.insertGameStates(
        entityManager,
        bundle,
        chatIdMap,
      );
      const summaryCount = await this.insertMemorySummaries(
        entityManager,
        bundle,
        chatIdMap,
      );
      const messageCount = await this.insertMessages(
        entityManager,
        bundle,
        chatIdMap,
        chatCharacterIdMap,
      );

      return {
        personas: personaIdMap.size,
        tags: tagIdMap.size,
        characters: characterIdMap.size,
        lorebookEntries: lorebookCount,
        chats: chatIdMap.size,
        gameStates: gameStateCount,
        memorySummaries: summaryCount,
        messages: messageCount,
      };
    });
  }

  private async loadCharactersWithRelations(characterIds: string[]): Promise<{
    characters: Character[];
    tags: Tag[];
    characterTagMap: Map<string, string[]>;
    lorebookEntries: LorebookEntry[];
  }> {
    if (characterIds.length === 0) {
      return {
        characters: [],
        tags: [],
        characterTagMap: new Map(),
        lorebookEntries: [],
      };
    }

    const [characters, tagLinks, lorebookEntries] = await Promise.all([
      this.dataSource.manager.find(Character, {
        where: { id: In(characterIds) },
      }),
      this.dataSource.manager.find(CharacterTag, {
        where: { characterId: In(characterIds) },
        relations: { tag: true },
      }),
      this.dataSource.manager.find(LorebookEntry, {
        where: { characterId: In(characterIds) },
        order: { priority: 'DESC', createdAt: 'ASC' },
      }),
    ]);

    const tagsById = new Map<string, Tag>();
    const characterTagMap = new Map<string, string[]>();

    for (const link of tagLinks) {
      tagsById.set(link.tag.id, link.tag);
      const currentTagIds = characterTagMap.get(link.characterId) ?? [];
      currentTagIds.push(link.tagId);
      characterTagMap.set(link.characterId, currentTagIds);
    }

    return {
      characters,
      tags: [...tagsById.values()],
      characterTagMap,
      lorebookEntries,
    };
  }

  private loadMessagesByChatIds(
    chatIds: string[],
    includeInvalidated: boolean,
  ): Promise<Message[]> {
    if (chatIds.length === 0) {
      return Promise.resolve([]);
    }
    const allowedStatuses = includeInvalidated
      ? ['valid', 'incomplete', 'invalidated', 'failed']
      : ['valid', 'incomplete'];

    return this.dataSource.manager.find(Message, {
      where: {
        chatId: In(chatIds),
        status: In(allowedStatuses),
      },
      order: { sequence: 'ASC' },
    });
  }

  // Consulta SQL parametrizada para no acoplar SharedModule con RoleplayModule.
  private async loadGameStatesByChatIds(
    chatIds: string[],
  ): Promise<ExportedGameStateRow[]> {
    if (chatIds.length === 0) {
      return [];
    }

    const rawRows = (await this.dataSource.query(
      `SELECT chat_id, location, current_objective, attributes, inventory, npc_notes, active_statuses, updated_at
       FROM game_states
       WHERE chat_id = ANY($1::uuid[])`,
      [chatIds],
    )) as RawGameStateDbRow[];

    return rawRows.map((row) => ({
      chatId: row.chat_id,
      location: row.location,
      currentObjective: row.current_objective,
      attributes: row.attributes,
      inventory: row.inventory,
      npcNotes: row.npc_notes,
      activeStatuses: row.active_statuses,
      updatedAt: row.updated_at,
    }));
  }

  private async insertPersonas(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
  ): Promise<Map<string, string>> {
    const personaIdMap = new Map<string, string>();
    for (const rawPersona of bundle.personas) {
      const entity = entityManager.create(Persona, {
        userId: bundle.userId,
        name: rawPersona.name,
        pronouns: rawPersona.pronouns ?? null,
        description: rawPersona.description ?? null,
      });
      const savedPersona = await entityManager.save(Persona, entity);
      personaIdMap.set(rawPersona.id, savedPersona.id);
    }
    return personaIdMap;
  }

  private async upsertTags(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
  ): Promise<Map<string, string>> {
    const tagIdMap = new Map<string, string>();
    const tagIdBySlug = new Map<string, string>();

    for (const rawTag of bundle.tags) {
      const normalizedSlug = normalizeSlug(rawTag.slug);
      if (normalizedSlug.length === 0) {
        throw new InvalidBackupPayloadException('Invalid tag slug in backup');
      }

      const cachedTagId = tagIdBySlug.get(normalizedSlug);
      if (cachedTagId) {
        tagIdMap.set(rawTag.id, cachedTagId);
        continue;
      }

      const existingTag = await entityManager.findOne(Tag, {
        where: { slug: normalizedSlug },
      });
      if (existingTag) {
        tagIdBySlug.set(normalizedSlug, existingTag.id);
        tagIdMap.set(rawTag.id, existingTag.id);
        continue;
      }

      const createdTag = await entityManager.save(
        Tag,
        entityManager.create(Tag, {
          name: rawTag.name,
          slug: normalizedSlug,
        }),
      );
      tagIdBySlug.set(normalizedSlug, createdTag.id);
      tagIdMap.set(rawTag.id, createdTag.id);
    }

    return tagIdMap;
  }

  private async insertCharactersAndTags(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
    tagIdMap: Map<string, string>,
  ): Promise<Map<string, string>> {
    const characterIdMap = new Map<string, string>();

    for (const rawCharacter of bundle.characters) {
      const entity = entityManager.create(Character, {
        creatorId: bundle.userId,
        name: rawCharacter.name,
        introduction: rawCharacter.introduction,
        personality: rawCharacter.personality,
        welcomeMessage: rawCharacter.welcomeMessage,
        suggestedMode: rawCharacter.suggestedMode,
        visibility: rawCharacter.visibility,
        allowDerivatives: rawCharacter.allowDerivatives ?? false,
        status: rawCharacter.status ?? 'active',
        avatarSource: rawCharacter.avatarSource,
        avatarReference: rawCharacter.avatarReference,
        imageGenerationMeta: rawCharacter.imageGenerationMeta ?? null,
      });
      const savedCharacter = await entityManager.save(Character, entity);
      characterIdMap.set(rawCharacter.id, savedCharacter.id);

      const mappedTagIds = (rawCharacter.tagIds ?? [])
        .map((oldTagId) => tagIdMap.get(oldTagId))
        .filter((newTagId): newTagId is string => newTagId !== undefined);

      for (const newTagId of [...new Set(mappedTagIds)]) {
        await entityManager.save(
          CharacterTag,
          entityManager.create(CharacterTag, {
            characterId: savedCharacter.id,
            tagId: newTagId,
          }),
        );
      }
    }

    return characterIdMap;
  }

  private async insertLorebookEntries(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
    characterIdMap: Map<string, string>,
  ): Promise<number> {
    let insertedCount = 0;

    for (const rawEntry of bundle.lorebookEntries) {
      let mappedCharacterId: string | null = null;
      if (rawEntry.characterId !== undefined && rawEntry.characterId !== null) {
        const resolvedCharacterId = characterIdMap.get(rawEntry.characterId);
        if (!resolvedCharacterId) {
          throw new InvalidBackupPayloadException(
            'Lorebook entry references an unknown characterId in backup',
          );
        }
        mappedCharacterId = resolvedCharacterId;
      }

      await entityManager.save(
        LorebookEntry,
        entityManager.create(LorebookEntry, {
          characterId: mappedCharacterId,
          title: rawEntry.title,
          content: rawEntry.content,
          keywords: rawEntry.keywords ?? [],
          priority: rawEntry.priority ?? 10,
          isEnabled: rawEntry.isEnabled ?? true,
        }),
      );
      insertedCount++;
    }

    return insertedCount;
  }

  private async insertChats(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
    personaIdMap: Map<string, string>,
  ): Promise<Map<string, string>> {
    const chatIdMap = new Map<string, string>();

    for (const rawChat of bundle.chats) {
      const mappedPersonaId = rawChat.personaId
        ? (personaIdMap.get(rawChat.personaId) ?? null)
        : null;
      const savedChat = await entityManager.save(
        Chat,
        entityManager.create(Chat, {
          userId: bundle.userId,
          personaId: mappedPersonaId,
          personaSnapshot: rawChat.personaSnapshot ?? null,
          title: rawChat.title ?? null,
          mode: rawChat.mode,
          activeProvider: rawChat.activeProvider,
          activeModelKey: rawChat.activeModelKey,
          maxOutputTokens: rawChat.maxOutputTokens ?? 600,
          diceBiasMode: rawChat.diceBiasMode ?? 'fair',
          lastActivityAt: rawChat.lastActivityAt
            ? new Date(rawChat.lastActivityAt)
            : new Date(),
        }),
      );
      chatIdMap.set(rawChat.id, savedChat.id);
    }

    return chatIdMap;
  }

  private async insertChatCharacters(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
    chatIdMap: Map<string, string>,
    characterIdMap: Map<string, string>,
  ): Promise<Map<string, string>> {
    const chatCharacterIdMap = new Map<string, string>();

    for (const rawLink of bundle.chatCharacters) {
      const newChatId = chatIdMap.get(rawLink.chatId);
      const newCharacterId = characterIdMap.get(rawLink.characterId);
      if (!newChatId || !newCharacterId) {
        continue;
      }

      const savedLink = await entityManager.save(
        ChatCharacter,
        entityManager.create(ChatCharacter, {
          chatId: newChatId,
          characterId: newCharacterId,
          roleInChat: rawLink.roleInChat ?? 'primary',
          isActiveInScene: rawLink.isActiveInScene ?? true,
          localNotes: rawLink.localNotes ?? null,
        }),
      );
      chatCharacterIdMap.set(rawLink.id, savedLink.id);
    }

    return chatCharacterIdMap;
  }

  private async insertGameStates(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
    chatIdMap: Map<string, string>,
  ): Promise<number> {
    let insertedCount = 0;
    const chatModeByOldId = new Map(
      bundle.chats.map((rawChat) => [rawChat.id, rawChat.mode]),
    );

    for (const rawState of bundle.gameStates) {
      const newChatId = chatIdMap.get(rawState.chatId);
      const targetChatMode = chatModeByOldId.get(rawState.chatId);
      if (!newChatId || targetChatMode !== 'roleplay_game') {
        throw new InvalidBackupPayloadException(
          'GameState can only be attached to a roleplay_game chat in backup',
        );
      }

      await entityManager.query(
        `INSERT INTO game_states (chat_id, location, current_objective, attributes, inventory, npc_notes, active_statuses, previous_turn_snapshot)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, NULL)`,
        [
          newChatId,
          rawState.location ?? null,
          rawState.currentObjective ?? null,
          JSON.stringify(rawState.attributes ?? []),
          JSON.stringify(rawState.inventory ?? []),
          JSON.stringify(rawState.npcNotes ?? []),
          JSON.stringify(rawState.activeStatuses ?? []),
        ],
      );
      insertedCount++;
    }

    return insertedCount;
  }

  private async insertMemorySummaries(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
    chatIdMap: Map<string, string>,
  ): Promise<number> {
    let insertedCount = 0;

    for (const rawSummary of bundle.memorySummaries) {
      const newChatId = chatIdMap.get(rawSummary.chatId);
      if (!newChatId) {
        continue;
      }
      await entityManager.save(
        MemorySummary,
        entityManager.create(MemorySummary, {
          chatId: newChatId,
          summaryText: rawSummary.summaryText,
          startSequence: rawSummary.startSequence,
          endSequence: rawSummary.endSequence,
          tokenCount: rawSummary.tokenCount ?? 0,
        }),
      );
      insertedCount++;
    }

    return insertedCount;
  }

  private async insertMessages(
    entityManager: EntityManager,
    bundle: BackupImportBundle,
    chatIdMap: Map<string, string>,
    chatCharacterIdMap: Map<string, string>,
  ): Promise<number> {
    let insertedCount = 0;

    for (const rawMessage of bundle.messages) {
      const newChatId = chatIdMap.get(rawMessage.chatId);
      if (!newChatId) {
        continue;
      }
      const mappedChatCharacterId = rawMessage.chatCharacterId
        ? (chatCharacterIdMap.get(rawMessage.chatCharacterId) ?? null)
        : null;

      await entityManager.save(
        Message,
        entityManager.create(Message, {
          chatId: newChatId,
          chatCharacterId: mappedChatCharacterId,
          sequence: rawMessage.sequence,
          senderRole: rawMessage.senderRole,
          content: rawMessage.content,
          status: rawMessage.status ?? 'valid',
          providerModelId: rawMessage.providerModelId ?? null,
          promptTokens: rawMessage.promptTokens ?? null,
          completionTokens: rawMessage.completionTokens ?? null,
          estimatedCostUsd: rawMessage.estimatedCostUsd ?? null,
          rpgEvent: rawMessage.rpgEvent ?? null,
          isSummarized: rawMessage.isSummarized ?? false,
        }),
      );
      insertedCount++;
    }

    return insertedCount;
  }
}
