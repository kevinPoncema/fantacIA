import request from 'supertest';
import { registerTestUser } from '../helpers/auth-session.helper';
import { assertNoSensitiveFields } from '../helpers/sensitive-fields.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

describe('Settings & BYOK credentials endpoints (integration)', () => {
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

  it('I-SET-01: encrypts OpenRouter API key at rest in DB, exposes only keyMask, preserves key on PATCH, and deletes cleanly', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    const rawApiKey = 'sk-or-v1-integration-secret-key-9f4a';

    const putRes = await request(server)
      .put('/api/settings/credentials/openrouter')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        apiKey: rawApiKey,
        preferredModelKey: 'mimo-v2-6-flash',
        isActive: true,
      })
      .expect(200);

    expect(putRes.body.hasApiKey).toBe(true);
    expect(putRes.body.keyMask).toBe('sk-or-...9f4a');
    assertNoSensitiveFields(putRes.body, [rawApiKey]);

    const [rowBeforePatch] = (await context.dataSource.query(
      `SELECT encrypted_api_key FROM ai_credentials WHERE user_id = $1 AND provider = 'openrouter'`,
      [user.user.id],
    )) as Array<{ encrypted_api_key: string }>;
    expect(rowBeforePatch.encrypted_api_key.startsWith('v1:k1:')).toBe(true);
    expect(rowBeforePatch.encrypted_api_key).not.toContain(rawApiKey);

    const getRes = await request(server)
      .get('/api/settings')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(getRes.body.isS3StorageEnabled).toBe(false);
    assertNoSensitiveFields(getRes.body, [rawApiKey]);

    const patchRes = await request(server)
      .patch('/api/settings/credentials/openrouter')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ preferredModelKey: 'gemma-4-26b-a4b', isActive: false })
      .expect(200);
    expect(patchRes.body.preferredModelKey).toBe('gemma-4-26b-a4b');
    expect(patchRes.body.isActive).toBe(false);
    expect(patchRes.body.hasApiKey).toBe(true);
    assertNoSensitiveFields(patchRes.body, [rawApiKey]);

    const [rowAfterPatch] = (await context.dataSource.query(
      `SELECT encrypted_api_key FROM ai_credentials WHERE user_id = $1 AND provider = 'openrouter'`,
      [user.user.id],
    )) as Array<{ encrypted_api_key: string }>;
    expect(rowAfterPatch.encrypted_api_key).toBe(rowBeforePatch.encrypted_api_key);

    await request(server)
      .delete('/api/settings/credentials/openrouter')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(204);

    const afterDelete = await request(server)
      .get('/api/settings')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    const openRouterEntry = (
      afterDelete.body.credentials as Array<{
        provider: string;
        hasApiKey: boolean;
      }>
    ).find((c) => c.provider === 'openrouter');
    expect(openRouterEntry?.hasApiKey).toBe(false);
  });

  it('I-SET-02: rejects missing apiKey for openrouter, unknown provider, and invalid modelKey', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const missingKey = await request(server)
      .put('/api/settings/credentials/openrouter')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ preferredModelKey: 'mimo-v2-6-flash' })
      .expect(400);
    expect(missingKey.body.error.code).toBe('api_key_required');

    const badProvider = await request(server)
      .put('/api/settings/credentials/unknown')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ apiKey: 'sk-123' })
      .expect(400);
    expect(badProvider.body.error.code).toBe('invalid_provider');

    const badModel = await request(server)
      .put('/api/settings/credentials/openrouter')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ apiKey: 'sk-or-v1-valid', preferredModelKey: 'qwen-9b-local' })
      .expect(400);
    expect(badModel.body.error.code).toBe('invalid_model_for_provider');
  });

  it('I-SET-03: isolates BYOK credentials across distinct users', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);

    await request(server)
      .put('/api/settings/credentials/openrouter')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ apiKey: 'sk-or-v1-user-a-only-1111', isActive: true })
      .expect(200);

    const settingsB = await request(server)
      .get('/api/settings')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(200);
    const openRouterB = (
      settingsB.body.credentials as Array<{
        provider: string;
        hasApiKey: boolean;
      }>
    ).find((c) => c.provider === 'openrouter');
    expect(openRouterB?.hasApiKey).toBe(false);

    await request(server)
      .delete('/api/settings/credentials/openrouter')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(204);

    const settingsA = await request(server)
      .get('/api/settings')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    const openRouterA = (
      settingsA.body.credentials as Array<{
        provider: string;
        hasApiKey: boolean;
      }>
    ).find((c) => c.provider === 'openrouter');
    expect(openRouterA?.hasApiKey).toBe(true);
  });
});
