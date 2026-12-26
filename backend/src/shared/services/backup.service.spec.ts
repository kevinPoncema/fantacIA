import type { DataSource, EntityManager } from 'typeorm';
import { AiService } from '../../ai/services/ai.service';
import type { AiAdapterFactory } from '../../ai/adapters/ai-adapter.factory';
import { Character } from '../entities/character.entity';
import { ChatCharacter } from '../entities/chat-character.entity';
import { Chat } from '../entities/chat.entity';
import { LorebookEntry } from '../entities/lorebook-entry.entity';
import { MemorySummary } from '../entities/memory-summary.entity';
import { Message } from '../entities/message.entity';
import { Persona } from '../entities/persona.entity';
import { Tag } from '../entities/tag.entity';
import {
  InvalidBackupPayloadException,
  UnsupportedSchemaVersionException,
} from '../exceptions/backup.exceptions';
import {
  BackupRepository,
  type BackupImportBundle,
} from '../repositories/backup.repository';
import { BackupService } from './backup.service';
import type { CharacterService } from './character.service';
import type { ChatBaseService } from './chat-base.service';

describe('BackupService and BackupRepository', () => {
  const aiService = new AiService({} as AiAdapterFactory);

  describe('BackupService', () => {
    it('exports full backup excluding passwordHash, ai_credentials, and sessions', async () => {
      const backupRepository = {
        loadFullExportBundle: jest.fn().mockResolvedValue({
          personas: [
            {
              id: 'p-1',
              userId: 'u-1',
              name: 'Kael',
              pronouns: 'él',
              description: 'Explorador',
            },
          ],
          tags: [{ id: 't-1', name: 'Fantasía', slug: 'fantasia' }],
          characters: [
            {
              id: 'c-1',
              name: 'Lyra',
              introduction: 'Intro',
              personality: 'Pers',
              welcomeMessage: 'Hola',
              suggestedMode: 'standard_chat',
              visibility: 'private',
              allowDerivatives: false,
              status: 'active',
              avatarSource: 'external_url',
              avatarReference: 'https://example.com/lyra.png',
              imageGenerationMeta: null,
            },
          ],
          characterTagMap: new Map([['c-1', ['t-1']]]),
          lorebookEntries: [],
          chats: [],
          chatCharacters: [],
          gameStates: [],
          memorySummaries: [],
          messages: [],
        }),
      } as unknown as BackupRepository;

      const service = new BackupService(
        backupRepository,
        {} as CharacterService,
        {} as ChatBaseService,
        aiService,
      );

      const exported = await service.exportFullBackup('u-1', false);
      const serialized = JSON.stringify(exported.payload);

      expect(exported.payload.schemaVersion).toBe('1.0');
      expect(serialized).not.toContain('passwordHash');
      expect(serialized).not.toContain('encryptedApiKey');
      expect(serialized).not.toContain('tokenHash');
      expect(serialized).not.toContain('aiCredentials');
      expect(serialized).not.toContain('sessions');
    });

    it('rejects unsupported schemaVersion and malformed schemas with 400 domain exceptions', async () => {
      const service = new BackupService(
        {} as BackupRepository,
        {} as CharacterService,
        {} as ChatBaseService,
        aiService,
      );

      await expect(
        service.importBackup('u-1', {
          schemaVersion: '2.0',
          exportType: 'full_backup',
          data: {},
        }),
      ).rejects.toThrow(UnsupportedSchemaVersionException);

      // Invalid chat mode
      await expect(
        service.importBackup('u-1', {
          schemaVersion: '1.0',
          exportType: 'full_backup',
          data: {
            chats: [
              {
                id: 'chat-1',
                mode: 'hacked_mode',
                activeProvider: 'openrouter',
                activeModelKey: 'mimo-v2-6-flash',
              },
            ],
          },
        }),
      ).rejects.toThrow(InvalidBackupPayloadException);

      // Invalid message sequence <= 0
      await expect(
        service.importBackup('u-1', {
          schemaVersion: '1.0',
          exportType: 'full_backup',
          data: {
            messages: [
              {
                id: 'm-1',
                chatId: 'chat-1',
                sequence: 0,
                senderRole: 'user',
                content: 'Hola',
              },
            ],
          },
        }),
      ).rejects.toThrow(InvalidBackupPayloadException);

      // Invalid memory summary range (endSequence < startSequence)
      await expect(
        service.importBackup('u-1', {
          schemaVersion: '1.0',
          exportType: 'full_backup',
          data: {
            memorySummaries: [
              {
                id: 's-1',
                chatId: 'chat-1',
                summaryText: 'Resumen',
                startSequence: 10,
                endSequence: 5,
              },
            ],
          },
        }),
      ).rejects.toThrow(InvalidBackupPayloadException);

      // Corrupt uploaded JSON buffer
      await expect(
        service.importBackup('u-1', undefined, Buffer.from('{bad-json')),
      ).rejects.toThrow(InvalidBackupPayloadException);
    });
  });

  describe('BackupRepository', () => {
    function createTransactionalDataSource(existingTagsBySlug: Record<string, Tag> = {}) {
      let idCounter = 1;
      const savedRecords: Array<{ entity: unknown; record: Record<string, unknown> }> = [];
      const rawQueries: Array<{ sql: string; params: unknown[] }> = [];

      const entityManager = {
        create: jest.fn((_entity: unknown, payload: Record<string, unknown>) => ({
          ...payload,
        })),
        findOne: jest.fn(async (entity: unknown, options: { where?: { slug?: string } }) => {
          if (entity === Tag && options.where?.slug) {
            return existingTagsBySlug[options.where.slug] ?? null;
          }
          return null;
        }),
        save: jest.fn(async (entity: unknown, record: Record<string, unknown>) => {
          const persisted = {
            id: `new-uuid-${idCounter++}`,
            ...record,
          };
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

    it('remaps all oldIds to new UUIDs and reuses existing or duplicate tag slugs', async () => {
      const existingTag = {
        id: 'existing-fantasy-tag-id',
        name: 'Fantasía',
        slug: 'fantasia',
      } as Tag;
      const { dataSource, savedRecords, rawQueries } =
        createTransactionalDataSource({ fantasia: existingTag });

      const repository = new BackupRepository(dataSource);
      const bundle: BackupImportBundle = {
        userId: 'user-target',
        personas: [{ id: 'old-persona', name: 'Kael' }],
        tags: [
          { id: 'old-tag-1', name: 'Fantasía', slug: 'Fantasía' },
          { id: 'old-tag-2', name: 'Oscura', slug: 'oscura' },
          { id: 'old-tag-3', name: 'Oscura dup', slug: 'OSCURA' },
        ],
        characters: [
          {
            id: 'old-char',
            name: 'Lyra',
            introduction: 'Intro',
            personality: 'Pers',
            welcomeMessage: 'Bienvenida',
            suggestedMode: 'roleplay_game',
            visibility: 'private',
            avatarSource: 'external_url',
            avatarReference: 'https://example.com/a.png',
            tagIds: ['old-tag-1', 'old-tag-2', 'old-tag-3'],
          },
        ],
        lorebookEntries: [
          {
            id: 'old-lore',
            characterId: 'old-char',
            title: 'Regla',
            content: 'Contenido',
          },
        ],
        chats: [
          {
            id: 'old-chat',
            personaId: 'old-persona',
            mode: 'roleplay_game',
            activeProvider: 'openrouter',
            activeModelKey: 'mimo-v2-6-flash',
          },
        ],
        chatCharacters: [
          {
            id: 'old-cc',
            chatId: 'old-chat',
            characterId: 'old-char',
            roleInChat: 'game_master',
          },
        ],
        gameStates: [
          {
            chatId: 'old-chat',
            location: 'Bosque',
          },
        ],
        memorySummaries: [
          {
            id: 'old-sum',
            chatId: 'old-chat',
            summaryText: 'Resumen',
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
            content: 'Bienvenida',
          },
        ],
      };

      const counts = await repository.importBundleTransactionally(bundle);

      expect(counts).toEqual({
        personas: 1,
        tags: 3,
        characters: 1,
        lorebookEntries: 1,
        chats: 1,
        gameStates: 1,
        memorySummaries: 1,
        messages: 1,
      });

      const createdTags = savedRecords.filter((entry) => entry.entity === Tag);
      // Only 'oscura' was created once; 'fantasia' reused existingTag and duplicate 'OSCURA' reused 'oscura'
      expect(createdTags).toHaveLength(1);
      expect(createdTags[0].record.slug).toBe('oscura');

      const savedChat = savedRecords.find((entry) => entry.entity === Chat);
      const savedPersona = savedRecords.find((entry) => entry.entity === Persona);
      const savedCharacter = savedRecords.find(
        (entry) => entry.entity === Character,
      );
      const savedLore = savedRecords.find(
        (entry) => entry.entity === LorebookEntry,
      );
      const savedCc = savedRecords.find(
        (entry) => entry.entity === ChatCharacter,
      );
      const savedSummary = savedRecords.find(
        (entry) => entry.entity === MemorySummary,
      );
      const savedMessage = savedRecords.find((entry) => entry.entity === Message);

      expect(savedChat?.record.id).not.toBe('old-chat');
      expect(savedChat?.record.personaId).toBe(savedPersona?.record.id);
      expect(savedLore?.record.characterId).toBe(savedCharacter?.record.id);
      expect(savedSummary?.record.chatId).toBe(savedChat?.record.id);
      expect(savedMessage?.record.chatId).toBe(savedChat?.record.id);
      expect(savedMessage?.record.chatCharacterId).toBe(savedCc?.record.id);
      expect(rawQueries[0].params[0]).toBe(savedChat?.record.id);
    });

    it('rejects lorebook entries referencing unknown characterId instead of creating global entries', async () => {
      const { dataSource } = createTransactionalDataSource();
      const repository = new BackupRepository(dataSource);

      await expect(
        repository.importBundleTransactionally({
          userId: 'u-1',
          personas: [],
          tags: [],
          characters: [],
          lorebookEntries: [
            {
              id: 'lore-1',
              characterId: 'missing-char-id',
              title: 'Regla huérfana',
              content: 'No debe hacerse global',
            },
          ],
          chats: [],
          chatCharacters: [],
          gameStates: [],
          memorySummaries: [],
          messages: [],
        }),
      ).rejects.toThrow(InvalidBackupPayloadException);
    });

    it('rejects GameState attached to a standard_chat', async () => {
      const { dataSource } = createTransactionalDataSource();
      const repository = new BackupRepository(dataSource);

      await expect(
        repository.importBundleTransactionally({
          userId: 'u-1',
          personas: [],
          tags: [],
          characters: [],
          lorebookEntries: [],
          chats: [
            {
              id: 'std-chat-1',
              mode: 'standard_chat',
              activeProvider: 'ollama',
              activeModelKey: 'qwen-9b-local',
            },
          ],
          chatCharacters: [],
          gameStates: [{ chatId: 'std-chat-1', location: 'Inválido' }],
          memorySummaries: [],
          messages: [],
        }),
      ).rejects.toThrow(InvalidBackupPayloadException);
    });
  });
});
