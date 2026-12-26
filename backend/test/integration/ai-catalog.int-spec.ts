import request from 'supertest';
import { registerTestUser } from '../helpers/auth-session.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

describe('AI Catalog & Ollama Health endpoints (integration)', () => {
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

  it('I-AI-01: returns curated providers, imageStyles, and filters models by structuredJsonOnly', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const catalogRes = await request(server)
      .get('/api/ai/catalog')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);

    expect(
      (catalogRes.body.providers as Array<{ provider: string }>).map(
        (p) => p.provider,
      ),
    ).toEqual(['openrouter', 'ollama']);
    expect(catalogRes.body.imageStyles).toHaveLength(3);

    const modelsRes = await request(server)
      .get('/api/ai/providers/openrouter/models?structuredJsonOnly=true')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);

    const models = modelsRes.body.models as Array<{
      modelKey: string;
      supportsStructuredJson: boolean;
    }>;
    expect(models.length).toBeGreaterThan(0);
    expect(models.every((m) => m.supportsStructuredJson)).toBe(true);
    expect(models.some((m) => m.modelKey === 'l3-lunaris-8b')).toBe(false);
  });

  it('I-AI-02: checks Ollama health when mock server is up and when it is unreachable', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    context.mockAiServer?.setOllamaHealth({
      isReachable: true,
      installedModelIds: ['qwen3.5:9b', 'dolphin3:8b'],
    });

    const healthyRes = await request(server)
      .get('/api/ai/providers/ollama/health')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);

    expect(healthyRes.body.provider).toBe('ollama');
    expect(healthyRes.body.isReachable).toBe(true);
    expect(healthyRes.body.installedModelIds).toEqual([
      'qwen3.5:9b',
      'dolphin3:8b',
    ]);

    context.mockAiServer?.setOllamaHealth({ isReachable: false });

    const downRes = await request(server)
      .get('/api/ai/providers/ollama/health')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(downRes.body.isReachable).toBe(false);
    expect(downRes.body.installedModelIds).toEqual([]);
  });

  it('I-AI-03: rejects unknown provider with 400 invalid_provider and unauthenticated requests with 401', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const invalidProvider = await request(server)
      .get('/api/ai/providers/invalid/models')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(400);
    expect(invalidProvider.body.error.code).toBe('invalid_provider');

    const unauth = await request(server).get('/api/ai/catalog').expect(401);
    expect(unauth.body.error.code).toBe('invalid_or_expired_session');
  });
});
