import { randomBytes } from 'node:crypto';
import { validateEnvironment } from '../../../src/config/env.validation';

function buildValidEnvironment(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    NODE_ENV: 'development',
    POSTGRES_USER: 'fantacia',
    POSTGRES_PASSWORD: 'strong_db_password_123456',
    POSTGRES_DB: 'fantacia',
    DB_HOST: 'localhost',
    JWT_ACCESS_SECRET: 'a'.repeat(40),
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    APP_MASTER_KEY: randomBytes(32).toString('base64'),
    DICE_ROLL_SIGNING_SECRET: 'c'.repeat(40),
    S3_ENABLED: 'false',
    ...overrides,
  };
}

describe('validateEnvironment', () => {
  it('U-ENV-01: accepts valid configuration with S3_ENABLED=false and applies defaults', () => {
    const validated = validateEnvironment(buildValidEnvironment());

    expect(validated.NODE_ENV).toBe('development');
    expect(validated.PORT).toBe(3000);
    expect(validated.DB_PORT).toBe(5432);
    expect(validated.DB_SYNC).toBe(false);
    expect(validated.JWT_REFRESH_TTL_DAYS).toBe(7);
    expect(validated.S3_ENABLED).toBe(false);
    expect(validated.S3_FORCE_PATH_STYLE).toBe(true);
    expect(validated.MEDIA_MAX_UPLOAD_MB).toBe(5);
    expect(validated.MCP_ENABLED).toBe(true);
    expect(validated.MCP_ALLOWED_ORIGINS).toBeUndefined();
    expect(validated.S3_BUCKET).toBeUndefined();
  });

  it('U-ENV-02: accepts valid configuration with S3_ENABLED=true and normalizes values', () => {
    const validated = validateEnvironment(
      buildValidEnvironment({
        S3_ENABLED: 'true',
        S3_ENDPOINT: '  http://minio:9000  ',
        S3_REGION: '  us-east-1  ',
        S3_BUCKET: '  fantacia-media  ',
        S3_ACCESS_KEY: '  minio-key  ',
        S3_SECRET_KEY: '  minio-secret  ',
        S3_FORCE_PATH_STYLE: 'false',
      }),
    );

    expect(validated.S3_ENABLED).toBe(true);
    expect(validated.S3_ENDPOINT).toBe('http://minio:9000');
    expect(validated.S3_REGION).toBe('us-east-1');
    expect(validated.S3_BUCKET).toBe('fantacia-media');
    expect(validated.S3_ACCESS_KEY).toBe('minio-key');
    expect(validated.S3_SECRET_KEY).toBe('minio-secret');
    expect(validated.S3_FORCE_PATH_STYLE).toBe(false);
  });

  it('U-ENV-03: rejects APP_MASTER_KEY whose decoded length is not exactly 32 bytes', () => {
    const sixteenByteKey = randomBytes(16).toString('base64');
    const thirtyThreeByteKey = randomBytes(33).toString('base64');

    expect(() =>
      validateEnvironment(buildValidEnvironment({ APP_MASTER_KEY: sixteenByteKey })),
    ).toThrow(/32 bytes/);
    expect(() =>
      validateEnvironment(
        buildValidEnvironment({ APP_MASTER_KEY: thirtyThreeByteKey }),
      ),
    ).toThrow(/32 bytes/);
  });

  it('U-ENV-04: rejects duplicate secrets across APP_MASTER_KEY, JWT secrets, and DICE_ROLL_SIGNING_SECRET', () => {
    const masterKey = randomBytes(32).toString('base64');

    expect(() =>
      validateEnvironment(
        buildValidEnvironment({
          APP_MASTER_KEY: masterKey,
          JWT_ACCESS_SECRET: masterKey,
        }),
      ),
    ).toThrow(/distinct/i);

    expect(() =>
      validateEnvironment(
        buildValidEnvironment({
          JWT_REFRESH_SECRET: 'shared-secret-value-12345678901234567890',
          DICE_ROLL_SIGNING_SECRET: 'shared-secret-value-12345678901234567890',
        }),
      ),
    ).toThrow(/distinct/i);
  });

  it('U-ENV-05: rejects missing S3 variables when S3_ENABLED=true', () => {
    expect(() =>
      validateEnvironment(
        buildValidEnvironment({
          S3_ENABLED: 'true',
          S3_ENDPOINT: 'http://minio:9000',
          S3_REGION: 'us-east-1',
          S3_ACCESS_KEY: 'key',
          S3_SECRET_KEY: 'secret',
        }),
      ),
    ).toThrow(/S3_BUCKET/);

    expect(() =>
      validateEnvironment(
        buildValidEnvironment({
          S3_ENABLED: 'true',
          S3_ENDPOINT: 'http://minio:9000',
          S3_REGION: 'us-east-1',
          S3_BUCKET: 'bucket',
          S3_ACCESS_KEY: 'key',
        }),
      ),
    ).toThrow(/S3_SECRET_KEY/);
  });

  it('U-ENV-06: rejects invalid NODE_ENV, booleans, and non-positive/fractional integers', () => {
    expect(() =>
      validateEnvironment(buildValidEnvironment({ NODE_ENV: 'staging' })),
    ).toThrow(/NODE_ENV/);
    expect(() =>
      validateEnvironment(buildValidEnvironment({ S3_ENABLED: 'yes' })),
    ).toThrow(/S3_ENABLED/);
    expect(() =>
      validateEnvironment(buildValidEnvironment({ PORT: '-1' })),
    ).toThrow(/PORT/);
    expect(() =>
      validateEnvironment(buildValidEnvironment({ PORT: '3.5' })),
    ).toThrow(/PORT/);
    expect(() =>
      validateEnvironment(buildValidEnvironment({ MEDIA_MAX_UPLOAD_MB: '0' })),
    ).toThrow(/MEDIA_MAX_UPLOAD_MB/);
  });

  it('U-ENV-07: trims surrounding whitespace and maps blank optional strings to undefined', () => {
    const validated = validateEnvironment(
      buildValidEnvironment({
        PORT: '  3000  ',
        OPENROUTER_APP_NAME: '  fantacIA-app  ',
        OPENROUTER_APP_URL: '   ',
        OLLAMA_BASE_URL: '',
      }),
    );

    expect(validated.PORT).toBe(3000);
    expect(validated.OPENROUTER_APP_NAME).toBe('fantacIA-app');
    expect(validated.OPENROUTER_APP_URL).toBeUndefined();
    expect(validated.OLLAMA_BASE_URL).toBeUndefined();
  });

  it('U-ENV-08 [REG-SEC-05]: rejects non-canonical base64 master key, invalid JWT_ACCESS_TTL, and weak/placeholder production secrets', () => {
    expect(() =>
      validateEnvironment(buildValidEnvironment({ APP_MASTER_KEY: 'abc$' })),
    ).toThrow(/APP_MASTER_KEY/);
    expect(() =>
      validateEnvironment(
        buildValidEnvironment({ JWT_ACCESS_TTL: 'invalid_ttl' }),
      ),
    ).toThrow(/JWT_ACCESS_TTL/);

    expect(() =>
      validateEnvironment(
        buildValidEnvironment({
          NODE_ENV: 'production',
          JWT_ACCESS_SECRET: 'CHANGE_ME_placeholder_secret_with_enough_length',
        }),
      ),
    ).toThrow(/placeholder/i);

    expect(() =>
      validateEnvironment(
        buildValidEnvironment({
          NODE_ENV: 'production',
          JWT_REFRESH_SECRET: 'too-short-secret',
        }),
      ),
    ).toThrow(/at least 32 characters/);

    expect(() =>
      validateEnvironment(
        buildValidEnvironment({
          NODE_ENV: 'production',
          POSTGRES_PASSWORD: 'short',
        }),
      ),
    ).toThrow(/at least 16 characters/);
  });
});
