import request from 'supertest';
import {
  extractRefreshCookie,
  registerTestUser,
} from '../helpers/auth-session.helper';
import { assertNoSensitiveFields } from '../helpers/sensitive-fields.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

function decodeJwtPayload(jwtToken: string): Record<string, unknown> {
  const [, payloadSegment] = jwtToken.split('.');
  return JSON.parse(
    Buffer.from(payloadSegment, 'base64url').toString('utf8'),
  ) as Record<string, unknown>;
}

describe('Auth endpoints (integration)', () => {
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

  it('I-AUT-01: runs register -> me -> PATCH me -> GET sessions -> refresh -> logout with strict JWT/cookie/revocation guarantees', async () => {
    const server = context.app.getHttpServer();
    const rawPassword = 'PasswordSeguro123!';
    const registered = await registerTestUser(context.app, {
      username: 'kevin_rp',
      email: 'Kevin@Ejemplo.com',
      password: rawPassword,
    });

    expect(registered.rawSetCookieHeader).toContain('HttpOnly');
    expect(registered.rawSetCookieHeader).toContain('SameSite=Lax');
    expect(registered.rawSetCookieHeader).toContain('Path=/api/auth');

    const jwtPayload = decodeJwtPayload(registered.accessToken);
    expect(jwtPayload.sub).toBe(registered.user.id);
    expect(jwtPayload.username).toBe('kevin_rp');
    expect(jwtPayload).not.toHaveProperty('email');
    expect(jwtPayload).not.toHaveProperty('apiKey');
    expect(jwtPayload).not.toHaveProperty('encryptedApiKey');
    expect(jwtPayload).not.toHaveProperty('passwordHash');

    const [dbUser] = (await context.dataSource.query(
      `SELECT email, password_hash FROM users WHERE id = $1`,
      [registered.user.id],
    )) as Array<{ email: string; password_hash: string }>;
    expect(dbUser.email).toBe('kevin@ejemplo.com');
    expect(dbUser.password_hash).not.toBe(rawPassword);
    expect(dbUser.password_hash).toMatch(/^\$2[ab]\$/);

    const meRes = await request(server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${registered.accessToken}`)
      .expect(200);
    expect(meRes.body.username).toBe('kevin_rp');
    assertNoSensitiveFields(meRes.body, [rawPassword]);

    const patchRes = await request(server)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registered.accessToken}`)
      .send({ username: 'kevin_gm', avatarUrl: 'https://cdn.ejemplo.com/k.png' })
      .expect(200);
    expect(patchRes.body.username).toBe('kevin_gm');
    assertNoSensitiveFields(patchRes.body);

    const sessionsRes = await request(server)
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${registered.accessToken}`)
      .expect(200);
    expect(sessionsRes.body.items).toHaveLength(1);
    expect(sessionsRes.body.items[0].isCurrent).toBe(true);
    assertNoSensitiveFields(sessionsRes.body);

    const refreshRes = await request(server)
      .post('/api/auth/refresh')
      .set('Cookie', [registered.refreshCookieHeader])
      .expect(200);
    const rotated = extractRefreshCookie(refreshRes.headers['set-cookie']);
    expect(rotated.cookiePair).not.toBe(registered.refreshCookieHeader);
    expect(refreshRes.body.accessToken).toBeTruthy();

    await request(server)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${refreshRes.body.accessToken as string}`)
      .expect(204);

    // Revocation is immediate without Redis
    const afterLogout = await request(server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${refreshRes.body.accessToken as string}`)
      .expect(401);
    expect(afterLogout.body.error.code).toBe('invalid_or_expired_session');
  });

  it('I-AUT-02: rejects missing/tampered token, wrong password, and duplicate email/username', async () => {
    const server = context.app.getHttpServer();

    const noToken = await request(server).get('/api/auth/me').expect(401);
    expect(noToken.body.error.code).toBe('invalid_or_expired_session');

    const badToken = await request(server)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer tampered.jwt.token')
      .expect(401);
    expect(badToken.body.error.code).toBe('invalid_or_expired_session');

    await registerTestUser(context.app, {
      username: 'alpha_user',
      email: 'alpha@fantacia.test',
      password: 'PasswordSeguro123!',
    });

    const wrongLogin = await request(server)
      .post('/api/auth/login')
      .send({ email: 'alpha@fantacia.test', password: 'WrongPassword123!' })
      .expect(401);
    expect(wrongLogin.body.error.code).toBe('invalid_credentials');

    const dupEmail = await request(server)
      .post('/api/auth/register')
      .send({
        username: 'beta_user',
        email: 'ALPHA@fantacia.test',
        password: 'PasswordSeguro123!',
      })
      .expect(409);
    expect(dupEmail.body.error.code).toBe('email_already_exists');

    const dupUsername = await request(server)
      .post('/api/auth/register')
      .send({
        username: 'alpha_user',
        email: 'beta@fantacia.test',
        password: 'PasswordSeguro123!',
      })
      .expect(409);
    expect(dupUsername.body.error.code).toBe('username_already_exists');
  });

  it('I-AUT-03: blocks IDOR when User B attempts to revoke User A session', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);

    const sessionsA = await request(server)
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    const sessionIdA = sessionsA.body.items[0].id as string;

    const idorAttempt = await request(server)
      .delete(`/api/auth/sessions/${sessionIdA}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(404);
    expect(idorAttempt.body.error.code).toBe('session_not_found');

    await request(server)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
  });

  it('I-AUT-04 [REG-SEC-03]: allows exactly 1 success and 1 failure on concurrent refresh requests with the same cookie', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const [first, second] = await Promise.all([
      request(server)
        .post('/api/auth/refresh')
        .set('Cookie', [user.refreshCookieHeader]),
      request(server)
        .post('/api/auth/refresh')
        .set('Cookie', [user.refreshCookieHeader]),
    ]);

    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    const failedResponse = first.status === 401 ? first : second;
    expect(failedResponse.body.error.code).toBe('invalid_or_expired_session');
  });

  it('I-AUT-06 [REG-REQ-01]: returns Spanish 400 validation_error with real field names for invalid DTO and ParseUUIDPipe', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const badDto = await request(server)
      .post('/api/auth/register')
      .send({ username: 'a', email: 'not-an-email', password: '123' })
      .expect(400);
    expect(badDto.body.error.code).toBe('validation_error');
    expect(badDto.body.error.message).toBe('Los datos enviados no son válidos.');
    const fields = (
      badDto.body.error.details as Array<{ field: string; reason: string }>
    ).map((detail) => detail.field);
    expect(fields).toContain('email');
    expect(fields).toContain('password');

    const badUuid = await request(server)
      .delete('/api/auth/sessions/not-a-uuid')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(400);
    expect(badUuid.body.error.code).toBe('validation_error');
    expect(badUuid.body.error.message).toBe('Los datos enviados no son válidos.');
  });
});

describe('Auth internal S3 avatarUrl validation (integration with S3_ENABLED=true)', () => {
  let context: TestAppContext;

  beforeAll(async () => {
    context = await createIntegrationTestApp({
      envOverrides: { S3_ENABLED: 'true' },
      withMockS3: true,
    });
  });

  beforeEach(async () => {
    await context.resetDatabase();
  });

  afterAll(async () => {
    await context.close();
  });

  it('I-AUT-05 [REG-LOG-10]: accepts owned relative S3 avatarUrl on PATCH /api/auth/me when S3_ENABLED=true', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    const relativeAvatarUrl = `/api/media/object?path=${encodeURIComponent(`avatars/${user.user.id}/avatar.webp`)}`;

    const res = await request(server)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ avatarUrl: relativeAvatarUrl })
      .expect(200);

    expect(res.body.avatarUrl).toBe(relativeAvatarUrl);
  });
});
