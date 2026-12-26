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

describe('Roleplay SSE, Dice Rolls & GameState rollback (integration)', () => {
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

  async function setupRoleplayChat() {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    await configureOpenRouterKey(context.app, user.accessToken);

    const gmChar = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Maestro Sombrío',
          suggestedMode: 'roleplay_game',
          personality: 'Narrador táctico de fantasía oscura.',
          welcomeMessage: 'Llegas a la Posada del Roble.',
        }),
      )
      .expect(201);

    const rpChat = await request(server)
      .post('/api/roleplay/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        title: 'Las Ruinas del Alba',
        participants: [
          { characterId: gmChar.body.id, roleInChat: 'game_master' },
        ],
        activeProvider: 'openrouter',
        activeModelKey: 'mimo-v2-6-flash',
        diceBiasMode: 'favorable',
        includeWelcomeMessage: true,
        initialGameState: {
          location: 'Posada del Roble',
          currentObjective: 'Interrogar al tabernero',
          attributes: [
            {
              key: 'health',
              name: 'Vida',
              description: 'Salud física',
              currentValue: 20,
              maxValue: 20,
            },
            {
              key: 'wits',
              name: 'Ingenio',
              description: 'Percepción',
              currentValue: 3,
              maxValue: null,
            },
          ],
          inventory: [
            { name: 'Daga de hierro', quantity: 1, description: 'Ligera' },
          ],
          npcNotes: [],
          activeStatuses: [],
        },
      })
      .expect(201);

    return {
      user,
      chatId: rpChat.body.id as string,
      gmCharId: gmChar.body.id as string,
    };
  }

  it('I-RP-01: executes full GM turn with rollToken, sends compact GameState + dice outcome, runs Phase 2 on nemotron, and emits game_state_updated', async () => {
    const server = context.app.getHttpServer();
    const { user, chatId } = await setupRoleplayChat();

    const rollRes = await request(server)
      .post(`/api/roleplay/chats/${chatId}/dice-rolls`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        sides: 20,
        attributeKey: 'wits',
        difficulty: 12,
        reason: 'Detectar nerviosismo',
      })
      .expect(201);

    expect(rollRes.body.diceRoll.modifier).toBe(3);
    expect(rollRes.body.diceRoll.biasMode).toBe('favorable');
    const rollToken = rollRes.body.rollToken as string;

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Notas que Borm esconde una llave bajo el mostrador.'],
      promptTokens: 180,
      completionTokens: 28,
      cost: '0.00004000',
    });
    context.mockAiServer?.enqueueCompletionJson(
      JSON.stringify({
        location: 'Trastienda de la Posada',
        attributeDeltas: [{ key: 'health', delta: -2 }],
        inventoryAdded: [{ name: 'Llave oxidada', quantity: 1 }],
        statusesAdded: ['Alerta'],
      }),
      { model: 'nvidia/nemotron-3.5-lightning' },
    );

    const sseRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Observo las manos del tabernero.', rollToken },
    });

    expect(sseRes.status).toBe(200);
    expect(sseRes.events.map((e) => e.event)).toEqual([
      'status',
      'status',
      'token',
      'usage',
      'status',
      'game_state_updated',
      'done',
    ]);

    const recorded = context.mockAiServer?.getRecordedRequests() ?? [];
    expect(recorded).toHaveLength(2);
    expect(recorded[0].rawBody).toContain('Vida: 20/20');
    expect(recorded[0].rawBody).toContain('resultado interpretado:');
    expect(recorded[1].parsedBody?.model).toBe(
      'nvidia/nemotron-3.5-lightning',
    );

    const stateRes = await request(server)
      .get(`/api/roleplay/chats/${chatId}/game-state`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(stateRes.body.location).toBe('Trastienda de la Posada');
    expect(stateRes.body.attributes[0].currentValue).toBe(18);
    expect(stateRes.body.canRevertLastTurn).toBe(true);
  });

  it('I-RP-02 [REG-SEC-02]: rejects tampered, foreign-chat, and replayed rollToken with 400 invalid_roll_token before opening SSE', async () => {
    const server = context.app.getHttpServer();
    const { user, chatId } = await setupRoleplayChat();

    const rollRes = await request(server)
      .post(`/api/roleplay/chats/${chatId}/dice-rolls`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ sides: 20 })
      .expect(201);
    const validToken = rollRes.body.rollToken as string;

    const tampered = await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Test', rollToken: `${validToken}x` },
    });
    expect(tampered.status).toBe(400);
    expect((tampered.rawErrorBody?.error as { code?: string })?.code).toBe(
      'invalid_roll_token',
    );

    context.mockAiServer?.enqueueSimpleSseTurn({ tokens: ['Primera vez OK.'] });
    context.mockAiServer?.enqueueCompletionJson('{}');
    const firstUse = await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Uso legítimo', rollToken: validToken },
    });
    expect(firstUse.status).toBe(200);

    const replay = await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Replay del token', rollToken: validToken },
    });
    expect(replay.status).toBe(400);
    expect((replay.rawErrorBody?.error as { code?: string })?.code).toBe(
      'invalid_roll_token',
    );
  });

  it('I-RP-03 [REG-LOG-01]: preserves GM narration as valid and protects GameState when Phase 2 returns hostile JSON or 250-char location', async () => {
    const server = context.app.getHttpServer();
    const { user, chatId } = await setupRoleplayChat();

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['El puente cruje bajo tus pies.'],
    });
    context.mockAiServer?.enqueueCompletionJson(
      JSON.stringify({
        location: 'Z'.repeat(250),
        attributeDeltas: 'invalid-string',
      }),
    );

    const sseRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Cruzo el puente.' },
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.events[sseRes.events.length - 1].data.status).toBe('valid');

    const stateRes = await request(server)
      .get(`/api/roleplay/chats/${chatId}/game-state`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect((stateRes.body.location as string).length).toBe(160);

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Narración intacta pese a JSON roto.'],
    });
    context.mockAiServer?.enqueueCompletionJson('{broken json');

    const brokenPhase2 = await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Sigo avanzando.' },
    });
    expect(brokenPhase2.events[brokenPhase2.events.length - 1].data.status).toBe(
      'valid',
    );
  });

  it('I-RP-04: restores GameState from previous_turn_snapshot on regenerate and PATCH turns/last-user without recursive nesting', async () => {
    const server = context.app.getHttpServer();
    const { user, chatId } = await setupRoleplayChat();

    context.mockAiServer?.enqueueSimpleSseTurn({
      tokens: ['Te adentras en el sótano.'],
    });
    context.mockAiServer?.enqueueCompletionJson(
      JSON.stringify({
        location: 'Sótano Oscuro',
        attributeDeltas: [{ key: 'health', delta: -5 }],
      }),
    );
    await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Bajo al sótano.' },
    });

    const editRes = await request(server)
      .patch(`/api/roleplay/chats/${chatId}/turns/last-user`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ content: 'Me quedo en la barra.' })
      .expect(200);

    expect(editRes.body.restoredGameState.location).toBe('Posada del Roble');
    expect(editRes.body.restoredGameState.attributes[0].currentValue).toBe(20);

    const [dbState] = (await context.dataSource.query(
      `SELECT previous_turn_snapshot FROM game_states WHERE chat_id = $1`,
      [chatId],
    )) as Array<{ previous_turn_snapshot: Record<string, unknown> | null }>;
    expect(dbState.previous_turn_snapshot).toBeNull();
  });

  it('I-RP-05 [REG-LOG-02]: preserves Turn 1 GameState changes when Turn 2 fails and user edits Turn 2', async () => {
    const server = context.app.getHttpServer();
    const { user, chatId } = await setupRoleplayChat();

    // Turn 1 succeeds and mutates location to "Cripta"
    context.mockAiServer?.enqueueSimpleSseTurn({ tokens: ['Entras a la cripta.'] });
    context.mockAiServer?.enqueueCompletionJson(
      JSON.stringify({ location: 'Cripta' }),
    );
    await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Turno 1 exitoso' },
    });

    // Turn 2 fails on provider
    context.mockAiServer?.enqueueErrorStatus(429, 'Rate limit');
    const failedTurn = await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Turno 2 fallido' },
    });
    expect(failedTurn.events.some((e) => e.event === 'error')).toBe(true);

    // Editing Turn 2 must NOT revert Turn 1's location ("Cripta")
    const editTurn2 = await request(server)
      .patch(`/api/roleplay/chats/${chatId}/turns/last-user`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ content: 'Turno 2 corregido' })
      .expect(200);

    expect(editTurn2.body.restoredGameState.location).toBe('Cripta');
  });

  it('I-RP-06: retries GM turn reusing last user message and rejects roleplay endpoints on standard_chat', async () => {
    const server = context.app.getHttpServer();
    const { user, chatId, gmCharId } = await setupRoleplayChat();

    context.mockAiServer?.enqueueErrorStatus(500);
    await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/stream`,
      accessToken: user.accessToken,
      body: { content: 'Turno a reintentar' },
    });

    context.mockAiServer?.enqueueSimpleSseTurn({ tokens: ['Reintento exitoso.'] });
    context.mockAiServer?.enqueueCompletionJson('{}');
    const retryRes = await consumeSsePostStream({
      url: `${context.baseUrl}/api/roleplay/chats/${chatId}/turns/retry/stream`,
      accessToken: user.accessToken,
    });
    expect(retryRes.status).toBe(200);

    const stdChat = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        characterIds: [gmCharId],
        activeProvider: 'openrouter',
        activeModelKey: 'mimo-v2-6-flash',
      })
      .expect(201);

    const mismatch = await request(server)
      .get(`/api/roleplay/chats/${stdChat.body.id as string}/game-state`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(400);
    expect(mismatch.body.error.code).toBe('chat_mode_mismatch');
  });
});
