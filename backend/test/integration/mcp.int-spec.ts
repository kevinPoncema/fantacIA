import request from 'supertest';
import { buildCreateCharacterPayload } from '../fixtures/characters.fixture';
import { registerTestUser } from '../helpers/auth-session.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

const TEST_PASSWORD = 'PasswordSeguro123!';

interface McpJsonRpcResponse {
  result?: {
    content?: Array<{ type: string; text?: string }>;
    isError?: boolean;
    tools?: Array<{ name: string }>;
    serverInfo?: { name: string };
  };
  error?: { code: number; message: string };
}

function buildBasicHeader(identifier: string, password: string): string {
  return `Basic ${Buffer.from(`${identifier}:${password}`, 'utf8').toString('base64')}`;
}

async function callMcpJsonRpc(
  server: ReturnType<TestAppContext['app']['getHttpServer']>,
  basicHeader: string,
  method: string,
  params: Record<string, unknown> = {},
  id = 1,
): Promise<request.Response> {
  return request(server)
    .post('/api/mcp')
    .set('Authorization', basicHeader)
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .send({
      jsonrpc: '2.0',
      id,
      method,
      params,
    });
}

describe('MCP Streamable HTTP endpoint (integration)', () => {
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

  it('rejects missing auth, Bearer JWT, wrong password, and GET/DELETE methods', async () => {
    const server = context.app.getHttpServer();
    const session = await registerTestUser(context.app, {
      password: TEST_PASSWORD,
    });

    const noAuth = await request(server)
      .post('/api/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      .expect(401);
    expect(noAuth.headers['www-authenticate']).toContain('Basic realm=');

    const bearerAuth = await request(server)
      .post('/api/mcp')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      .expect(401);
    expect(bearerAuth.headers['www-authenticate']).toContain('Basic realm=');

    const wrongPassword = await callMcpJsonRpc(
      server,
      buildBasicHeader(session.user.email, 'WrongPassword!'),
      'tools/list',
    );
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.headers['www-authenticate']).toContain('Basic realm=');

    const getRes = await request(server)
      .get('/api/mcp')
      .set('Authorization', buildBasicHeader(session.user.email, TEST_PASSWORD))
      .expect(405);
    expect(getRes.headers.allow).toBe('POST');

    const deleteRes = await request(server)
      .delete('/api/mcp')
      .set('Authorization', buildBasicHeader(session.user.email, TEST_PASSWORD))
      .expect(405);
    expect(deleteRes.headers.allow).toBe('POST');
  });

  it('initializes and lists tools via email or username without creating sessions', async () => {
    const server = context.app.getHttpServer();
    const session = await registerTestUser(context.app, {
      password: TEST_PASSWORD,
    });

    const sessionsBefore = await context.dataSource.query<Array<{ count: string }>>(
      'SELECT COUNT(*)::text AS count FROM sessions WHERE user_id = $1',
      [session.user.id],
    );

    const initRes = await callMcpJsonRpc(
      server,
      buildBasicHeader(session.user.email, TEST_PASSWORD),
      'initialize',
      {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'integration-test', version: '1.0.0' },
      },
    );
    expect(initRes.status).toBe(200);
    expect((initRes.body as McpJsonRpcResponse).result?.serverInfo?.name).toBe(
      'fantacia-mcp',
    );

    const toolsRes = await callMcpJsonRpc(
      server,
      buildBasicHeader(session.user.username, TEST_PASSWORD),
      'tools/list',
    );
    expect(toolsRes.status).toBe(200);
    const toolNames = (
      (toolsRes.body as McpJsonRpcResponse).result?.tools ?? []
    ).map((tool) => tool.name);

    expect(toolNames).toContain('create_character');
    expect(toolNames).toContain('roll_dice');
    expect(toolNames).toContain('check_ollama_health');
    expect(toolNames).toContain('list_ollama_installed_models');
    expect(toolNames).not.toContain('delete_chat');
    expect(toolNames).not.toContain('pull_ollama_model');
    expect(toolNames).not.toContain('delete_ollama_model');
    expect(toolNames).not.toContain('unload_ollama_model');
    expect(toolNames).not.toContain('compact_chat_memory');
    expect(toolNames).not.toContain('generate_media_image');

    const sessionsAfter = await context.dataSource.query<Array<{ count: string }>>(
      'SELECT COUNT(*)::text AS count FROM sessions WHERE user_id = $1',
      [session.user.id],
    );
    expect(sessionsAfter[0].count).toBe(sessionsBefore[0].count);
  });

  it('enforces user permissions and supports character/roleplay management without AI consumption', async () => {
    const server = context.app.getHttpServer();
    const sessionA = await registerTestUser(context.app, {
      password: TEST_PASSWORD,
    });
    const sessionB = await registerTestUser(context.app, {
      password: TEST_PASSWORD,
    });
    const authA = buildBasicHeader(sessionA.user.email, TEST_PASSWORD);
    const authB = buildBasicHeader(sessionB.user.email, TEST_PASSWORD);

    const createCharRes = await callMcpJsonRpc(server, authA, 'tools/call', {
      name: 'create_character',
      arguments: buildCreateCharacterPayload({
        name: 'Aurelia Privada',
        visibility: 'private',
        suggestedMode: 'roleplay_game',
      }),
    });
    expect(createCharRes.status).toBe(200);
    const createdChar = JSON.parse(
      (createCharRes.body as McpJsonRpcResponse).result?.content?.[0]?.text ??
        '{}',
    ) as { id: string };
    expect(createdChar.id).toBeDefined();

    const readPrivateAsB = await callMcpJsonRpc(server, authB, 'tools/call', {
      name: 'get_character',
      arguments: { characterId: createdChar.id },
    });
    expect(readPrivateAsB.status).toBe(200);
    const readPrivateResult = (readPrivateAsB.body as McpJsonRpcResponse).result;
    expect(readPrivateResult?.isError).toBe(true);
    expect(
      JSON.parse(readPrivateResult?.content?.[0]?.text ?? '{}').code,
    ).toBe('character_private');

    const createRpRes = await callMcpJsonRpc(server, authA, 'tools/call', {
      name: 'create_roleplay_chat',
      arguments: {
        title: 'Campaña MCP',
        participants: [{ characterId: createdChar.id, roleInChat: 'game_master' }],
        activeProvider: 'ollama',
        activeModelKey: 'qwen-9b-local',
        diceBiasMode: 'favorable',
        initialGameState: {
          location: 'Puerto Gris',
          currentObjective: 'Explorar el muelle',
          attributes: [{ key: 'wits', name: 'Ingenio', currentValue: 2 }],
        },
      },
    });
    expect(createRpRes.status).toBe(200);
    const rpChat = JSON.parse(
      (createRpRes.body as McpJsonRpcResponse).result?.content?.[0]?.text ??
        '{}',
    ) as { id: string };
    expect(rpChat.id).toBeDefined();

    const rollRes = await callMcpJsonRpc(server, authA, 'tools/call', {
      name: 'roll_dice',
      arguments: {
        chatId: rpChat.id,
        sides: 20,
        attributeKey: 'wits',
        difficulty: 12,
        reason: 'Inspeccionar el muelle',
      },
    });
    expect(rollRes.status).toBe(200);
    const rollPayload = JSON.parse(
      (rollRes.body as McpJsonRpcResponse).result?.content?.[0]?.text ?? '{}',
    ) as { diceRoll: { modifier: number; rawRolls: number[] }; rollToken: string };
    expect(rollPayload.diceRoll.modifier).toBe(2);
    expect(rollPayload.diceRoll.rawRolls).toHaveLength(2);
    expect(rollPayload.rollToken).toBeTruthy();

    const readStateAsB = await callMcpJsonRpc(server, authB, 'tools/call', {
      name: 'get_game_state',
      arguments: { chatId: rpChat.id },
    });
    expect(readStateAsB.status).toBe(200);
    expect(
      (readStateAsB.body as McpJsonRpcResponse).result?.isError,
    ).toBe(true);
    expect(
      JSON.parse(
        (readStateAsB.body as McpJsonRpcResponse).result?.content?.[0]?.text ??
          '{}',
      ).code,
    ).toBe('chat_not_found');

    const backupRes = await callMcpJsonRpc(server, authA, 'tools/call', {
      name: 'export_full_backup',
      arguments: { includeInvalidated: false },
    });
    expect(backupRes.status).toBe(200);
    const backupText =
      (backupRes.body as McpJsonRpcResponse).result?.content?.[0]?.text ?? '';
    expect(backupText).not.toContain('passwordHash');
    expect(backupText).not.toContain('encryptedApiKey');
    expect(backupText).not.toContain('ai_credentials');
  });
});
