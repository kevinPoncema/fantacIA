import request from 'supertest';
import { MessageRepository } from '../../src/shared/repositories/message.repository';
import { buildCreateCharacterPayload } from '../fixtures/characters.fixture';
import {
  configureOpenRouterKey,
  registerTestUser,
} from '../helpers/auth-session.helper';
import { consumeSsePostStream } from '../helpers/sse-client.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

describe('Chats, Messages, Concurrency, Usage & Memory Compaction (integration)', () => {
  let context: TestAppContext;

  beforeAll(async () => {
    context = await createIntegrationTestApp({ withMockAiServer: true });
  });

  beforeEach(async () => {
    await context.resetDatabase();
    context.mockAiServer?.reset();
  });

  afterAll(async () => {
    await context.close();
  });

  async function createCharacterAndChat(accessToken: string) {
    const server = context.app.getHttpServer();
    const char1 = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(buildCreateCharacterPayload({ name: 'Lyra' }))
      .expect(201);
    const char2 = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(buildCreateCharacterPayload({ name: 'Dorian' }))
      .expect(201);
    const chat = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Archivo',
        characterIds: [char1.body.id],
        activeProvider: 'openrouter',
        activeModelKey: 'mimo-v2-6-flash',
        includeWelcomeMessage: true,
      })
      .expect(201);

    return {
      chatId: chat.body.id as string,
      char1Id: char1.body.id as string,
      char2Id: char2.body.id as string,
      primaryLinkId: chat.body.characters[0].id as string,
    };
  }

  it('I-CHT-01: manages chat inbox, hot model switching, chat_characters link/unlink preserving messages, and duplicate rejection', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    const { chatId, char1Id, char2Id, primaryLinkId } =
      await createCharacterAndChat(user.accessToken);

    const inbox = await request(server)
      .get('/api/chats?mode=standard_chat')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(inbox.body.items).toHaveLength(1);

    const patched = await request(server)
      .patch(`/api/chats/${chatId}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        title: 'Nuevo Título',
        activeProvider: 'ollama',
        activeModelKey: 'qwen-9b-local',
        maxOutputTokens: 800,
      })
      .expect(200);
    expect(patched.body.activeProvider).toBe('ollama');
    expect(patched.body.activeModelKey).toBe('qwen-9b-local');

    const added = await request(server)
      .post(`/api/chats/${chatId}/characters`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ characterId: char2Id, roleInChat: 'companion' })
      .expect(201);
    expect(added.body.characterId).toBe(char2Id);

    const dup = await request(server)
      .post(`/api/chats/${chatId}/characters`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ characterId: char1Id })
      .expect(409);
    expect(dup.body.error.code).toBe('character_already_in_chat');

    await request(server)
      .delete(`/api/chats/${chatId}/characters/${primaryLinkId}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(204);

    const messagesAfterUnlink = await request(server)
      .get(`/api/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(messagesAfterUnlink.body.items).toHaveLength(1);
    expect(messagesAfterUnlink.body.items[0].chatCharacterId).toBeNull();

    await request(server)
      .delete(`/api/chats/${chatId}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(204);
  });

  it('I-CHT-02: enforces ownership (404 chat_not_found) against IDOR across all /api/chats/:chatId/* routes', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);
    const { chatId, char2Id } = await createCharacterAndChat(userA.accessToken);

    const routes: Array<Promise<request.Response>> = [
      request(server)
        .get(`/api/chats/${chatId}`)
        .set('Authorization', `Bearer ${userB.accessToken}`),
      request(server)
        .patch(`/api/chats/${chatId}`)
        .set('Authorization', `Bearer ${userB.accessToken}`)
        .send({ title: 'Hack' }),
      request(server)
        .delete(`/api/chats/${chatId}`)
        .set('Authorization', `Bearer ${userB.accessToken}`),
      request(server)
        .get(`/api/chats/${chatId}/messages`)
        .set('Authorization', `Bearer ${userB.accessToken}`),
      request(server)
        .get(`/api/chats/${chatId}/usage`)
        .set('Authorization', `Bearer ${userB.accessToken}`),
      request(server)
        .get(`/api/chats/${chatId}/summaries`)
        .set('Authorization', `Bearer ${userB.accessToken}`),
      request(server)
        .post(`/api/chats/${chatId}/characters`)
        .set('Authorization', `Bearer ${userB.accessToken}`)
        .send({ characterId: char2Id }),
    ];

    const responses = await Promise.all(routes);
    for (const res of responses) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('chat_not_found');
    }
  });

  it('I-CHT-03: assigns contiguous sequences 1..20 with zero 23505 collisions under 20 concurrent inserts', async () => {
    const user = await registerTestUser(context.app);
    const server = context.app.getHttpServer();
    const charRes = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(buildCreateCharacterPayload())
      .expect(201);
    const chatRes = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        characterIds: [charRes.body.id],
        activeProvider: 'ollama',
        activeModelKey: 'qwen-9b-local',
        includeWelcomeMessage: false,
      })
      .expect(201);
    const chatId = chatRes.body.id as string;

    const messageRepository = context.app.get(MessageRepository);
    const inserted = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        messageRepository.insertNextMessage({
          chatId,
          senderRole: index % 2 === 0 ? 'user' : 'assistant',
          content: `Concurrent message ${index + 1}`,
          status: 'valid',
        }),
      ),
    );

    const sequences = inserted
      .map((m) => m.sequence)
      .sort((a, b) => a - b);
    expect(sequences).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('I-CHT-04 [REG-LOG-04]: paginates messages cleanly with beforeSequence and afterSequence cursors', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    const charRes = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(buildCreateCharacterPayload())
      .expect(201);
    const chatRes = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        characterIds: [charRes.body.id],
        activeProvider: 'ollama',
        activeModelKey: 'qwen-9b-local',
        includeWelcomeMessage: false,
      })
      .expect(201);
    const chatId = chatRes.body.id as string;

    const messageRepository = context.app.get(MessageRepository);
    for (let i = 1; i <= 30; i++) {
      await messageRepository.insertNextMessage({
        chatId,
        senderRole: i % 2 === 1 ? 'user' : 'assistant',
        content: `Mensaje ${i}`,
        status: 'valid',
      });
    }

    const beforeRes = await request(server)
      .get(`/api/chats/${chatId}/messages?beforeSequence=25&limit=5`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(
      (beforeRes.body.items as Array<{ sequence: number }>).map(
        (m) => m.sequence,
      ),
    ).toEqual([20, 21, 22, 23, 24]);
    expect(beforeRes.body.meta.hasMore).toBe(true);

    const afterRes = await request(server)
      .get(`/api/chats/${chatId}/messages?afterSequence=27&limit=5`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(
      (afterRes.body.items as Array<{ sequence: number }>).map(
        (m) => m.sequence,
      ),
    ).toEqual([28, 29, 30]);
    expect(afterRes.body.meta.hasMore).toBe(false);
  });

  it('I-CHT-05 [REG-LOG-14]: aggregates numeric(12,8) decimal costs accurately and excludes NULL models from byModel', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    const { chatId } = await createCharacterAndChat(user.accessToken);
    const messageRepository = context.app.get(MessageRepository);

    await messageRepository.insertNextMessage({
      chatId,
      senderRole: 'assistant',
      content: 'Resp 1',
      status: 'valid',
      providerModelId: 'xiaomi/mimo-v2.6-flash',
      promptTokens: 100,
      completionTokens: 50,
      estimatedCostUsd: '0.00010000',
    });
    await messageRepository.insertNextMessage({
      chatId,
      senderRole: 'assistant',
      content: 'Resp 2',
      status: 'valid',
      providerModelId: 'xiaomi/mimo-v2.6-flash',
      promptTokens: 200,
      completionTokens: 80,
      estimatedCostUsd: '0.00025000',
    });

    const usageRes = await request(server)
      .get(`/api/chats/${chatId}/usage`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);

    expect(usageRes.body.totalPromptTokens).toBe(300);
    expect(usageRes.body.totalCompletionTokens).toBe(130);
    expect(usageRes.body.totalEstimatedCostUsd).toBe('0.00035000');
    expect(usageRes.body.byModel).toHaveLength(1);
    expect(usageRes.body.byModel[0].providerModelId).toBe(
      'xiaomi/mimo-v2.6-flash',
    );
    expect(usageRes.body.byModel[0].estimatedCostUsd).toBe('0.00035000');
  });

  it('I-CHT-06 [REG-LOG-07/08]: returns 204 when <=12 messages, compacts 4 oldest on 16 messages, and omits summarized messages from next AI turn', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    await configureOpenRouterKey(context.app, user.accessToken);

    const charRes = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(buildCreateCharacterPayload())
      .expect(201);
    const chatRes = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        characterIds: [charRes.body.id],
        activeProvider: 'openrouter',
        activeModelKey: 'mimo-v2-6-flash',
        includeWelcomeMessage: false,
      })
      .expect(201);
    const chatId = chatRes.body.id as string;

    const messageRepository = context.app.get(MessageRepository);
    for (let i = 1; i <= 12; i++) {
      const padded = String(i).padStart(2, '0');
      await messageRepository.insertNextMessage({
        chatId,
        senderRole: i % 2 === 1 ? 'user' : 'assistant',
        content: `OLDER_MESSAGE_MARKER_${padded}`,
        status: 'valid',
      });
    }

    await request(server)
      .post(`/api/chats/${chatId}/summaries/compact`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(204);

    for (let i = 13; i <= 16; i++) {
      await messageRepository.insertNextMessage({
        chatId,
        senderRole: i % 2 === 1 ? 'user' : 'assistant',
        content: `RECENT_MESSAGE_MARKER_${i}`,
        status: 'valid',
      });
    }

    context.mockAiServer?.enqueueCompletionJson(
      'Resumen condensado de los mensajes 1 a 4.',
    );

    const compactRes = await request(server)
      .post(`/api/chats/${chatId}/summaries/compact`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(201);
    expect(compactRes.body.startSequence).toBe(1);
    expect(compactRes.body.endSequence).toBe(4);

    const summarizedRows = (await context.dataSource.query(
      `SELECT sequence, is_summarized FROM messages WHERE chat_id = $1 ORDER BY sequence ASC`,
      [chatId],
    )) as Array<{ sequence: number; is_summarized: boolean }>;
    expect(summarizedRows.slice(0, 4).every((r) => r.is_summarized)).toBe(true);
    expect(summarizedRows.slice(4).every((r) => !r.is_summarized)).toBe(true);

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Respuesta tras compactación.'],
      promptTokens: 90,
      completionTokens: 15,
      cost: '0.00001000',
    });

    const sseRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Continuemos la historia.' },
    });
    expect(sseRes.status).toBe(200);

    const recorded = context.mockAiServer?.getRecordedRequests() ?? [];
    const lastStreamReq = recorded[recorded.length - 1];
    expect(lastStreamReq.rawBody).toContain(
      'Resumen condensado de los mensajes 1 a 4.',
    );
    expect(lastStreamReq.rawBody).not.toContain('OLDER_MESSAGE_MARKER_01');
    expect(lastStreamReq.rawBody).not.toContain('OLDER_MESSAGE_MARKER_04');
    expect(lastStreamReq.rawBody).toContain('OLDER_MESSAGE_MARKER_05');
  });
});
