import { randomBytes } from 'node:crypto';
import { validateEnvironment } from './env.validation';

function buildValidEnv(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    NODE_ENV: 'development',
    PORT: '3000',
    POSTGRES_USER: 'fantacia',
    POSTGRES_PASSWORD: 'strong_db_password_12345',
    POSTGRES_DB: 'fantacia',
    DB_HOST: 'localhost',
    DB_PORT: '5432',
    DB_SYNC: 'false',
    JWT_ACCESS_SECRET: 'a'.repeat(40),
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    JWT_REFRESH_TTL_DAYS: '7',
    APP_MASTER_KEY: randomBytes(32).toString('base64'),
    DICE_ROLL_SIGNING_SECRET: 'c'.repeat(40),
    S3_ENABLED: 'false',
    ...overrides,
  };
}

describe('validateEnvironment', () => {
  it('accepts valid configuration and rejects invalid JWT_ACCESS_TTL or non-canonical master key', () => {
    const validated = validateEnvironment(buildValidEnv());
    expect(validated.JWT_ACCESS_TTL).toBe('15m');

    expect(() =>
      validateEnvironment(buildValidEnv({ JWT_ACCESS_TTL: 'invalid' })),
    ).toThrow(/JWT_ACCESS_TTL/);

    expect(() =>
      validateEnvironment(buildValidEnv({ APP_MASTER_KEY: 'not-valid-base64!!!' })),
    ).toThrow(/APP_MASTER_KEY/);
  });

  it('rejects weak or placeholder CHANGE_ME secrets in production', () => {
    expect(() =>
      validateEnvironment(
        buildValidEnv({
          NODE_ENV: 'production',
          JWT_ACCESS_SECRET: 'CHANGE_ME_super_secret_that_is_still_placeholder',
        }),
      ),
    ).toThrow(/CHANGE_ME|placeholder/i);

    expect(() =>
      validateEnvironment(
        buildValidEnv({
          NODE_ENV: 'production',
          JWT_REFRESH_SECRET: 'too-short-secret',
        }),
      ),
    ).toThrow(/at least 32 characters/);
  });
});
