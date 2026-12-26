import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

export interface RegisteredSessionResult {
  accessToken: string;
  refreshCookieHeader: string;
  rawSetCookieHeader: string;
  user: {
    id: string;
    username: string;
    email: string;
    avatarUrl: string | null;
  };
}

let userSequenceCounter = 0;

export function extractRefreshCookie(
  setCookieHeaders: string | string[] | undefined,
): { cookiePair: string; rawHeader: string } {
  const headerList = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];

  const matchedHeader = headerList.find((header) =>
    header.startsWith('rp_refresh_token='),
  );
  if (!matchedHeader) {
    throw new Error('Expected rp_refresh_token Set-Cookie header');
  }

  const [cookiePair] = matchedHeader.split(';');
  return { cookiePair, rawHeader: matchedHeader };
}

export async function registerTestUser(
  app: INestApplication,
  overrides?: { username?: string; email?: string; password?: string },
): Promise<RegisteredSessionResult> {
  userSequenceCounter += 1;
  const suffix = `${Date.now()}_${userSequenceCounter}`;
  const payload = {
    username: overrides?.username ?? `hero_${suffix}`,
    email: overrides?.email ?? `hero_${suffix}@fantacia.test`,
    password: overrides?.password ?? 'PasswordSeguro123!',
  };

  const response = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send(payload)
    .expect(201);

  const { cookiePair, rawHeader } = extractRefreshCookie(
    response.headers['set-cookie'],
  );

  return {
    accessToken: response.body.accessToken as string,
    refreshCookieHeader: cookiePair,
    rawSetCookieHeader: rawHeader,
    user: response.body.user as RegisteredSessionResult['user'],
  };
}

export async function configureOpenRouterKey(
  app: INestApplication,
  accessToken: string,
  apiKey = 'sk-or-v1-test-integration-key-1234567890abcdef',
): Promise<void> {
  await request(app.getHttpServer())
    .put('/api/settings/credentials/openrouter')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({
      apiKey,
      preferredModelKey: 'mimo-v2-6-flash',
      isActive: true,
    })
    .expect(200);
}
