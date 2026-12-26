import request from 'supertest';
import { MessageRepository } from '../../src/shared/repositories/message.repository';
import { buildFullBackupEnvelope } from '../fixtures/backups.fixture';
import { buildCreateCharacterPayload } from '../fixtures/characters.fixture';
import {
  configureOpenRouterKey,
  registerTestUser,
} from '../helpers/auth-session.helper';
import { assertNoSensitiveFields } from '../helpers/sensitive-fields.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

describe('Backup Export and Import endpoints (integration)', () => {
  let context: TestAppContext;

  beforeAll(async () => {
    context = await createIntegrationTestApp();
  });

  beforeEach(async () => {
    await context.resetDatabase();
  });

  afterAll(async () => {
    await context.close();
  });

  async function seedRichUserData(accessToken: string) {
    const server = context.app.getHttpServer();
    await configureOpenRouterKey(
      context.app,
      accessToken,
      'sk-or-v1-never-exported-secret-9999',
    );

    const tag = await request(server)
      .post('/api/tags')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name: 'Fantasía', slug: 'fantasia' })
      .expect(201);

    const persona = await request(server)
      .post('/api/personas')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Kael',
        pronouns: 'él',
        description: 'Explorador.',
      })
      .expect(201);

    const character = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Lyra Privada',
          visibility: 'private',
          suggestedMode: 'roleplay_game',
          tagIds: [tag.body.id],
        }),
      )
      .expect(201);

    await request(server)
      .post(`/api/characters/${character.body.id as string}/lorebook`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Regla del Sello',
        content: 'Solo abre con juramento.',
        keywords: ['sello'],
      })
      .expect(201);

    const chat = await request(server)
      .post('/api/roleplay/chats')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Campaña Completa',
        personaId: persona.body.id,
        participants: [
          { characterId: character.body.id, roleInChat: 'game_master' },
        ],
        activeProvider: 'openrouter',
        activeModelKey: 'mimo-v2-6-flash',
        includeWelcomeMessage: true,
        initialGameState: {
          location: 'Bosque de Ceniza',
          currentObjective: 'Llegar al santuario',
          attributes: [
            { key: 'health', name: 'Vida', currentValue: 18, maxValue: 20 },
          ],
          inventory: [{ name: 'Antorcha', quantity: 2 }],
          npcNotes: [{ name: 'Borm', note: 'Aliado' }],
          activeStatuses: ['Alerta'],
        },
      })
      .expect(201);

    const chatId = chat.body.id as string;
    const messageRepository = context.app.get(MessageRepository);
    await messageRepository.insertNextMessage({
      chatId,
      senderRole: 'user',
      content: 'Mensaje válido',
      status: 'valid',
    });
    await messageRepository.insertNextMessage({
      chatId,
      senderRole: 'assistant',
      content: 'Mensaje invalidado histórico',
      status: 'invalidated',
    });

    return {
      tagId: tag.body.id as string,
      personaId: persona.body.id as string,
      characterId: character.body.id as string,
      chatId,
    };
  }

  it('I-BCK-01: exports character, chat (with/without invalidated), and full_backup with Content-Disposition and zero sensitive fields', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    const seeded = await seedRichUserData(user.accessToken);

    const charExport = await request(server)
      .get(`/api/backup/export/character/${seeded.characterId}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(charExport.headers['content-disposition']).toContain('attachment;');
    assertNoSensitiveFields(charExport.body, [
      'sk-or-v1-never-exported-secret-9999',
    ]);

    const chatNoInvalid = await request(server)
      .get(`/api/backup/export/chat/${seeded.chatId}?includeInvalidated=false`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(chatNoInvalid.body.data.messages).toHaveLength(2);

    const chatWithInvalid = await request(server)
      .get(`/api/backup/export/chat/${seeded.chatId}?includeInvalidated=true`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(chatWithInvalid.body.data.messages).toHaveLength(3);

    const fullExport = await request(server)
      .get('/api/backup/export/full?includeInvalidated=false')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(fullExport.headers['content-disposition']).toContain('attachment;');
    expect(fullExport.body.schemaVersion).toBe('1.0');
    expect(fullExport.body.exportType).toBe('full_backup');
    assertNoSensitiveFields(fullExport.body, [
      'sk-or-v1-never-exported-secret-9999',
    ]);
  });

  it('I-BCK-02: reimports full_backup twice into a clean account regenerating all UUIDs and reusing tags by slug', async () => {
    const server = context.app.getHttpServer();
    const sourceUser = await registerTestUser(context.app);
    const seeded = await seedRichUserData(sourceUser.accessToken);

    const fullExport = await request(server)
      .get('/api/backup/export/full')
      .set('Authorization', `Bearer ${sourceUser.accessToken}`)
      .expect(200);

    const targetUser = await registerTestUser(context.app);

    const firstImport = await request(server)
      .post('/api/backup/import')
      .set('Authorization', `Bearer ${targetUser.accessToken}`)
      .send(fullExport.body)
      .expect(201);
    expect(firstImport.body.importedCounts).toMatchObject({
      personas: 1,
      characters: 1,
      lorebookEntries: 1,
      chats: 1,
      gameStates: 1,
      messages: 2,
    });

    const secondImport = await request(server)
      .post('/api/backup/import')
      .set('Authorization', `Bearer ${targetUser.accessToken}`)
      .send(fullExport.body)
      .expect(201);
    expect(secondImport.body.importedCounts.chats).toBe(1);

    const targetChats = await request(server)
      .get('/api/chats')
      .set('Authorization', `Bearer ${targetUser.accessToken}`)
      .expect(200);
    expect(targetChats.body.items).toHaveLength(2);
    for (const chatItem of targetChats.body.items as Array<{ id: string }>) {
      expect(chatItem.id).not.toBe(seeded.chatId);
      const stateRes = await request(server)
        .get(`/api/roleplay/chats/${chatItem.id}/game-state`)
        .set('Authorization', `Bearer ${targetUser.accessToken}`)
        .expect(200);
      expect(stateRes.body.location).toBe('Bosque de Ceniza');
    }

    const tagsInDb = (await context.dataSource.query(
      `SELECT slug FROM tags WHERE slug = 'fantasia'`,
    )) as Array<{ slug: string }>;
    expect(tagsInDb).toHaveLength(1);
  });

  it('I-BCK-03: blocks IDOR when User B tries to export User A private character or chat', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);
    const seeded = await seedRichUserData(userA.accessToken);

    const charForbidden = await request(server)
      .get(`/api/backup/export/character/${seeded.characterId}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(403);
    expect(charForbidden.body.error.code).toBe('character_private');

    const chatNotFound = await request(server)
      .get(`/api/backup/export/chat/${seeded.chatId}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(404);
    expect(chatNotFound.body.error.code).toBe('chat_not_found');
  });

  it('I-BCK-04: rolls back entire import transaction atomically when message insertion hits duplicate sequence', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const badDuplicateSeqBackup = buildFullBackupEnvelope();
    const dataSection = badDuplicateSeqBackup.data as {
      messages: Array<Record<string, unknown>>;
    };
    dataSection.messages.push({
      id: 'old-msg-dup',
      chatId: 'old-chat-1',
      chatCharacterId: 'old-cc-1',
      sequence: 1, // Duplicate sequence in same chat -> DB unique constraint error
      senderRole: 'user',
      content: 'Colisión de secuencia',
      status: 'valid',
    });

    await request(server)
      .post('/api/backup/import')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(badDuplicateSeqBackup)
      .expect(500);

    const personasAfter = await request(server)
      .get('/api/personas')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const chatsAfter = await request(server)
      .get('/api/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const charsAfter = await request(server)
      .get('/api/characters?scope=mine')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);

    expect(personasAfter.body.items).toHaveLength(0);
    expect(chatsAfter.body.items).toHaveLength(0);
    expect(charsAfter.body.items).toHaveLength(0);
  });

  it('I-BCK-05 [REG-LOG-06]: rejects schemaVersion 2.0, orphan lorebook characterId, and gameState attached to standard_chat with 400', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const badVersion = await request(server)
      .post('/api/backup/import')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(buildFullBackupEnvelope({ schemaVersion: '2.0' }))
      .expect(400);
    expect(badVersion.body.error.code).toBe('unsupported_schema_version');

    const orphanLore = await request(server)
      .post('/api/backup/import')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        schemaVersion: '1.0',
        exportType: 'full_backup',
        data: {
          lorebookEntries: [
            {
              id: 'l-1',
              characterId: 'non-existent-char',
              title: 'Huérfana',
              content: 'No debe ser global',
            },
          ],
        },
      })
      .expect(400);
    expect(orphanLore.body.error.code).toBe('invalid_backup_payload');

    const invalidGameState = await request(server)
      .post('/api/backup/import')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        schemaVersion: '1.0',
        exportType: 'full_backup',
        data: {
          chats: [
            {
              id: 'std-1',
              mode: 'standard_chat',
              activeProvider: 'ollama',
              activeModelKey: 'qwen-9b-local',
            },
          ],
          gameStates: [{ chatId: 'std-1', location: 'Inválido' }],
        },
      })
      .expect(400);
    expect(invalidGameState.body.error.code).toBe('invalid_backup_payload');
  });
});
