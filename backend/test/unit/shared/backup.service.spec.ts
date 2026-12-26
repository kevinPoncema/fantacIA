import type { DataSource, EntityManager } from 'typeorm';
import type { AiAdapterFactory } from '../../../src/ai/adapters/ai-adapter.factory';
import { AiService } from '../../../src/ai/services/ai.service';
import { Character } from '../../../src/shared/entities/character.entity';
import { ChatCharacter } from '../../../src/shared/entities/chat-character.entity';
import { Chat } from '../../../src/shared/entities/chat.entity';
import { LorebookEntry } from '../../../src/shared/entities/lorebook-entry.entity';
import { MemorySummary } from '../../../src/shared/entities/memory-summary.entity';
import { Message } from '../../../src/shared/entities/message.entity';
import { Persona } from '../../../src/shared/entities/persona.entity';
import { Tag } from '../../../src/shared/entities/tag.entity';
import {
  InvalidBackupPayloadException,
  UnsupportedSchemaVersionException,
} from '../../../src/shared/exceptions/backup.exceptions';
import {
  BackupRepository,
  type BackupImportBundle,
} from '../../../src/shared/repositories/backup.repository';
import { BackupService } from '../../../src/shared/services/backup.service';
import type { CharacterService } from '../../../src/shared/services/character.service';
import type { ChatBaseService } from '../../../src/shared/services/chat-base.service';
import {
  buildCharacterBackupEnvelope,
  buildFullBackupEnvelope,
} from '../../fixtures/backups.fixture';
import {
  buildCharacterEntity,
  buildLorebookEntryEntity,
  buildPersonaEntity,
  buildTagEntity,
  TEST_CHARACTER_ID,
  TEST_TAG_ID,
} from '../../fixtures/characters.fixture';
import {
  buildChatCharacterEntity,
  buildChatEntity,
  buildMemorySummaryEntity,
  buildMessageEntity,
  TEST_CHAT_ID,
} from '../../fixtures/chats.fixture';
import { TEST_USER_ID } from '../../fixtures/users.fixture';
import { assertNoSensitiveFields } from '../../helpers/sensitive-fields.helper';

