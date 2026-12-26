import request from 'supertest';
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

describe('CharacterChat SSE streaming flows (integration)', () => {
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

  async function setupStandardChat() {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    await configureOpenRouterKey(context.app, user.accessToken);

    const personaRes = await request(server)
      .post('/api/personas')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        name: 'Kael',
        pronouns: 'él',
        description: 'Explorador de archivos antiguos.',
      })
      .expect(201);

    const activeChar = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Lyra',
          introduction: 'SECRET_INTRODUCTION_NEVER_SENT_TO_AI',
          personality: 'Guardiana analítica de la biblioteca.',
        }),
      )
      .expect(201);

    const inactiveChar = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Sombra Ausente',
          introduction: 'OTRA_INTRO',
          personality: 'INACTIVE_CHARACTER_PERSONALITY_EXCLUDED',
        }),
      )
      .expect(201);

    const chatRes = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        title: 'Biblioteca',
        characterIds: [activeChar.body.id],
        personaId: personaRes.body.id,
        activeProvider: 'openrouter',
        activeModelKey: 'mimo-v2-6-flash',
        includeWelcomeMessage: true,
      })
      .expect(201);

    const chatId = chatRes.body.id as string;

    await request(server)
      .post(`/api/chats/${chatId}/characters`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        characterId: inactiveChar.body.id,
        roleInChat: 'companion',
        isActiveInScene: false,
      })
      .expect(201);

    return { user, chatId, activeCharId: activeChar.body.id as string };
  }

  it('I-CC-01: streams split SSE chunks with keep-alive, saves usage/cost, excludes introduction and inactive chars, includes personaSnapshot', async () => {
    const { user, chatId } = await setupStandardChat();

    context.mockAiServer?.enqueueSseChunks([
      { payload: ': OPENROUTER PROCESSING\n\n' },
      { payload: 'data: {"choices":[{"delta":{"content":"Salu' },
      { payload: 'dos, "}}]}\n\n' },
      { payload: 'data: {"choices":[{"delta":{"content":"Kael."}}]}\n\n' },
      {
        payload:
          'data: {"model":"xiaomi/mimo-v2.6-flash","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":140,"completion_tokens":25,"cost":"0.00003500"}}\n\n',
      },
      { payload: 'data: [DONE]\n\n' },
    ]);

    const sseRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Busco el sello antiguo.' },
    });

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');

    const tokens = sseRes.events
      .filter((e) => e.event === 'token')
      .map((e) => e.data.content)
      .join('');
    expect(tokens).toBe('Saludos, Kael.');
    expect(sseRes.events.some((e) => e.event === 'usage')).toBe(true);
    expect(sseRes.events[sseRes.events.length - 1]).toMatchObject({
      event: 'done',
      data: { status: 'valid', finishReason: 'stop' },
    });

    const aiReq = context.mockAiServer?.getRecordedRequests()[0];
    expect(aiReq?.rawBody).not.toContain('SECRET_INTRODUCTION_NEVER_SENT_TO_AI');
    expect(aiReq?.rawBody).not.toContain(
      'INACTIVE_CHARACTER_PERSONALITY_EXCLUDED',
    );
    expect(aiReq?.rawBody).toContain('Nombre: Kael (él)');
    expect(aiReq?.rawBody).toContain('Guardiana analítica de la biblioteca.');

    const messagesRes = await request(context.app.getHttpServer())
      .get(`/api/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const assistantMsg = messagesRes.body.items[2] as {
      content: string;
      providerModelId: string;
      promptTokens: number;
      completionTokens: number;
      estimatedCostUsd: string;
    };
    expect(assistantMsg.content).toBe('Saludos, Kael.');
    expect(assistantMsg.providerModelId).toBe('xiaomi/mimo-v2.6-flash');
    expect(assistantMsg.promptTokens).toBe(140);
    expect(assistantMsg.completionTokens).toBe(25);
    expect(assistantMsg.estimatedCostUsd).toBe('0.00003500');
  });

  it('I-CC-02: rejects concurrent stream on same chatId with 409 generation_in_progress and unlocks afterward', async () => {
    const { user, chatId } = await setupStandardChat();

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Lento 1 ', 'Lento 2'],
      tokenDelayMs: 120,
    });
    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Tercer turno OK.'],
    });

    const firstPromise = consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Primer turno' },
    });

    await new Promise((resolve) => setTimeout(resolve, 40));

    const secondRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Turno concurrente' },
    });

    expect(secondRes.status).toBe(409);
    expect(
      (secondRes.rawErrorBody?.error as { code?: string })?.code,
    ).toBe('generation_in_progress');

    const firstRes = await firstPromise;
    expect(firstRes.status).toBe(200);

    const thirdRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Tercer turno' },
    });
    expect(thirdRes.status).toBe(200);
    expect(thirdRes.events[thirdRes.events.length - 1].data.status).toBe(
      'valid',
    );
  });

  it('I-CC-03: handles OpenRouter 402 error preserving user message intact and completing via /retry/stream without duplication', async () => {
    const { user, chatId } = await setupStandardChat();

    context.mockAiServer?.enqueueErrorStatus(402, 'Insufficient credits');

    const failedSse = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Intento sin saldo' },
    });

    expect(failedSse.status).toBe(200);
    const errorEvent = failedSse.events.find((e) => e.event === 'error');
    expect(errorEvent?.data).toMatchObject({
      code: 'insufficient_credits',
      retryable: true,
      message: 'Saldo insuficiente en el proveedor de IA.',
      failedMessageId: expect.any(String),
    });

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Respuesta tras recargar saldo.'],
    });

    const retrySse = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/retry/stream`,
      accessToken: user.accessToken,
    });
    expect(retrySse.status).toBe(200);
    expect(retrySse.events[retrySse.events.length - 1].data.status).toBe(
      'valid',
    );

    const messagesRes = await request(context.app.getHttpServer())
      .get(`/api/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const userMessages = (
      messagesRes.body.items as Array<{ senderRole: string; content: string }>
    ).filter((m) => m.senderRole === 'user');
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0].content).toBe('Intento sin saldo');
  });

  it('I-CC-04: invalidates displaced messages preserving original sequences on regenerate and PATCH last-user + retry', async () => {
    const { user, chatId } = await setupStandardChat();
    const server = context.app.getHttpServer();

    context.mockAiServer?.enqueueSimpleSseTurn({ tokens: ['Respuesta v1'] });
    await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Pregunta v1' },
    });

    context.mockAiServer?.enqueueSimpleSseTurn({ tokens: ['Respuesta v2'] });
    const regenRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/regenerate/stream`,
      accessToken: user.accessToken,
    });
    expect(regenRes.status).toBe(200);

    const editRes = await request(server)
      .patch(`/api/character-chat/chats/${chatId}/messages/last-user`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ content: 'Pregunta v2 editada' })
      .expect(200);
    expect(editRes.body.requiresResponseRetry).toBe(true);
    expect(editRes.body.invalidatedMessageIds).toHaveLength(2);

    context.mockAiServer?.enqueueSimpleSseTurn({ tokens: ['Respuesta v3'] });
    await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/retry/stream`,
      accessToken: user.accessToken,
    });

    const allMessagesRes = await request(server)
      .get(`/api/chats/${chatId}/messages?includeInvalidated=true`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const allItems = allMessagesRes.body.items as Array<{
      sequence: number;
      status: string;
      content: string;
    }>;
    expect(allItems.filter((m) => m.status === 'invalidated')).toHaveLength(3);
    expect(allItems.map((m) => m.sequence)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(allItems[5].content).toBe('Respuesta v3');
    expect(allItems[5].status).toBe('valid');
  });

  it('I-CC-05: marks finish_reason=length as incomplete and extends it via /continue/stream', async () => {
    const { user, chatId } = await setupStandardChat();

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Inicio truncado...'],
      finishReason: 'length',
      promptTokens: 100,
      completionTokens: 50,
      cost: '0.00010000',
    });

    const firstRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Cuenta una leyenda larga.' },
    });
    expect(firstRes.events[firstRes.events.length - 1].data).toMatchObject({
      status: 'incomplete',
      finishReason: 'length',
    });

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: [' y final completo.'],
      finishReason: 'stop',
      promptTokens: 130,
      completionTokens: 20,
      cost: '0.00005000',
    });

    const continueRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/continue/stream`,
      accessToken: user.accessToken,
    });
    expect(continueRes.events[continueRes.events.length - 1].data).toMatchObject({
      status: 'valid',
      finishReason: 'stop',
    });

    const messagesRes = await request(context.app.getHttpServer())
      .get(`/api/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const finalMsg = messagesRes.body.items[2] as {
      content: string;
      status: string;
      estimatedCostUsd: string;
    };
    expect(finalMsg.content).toBe('Inicio truncado... y final completo.');
    expect(finalMsg.status).toBe('valid');
    expect(finalMsg.estimatedCostUsd).toBe('0.00015000');
  });

  it('I-CC-06 [REG-LOG-05]: handles real client AbortController mid-stream (saves incomplete) and pre-fetch (no failed record, releases lock)', async () => {
    const { user, chatId } = await setupStandardChat();
    const server = context.app.getHttpServer();

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Parte uno ', 'Parte dos ', 'Parte tres'],
      tokenDelayMs: 60,
    });

    const midAbort = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Cancela a mitad' },
      abortAfterTokens: 1,
    });
    expect(midAbort.aborted).toBe(true);

    // Wait briefly for server disconnect handler to finish persisting incomplete message and unlocking
    await new Promise((resolve) => setTimeout(resolve, 150));

    const msgsAfterMidAbort = await request(server)
      .get(`/api/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const incompleteRow = (
      msgsAfterMidAbort.body.items as Array<{
        senderRole: string;
        status: string;
        content: string;
      }>
    ).find((m) => m.senderRole === 'assistant' && m.status === 'incomplete');
    expect(incompleteRow).toBeDefined();
    expect(incompleteRow?.content).toContain('Parte uno');

    // Pre-fetch hang abort: no failed row created, lock released
    context.mockAiServer?.enqueueHang();
    const preAbortController = new AbortController();
    setTimeout(() => preAbortController.abort(), 80);

    const preAbortRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Cancela antes de primer token' },
      externalAbortController: preAbortController,
    });
    expect(preAbortRes.aborted).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 150));

    const withFailed = await request(server)
      .get(`/api/chats/${chatId}/messages?includeFailed=true`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const failedRows = (
      withFailed.body.items as Array<{ status: string }>
    ).filter((m) => m.status === 'failed');
    expect(failedRows).toHaveLength(0);

    // Lock is released: retry succeeds immediately
    context.mockAiServer?.enqueueSimpleSseTurn({ tokens: ['Desbloqueado.'] });
    const retryAfterAbort = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${chatId}/messages/retry/stream`,
      accessToken: user.accessToken,
    });
    expect(retryAfterAbort.status).toBe(200);
  });

  it('I-CC-07: rejects character-chat stream on a roleplay_game chat with 400 chat_mode_mismatch', async () => {
    const { user, activeCharId } = await setupStandardChat();
    const server = context.app.getHttpServer();

    const rpChat = await request(server)
      .post('/api/roleplay/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        participants: [{ characterId: activeCharId, roleInChat: 'game_master' }],
        activeProvider: 'openrouter',
        activeModelKey: 'mimo-v2-6-flash',
      })
      .expect(201);

    const mismatch = await consumeSsePostStream({
      url: `${context.baseUrl}/api/character-chat/chats/${rpChat.body.id as string}/messages/stream`,
      accessToken: user.accessToken,
      body: { content: 'Incorrecto' },
    });

    expect(mismatch.status).toBe(400);
    expect((mismatch.rawErrorBody?.error as { code?: string })?.code).toBe(
      'chat_mode_mismatch',
    );
  });
});