describe('BackupService and BackupRepository', () => {
  const aiService = new AiService({} as AiAdapterFactory);

  function buildBackupService(repoOverrides?: Partial<BackupRepository>) {
    const backupRepository = {
      loadCharacterExportBundle: jest.fn().mockResolvedValue({
        character: buildCharacterEntity(),
        tags: [buildTagEntity()],
        lorebookEntries: [buildLorebookEntryEntity()],
      }),
      loadChatExportBundle: jest.fn().mockResolvedValue({
        chat: buildChatEntity(),
        tags: [buildTagEntity()],
        characters: [buildCharacterEntity()],
        characterTagMap: new Map([[TEST_CHARACTER_ID, [TEST_TAG_ID]]]),
        lorebookEntries: [buildLorebookEntryEntity()],
        chatCharacters: [buildChatCharacterEntity()],
        gameState: null,
        memorySummaries: [buildMemorySummaryEntity()],
        messages: [buildMessageEntity()],
      }),
      loadFullExportBundle: jest.fn().mockResolvedValue({
        personas: [buildPersonaEntity()],
        tags: [buildTagEntity()],
        characters: [buildCharacterEntity()],
        characterTagMap: new Map([[TEST_CHARACTER_ID, [TEST_TAG_ID]]]),
        lorebookEntries: [buildLorebookEntryEntity()],
        chats: [buildChatEntity()],
        chatCharacters: [buildChatCharacterEntity()],
        gameStates: [],
        memorySummaries: [buildMemorySummaryEntity()],
        messages: [buildMessageEntity()],
      }),
      importBundleTransactionally: jest.fn().mockResolvedValue({
        personas: 1,
        tags: 1,
        characters: 1,
        lorebookEntries: 1,
        chats: 1,
        gameStates: 1,
        memorySummaries: 1,
        messages: 1,
      }),
      ...repoOverrides,
    } as unknown as BackupRepository;

    const characterService = {
      getReadableCharacter: jest.fn().mockResolvedValue(buildCharacterEntity()),
    } as unknown as CharacterService;
    const chatBaseService = {
      getOwnedChat: jest.fn().mockResolvedValue(buildChatEntity()),
    } as unknown as ChatBaseService;

    return {
      service: new BackupService(
        backupRepository,
        characterService,
        chatBaseService,
        aiService,
      ),
      backupRepository,
    };
  }

  it('U-BCK-01: exports character, chat, and full_backup with schemaVersion 1.0, normalized filenames, and zero secrets', async () => {
    const { service } = buildBackupService();

    const charExport = await service.exportCharacter(
      TEST_USER_ID,
      TEST_CHARACTER_ID,
    );
    expect(charExport.filename).toBe('character-lyra-de-ceniza.json');
    expect(charExport.payload.schemaVersion).toBe('1.0');
    expect(charExport.payload.exportType).toBe('character');
    assertNoSensitiveFields(charExport.payload);

    const chatExport = await service.exportChat(
      TEST_USER_ID,
      TEST_CHAT_ID,
      false,
    );
    expect(chatExport.filename).toMatch(/^chat-[0-9a-f]{8}\.json$/);
    expect(chatExport.payload.exportType).toBe('chat');
    assertNoSensitiveFields(chatExport.payload);

    const fullExport = await service.exportFullBackup(TEST_USER_ID, false);
    expect(fullExport.filename).toMatch(/^backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(fullExport.payload.exportType).toBe('full_backup');
    assertNoSensitiveFields(fullExport.payload);
  });

  it('U-BCK-02: imports valid character, chat, and full_backup envelopes and returns importedCounts', async () => {
    const { service, backupRepository } = buildBackupService();

    const charResult = await service.importBackup(
      TEST_USER_ID,
      buildCharacterBackupEnvelope(),
    );
    expect(charResult.exportType).toBe('character');
    expect(charResult.schemaVersion).toBe('1.0');

    const fullResult = await service.importBackup(
      TEST_USER_ID,
      undefined,
      Buffer.from(JSON.stringify(buildFullBackupEnvelope()), 'utf8'),
    );
    expect(fullResult.exportType).toBe('full_backup');
    expect(backupRepository.importBundleTransactionally).toHaveBeenCalledTimes(
      2,
    );
  });

  it('U-BCK-03: rejects non-object root, unsupported schemaVersion, invalid exportType, and missing data', async () => {
    const { service } = buildBackupService();

    await expect(service.importBackup(TEST_USER_ID, 'not-an-object')).rejects.toThrow(
      InvalidBackupPayloadException,
    );
    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '2.0',
        exportType: 'full_backup',
        data: {},
      }),
    ).rejects.toThrow(UnsupportedSchemaVersionException);
    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '1.0',
        exportType: 'unknown_type',
        data: {},
      }),
    ).rejects.toThrow(InvalidBackupPayloadException);
    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '1.0',
        exportType: 'full_backup',
      }),
    ).rejects.toThrow(InvalidBackupPayloadException);
  });

  it('U-BCK-04: rejects character export without character, chat export without chat, and non-array sections', async () => {
    const { service } = buildBackupService();

    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '1.0',
        exportType: 'character',
        data: { tags: [] },
      }),
    ).rejects.toThrow(InvalidBackupPayloadException);

    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '1.0',
        exportType: 'chat',
        data: { messages: [] },
      }),
    ).rejects.toThrow(InvalidBackupPayloadException);

    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '1.0',
        exportType: 'full_backup',
        data: { tags: 'bad-not-array' },
      }),
    ).rejects.toThrow(InvalidBackupPayloadException);
  });

  it('U-BCK-05 [REG-LOG-06]: rejects invalid internal item enums, negative sequences, and invalid summary ranges before touching DB', async () => {
    const { service, backupRepository } = buildBackupService();

    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '1.0',
        exportType: 'full_backup',
        data: {
          messages: [
            {
              id: 'm-1',
              chatId: 'c-1',
              sequence: -1,
              senderRole: 'user',
              content: 'Hola',
            },
          ],
        },
      }),
    ).rejects.toThrow(InvalidBackupPayloadException);

    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '1.0',
        exportType: 'full_backup',
        data: {
          chats: [
            {
              id: 'c-1',
              mode: 'hack',
              activeProvider: 'openrouter',
              activeModelKey: 'mimo-v2-6-flash',
            },
          ],
        },
      }),
    ).rejects.toThrow(InvalidBackupPayloadException);

    await expect(
      service.importBackup(TEST_USER_ID, {
        schemaVersion: '1.0',
        exportType: 'full_backup',
        data: {
          memorySummaries: [
            {
              id: 's-1',
              chatId: 'c-1',
              summaryText: 'Resumen',
              startSequence: 10,
              endSequence: 4,
            },
          ],
        },
      }),
    ).rejects.toThrow(InvalidBackupPayloadException);

    expect(backupRepository.importBundleTransactionally).not.toHaveBeenCalled();
  });

  describe('BackupRepository UUID remapping and referential checks', () => {
    function createTransactionalDataSource(
      existingTagsBySlug: Record<string, Tag> = {},
    ) {
      let idCounter = 1;
      const savedRecords: Array<{ entity: unknown; record: Record<string, unknown> }> =
        [];
      const rawQueries: Array<{ sql: string; params: unknown[] }> = [];

      const entityManager = {
        create: jest.fn((_entity: unknown, payload: Record<string, unknown>) => ({
          ...payload,
        })),
        findOne: jest.fn(
          async (entity: unknown, options: { where?: { slug?: string } }) => {
            if (entity === Tag && options.where?.slug) {
              return existingTagsBySlug[options.where.slug] ?? null;
            }
            return null;
          },
        ),
        save: jest.fn(async (entity: unknown, record: Record<string, unknown>) => {
          const persisted = { id: `new-uuid-${idCounter++}`, ...record };
          savedRecords.push({ entity, record: persisted });
          return persisted;
        }),
        query: jest.fn(async (sql: string, params: unknown[]) => {
          rawQueries.push({ sql, params });
          return [];
        }),
      } as unknown as EntityManager;

      const dataSource = {
        transaction: jest.fn(
          async (callback: (em: EntityManager) => Promise<unknown>) =>
            callback(entityManager),
        ),
      } as unknown as DataSource;

      return { dataSource, savedRecords, rawQueries };
    }

    it('remaps all UUIDs preserving relationships and rejects orphan lorebooks or standard_chat gameStates', async () => {
      const existingTag = buildTagEntity({ id: 'existing-tag', slug: 'fantasia' });
      const { dataSource, savedRecords, rawQueries } =
        createTransactionalDataSource({ fantasia: existingTag });
      const repository = new BackupRepository(dataSource);

      const bundle: BackupImportBundle = {
        userId: TEST_USER_ID,
        personas: [{ id: 'old-p', name: 'Kael' }],
        tags: [
          { id: 'old-t1', name: 'Fantasía', slug: 'fantasia' },
          { id: 'old-t2', name: 'Oscura', slug: 'oscura' },
        ],
        characters: [
          {
            id: 'old-c',
            name: 'Lyra',
            introduction: 'Intro',
            personality: 'Pers',
            welcomeMessage: 'Hola',
            suggestedMode: 'roleplay_game',
            visibility: 'private',
            avatarSource: 'external_url',
            avatarReference: 'https://cdn.ejemplo.com/lyra.png',
            tagIds: ['old-t1', 'old-t2'],
          },
        ],
        lorebookEntries: [
          { id: 'old-l', characterId: 'old-c', title: 'R', content: 'C' },
        ],
        chats: [
          {
            id: 'old-chat',
            personaId: 'old-p',
            mode: 'roleplay_game',
            activeProvider: 'openrouter',
            activeModelKey: 'mimo-v2-6-flash',
          },
        ],
        chatCharacters: [
          {
            id: 'old-cc',
            chatId: 'old-chat',
            characterId: 'old-c',
            roleInChat: 'game_master',
          },
        ],
        gameStates: [{ chatId: 'old-chat', location: 'Bosque' }],
        memorySummaries: [
          {
            id: 'old-sum',
            chatId: 'old-chat',
            summaryText: 'Res',
            startSequence: 1,
            endSequence: 2,
          },
        ],
        messages: [
          {
            id: 'old-msg',
            chatId: 'old-chat',
            chatCharacterId: 'old-cc',
            sequence: 1,
            senderRole: 'assistant',
            content: 'Hola',
          },
        ],
      };

      const counts = await repository.importBundleTransactionally(bundle);
      expect(counts.messages).toBe(1);
      const savedChat = savedRecords.find((r) => r.entity === Chat);
      const savedPersona = savedRecords.find((r) => r.entity === Persona);
      const savedChar = savedRecords.find((r) => r.entity === Character);
      const savedLore = savedRecords.find((r) => r.entity === LorebookEntry);
      const savedCc = savedRecords.find((r) => r.entity === ChatCharacter);
      const savedSummary = savedRecords.find((r) => r.entity === MemorySummary);
      const savedMessage = savedRecords.find((r) => r.entity === Message);

      expect(savedChat?.record.id).not.toBe('old-chat');
      expect(savedChat?.record.personaId).toBe(savedPersona?.record.id);
      expect(savedLore?.record.characterId).toBe(savedChar?.record.id);
      expect(savedSummary?.record.chatId).toBe(savedChat?.record.id);
      expect(savedMessage?.record.chatCharacterId).toBe(savedCc?.record.id);
      expect(rawQueries[0].params[0]).toBe(savedChat?.record.id);

      await expect(
        repository.importBundleTransactionally({
          ...bundle,
          characters: [],
          chatCharacters: [],
          chats: [],
          gameStates: [],
          memorySummaries: [],
          messages: [],
        }),
      ).rejects.toThrow(InvalidBackupPayloadException);

      await expect(
        repository.importBundleTransactionally({
          userId: TEST_USER_ID,
          personas: [],
          tags: [],
          characters: [],
          lorebookEntries: [],
          chats: [
            {
              id: 'std-1',
              mode: 'standard_chat',
              activeProvider: 'ollama',
              activeModelKey: 'qwen-9b-local',
            },
          ],
          chatCharacters: [],
          gameStates: [{ chatId: 'std-1', location: 'Inválido' }],
          memorySummaries: [],
          messages: [],
        }),
      ).rejects.toThrow(InvalidBackupPayloadException);
    });
  });
});
