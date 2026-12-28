export type NodeEnvironment = 'development' | 'production' | 'test';

export interface ValidatedEnvironment {
  NODE_ENV: NodeEnvironment;
  PORT: number;
  POSTGRES_USER: string;
  POSTGRES_PASSWORD: string;
  POSTGRES_DB: string;
  DB_HOST: string;
  DB_PORT: number;
  DB_SYNC: boolean;
  JWT_ACCESS_SECRET: string;
  JWT_ACCESS_TTL: string;
  JWT_REFRESH_SECRET: string;
  JWT_REFRESH_TTL_DAYS: number;
  APP_MASTER_KEY: string;
  DICE_ROLL_SIGNING_SECRET: string;
  OLLAMA_BASE_URL?: string;
  OPENROUTER_APP_URL?: string;
  OPENROUTER_APP_NAME?: string;
  S3_ENABLED: boolean;
  S3_ENDPOINT?: string;
  S3_REGION?: string;
  S3_BUCKET?: string;
  S3_ACCESS_KEY?: string;
  S3_SECRET_KEY?: string;
  S3_FORCE_PATH_STYLE: boolean;
  MEDIA_MAX_UPLOAD_MB: number;
  MCP_ENABLED: boolean;
  MCP_ALLOWED_ORIGINS?: string;
}

const VALID_NODE_ENVIRONMENTS: readonly NodeEnvironment[] = [
  'development',
  'production',
  'test',
];

const CANONICAL_BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;
const POSITIVE_DURATION_REGEX = /^[1-9]\d*[smhd]$/;
const PRODUCTION_MIN_SECRET_LENGTH = 32;
const PRODUCTION_MIN_DB_PASSWORD_LENGTH = 16;

function readRequiredString(
  rawEnvironment: Record<string, unknown>,
  variableName: string,
): string {
  const rawValue = rawEnvironment[variableName];
  if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${variableName}`);
  }
  return rawValue.trim();
}

function readOptionalString(
  rawEnvironment: Record<string, unknown>,
  variableName: string,
): string | undefined {
  const rawValue = rawEnvironment[variableName];
  if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
    return undefined;
  }
  return rawValue.trim();
}

function readBoolean(
  rawEnvironment: Record<string, unknown>,
  variableName: string,
  defaultValue?: boolean,
): boolean {
  const rawValue = rawEnvironment[variableName];
  if (rawValue === undefined || rawValue === '') {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    throw new Error(
      `Missing required boolean environment variable: ${variableName}`,
    );
  }
  if (rawValue === true || rawValue === 'true') {
    return true;
  }
  if (rawValue === false || rawValue === 'false') {
    return false;
  }
  throw new Error(
    `Invalid boolean environment variable ${variableName}: expected "true" or "false"`,
  );
}

function readPositiveInteger(
  rawEnvironment: Record<string, unknown>,
  variableName: string,
  defaultValue?: number,
): number {
  const rawValue = rawEnvironment[variableName];
  if (rawValue === undefined || rawValue === '') {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    throw new Error(
      `Missing required numeric environment variable: ${variableName}`,
    );
  }
  const parsedNumber = Number(rawValue);
  if (!Number.isInteger(parsedNumber) || parsedNumber <= 0) {
    throw new Error(
      `Invalid numeric environment variable ${variableName}: expected a positive integer`,
    );
  }
  return parsedNumber;
}

function validateMasterKey(encodedMasterKey: string): void {
  const isCanonicalBase64 =
    encodedMasterKey.length % 4 === 0 &&
    CANONICAL_BASE64_REGEX.test(encodedMasterKey);
  const decodedBytes = Buffer.from(encodedMasterKey, 'base64');
  if (
    !isCanonicalBase64 ||
    decodedBytes.length !== 32 ||
    decodedBytes.toString('base64') !== encodedMasterKey
  ) {
    throw new Error(
      'APP_MASTER_KEY must be canonical base64 decoding to exactly 32 bytes (256 bits) for AES-256-GCM',
    );
  }
}

function validateJwtAccessTtl(rawDuration: string): void {
  if (!POSITIVE_DURATION_REGEX.test(rawDuration)) {
    throw new Error(
      'JWT_ACCESS_TTL must match positive duration format (e.g. 15m, 900s, 1h)',
    );
  }
}

function validateDistinctSecrets(
  masterKey: string,
  jwtAccessSecret: string,
  jwtRefreshSecret: string,
  diceRollSigningSecret: string,
): void {
  const secretEntries = new Set([
    masterKey,
    jwtAccessSecret,
    jwtRefreshSecret,
    diceRollSigningSecret,
  ]);
  if (secretEntries.size !== 4) {
    throw new Error(
      'APP_MASTER_KEY, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, and DICE_ROLL_SIGNING_SECRET must all be distinct',
    );
  }
}

function assertProductionSecretStrength(
  variableName: string,
  secretValue: string,
  minLength: number,
): void {
  if (secretValue.toUpperCase().startsWith('CHANGE_ME')) {
    throw new Error(
      `Insecure placeholder secret detected for ${variableName} in production`,
    );
  }
  if (secretValue.length < minLength) {
    throw new Error(
      `${variableName} must be at least ${minLength} characters in production`,
    );
  }
}

function validateProductionSecrets(
  nodeEnv: NodeEnvironment,
  secrets: {
    jwtAccessSecret: string;
    jwtRefreshSecret: string;
    diceRollSigningSecret: string;
    postgresPassword: string;
  },
): void {
  if (nodeEnv !== 'production') {
    return;
  }

  assertProductionSecretStrength(
    'JWT_ACCESS_SECRET',
    secrets.jwtAccessSecret,
    PRODUCTION_MIN_SECRET_LENGTH,
  );
  assertProductionSecretStrength(
    'JWT_REFRESH_SECRET',
    secrets.jwtRefreshSecret,
    PRODUCTION_MIN_SECRET_LENGTH,
  );
  assertProductionSecretStrength(
    'DICE_ROLL_SIGNING_SECRET',
    secrets.diceRollSigningSecret,
    PRODUCTION_MIN_SECRET_LENGTH,
  );
  assertProductionSecretStrength(
    'POSTGRES_PASSWORD',
    secrets.postgresPassword,
    PRODUCTION_MIN_DB_PASSWORD_LENGTH,
  );
}

export function validateEnvironment(
  rawEnvironment: Record<string, unknown>,
): ValidatedEnvironment {
  const rawNodeEnv =
    readOptionalString(rawEnvironment, 'NODE_ENV') ?? 'development';
  if (!VALID_NODE_ENVIRONMENTS.includes(rawNodeEnv as NodeEnvironment)) {
    throw new Error(
      `Invalid NODE_ENV: expected one of ${VALID_NODE_ENVIRONMENTS.join(', ')}`,
    );
  }
  const nodeEnv = rawNodeEnv as NodeEnvironment;

  const postgresPassword = readRequiredString(
    rawEnvironment,
    'POSTGRES_PASSWORD',
  );
  const jwtAccessSecret = readRequiredString(
    rawEnvironment,
    'JWT_ACCESS_SECRET',
  );
  const jwtAccessTtl = readRequiredString(rawEnvironment, 'JWT_ACCESS_TTL');
  const jwtRefreshSecret = readRequiredString(
    rawEnvironment,
    'JWT_REFRESH_SECRET',
  );
  const masterKey = readRequiredString(rawEnvironment, 'APP_MASTER_KEY');
  const diceRollSigningSecret = readRequiredString(
    rawEnvironment,
    'DICE_ROLL_SIGNING_SECRET',
  );

  validateMasterKey(masterKey);
  validateJwtAccessTtl(jwtAccessTtl);
  validateDistinctSecrets(
    masterKey,
    jwtAccessSecret,
    jwtRefreshSecret,
    diceRollSigningSecret,
  );
  validateProductionSecrets(nodeEnv, {
    jwtAccessSecret,
    jwtRefreshSecret,
    diceRollSigningSecret,
    postgresPassword,
  });

  const isS3Enabled = readBoolean(rawEnvironment, 'S3_ENABLED');
  const s3Endpoint = isS3Enabled
    ? readRequiredString(rawEnvironment, 'S3_ENDPOINT')
    : readOptionalString(rawEnvironment, 'S3_ENDPOINT');
  const s3Region = isS3Enabled
    ? readRequiredString(rawEnvironment, 'S3_REGION')
    : readOptionalString(rawEnvironment, 'S3_REGION');
  const s3Bucket = isS3Enabled
    ? readRequiredString(rawEnvironment, 'S3_BUCKET')
    : readOptionalString(rawEnvironment, 'S3_BUCKET');
  const s3AccessKey = isS3Enabled
    ? readRequiredString(rawEnvironment, 'S3_ACCESS_KEY')
    : readOptionalString(rawEnvironment, 'S3_ACCESS_KEY');
  const s3SecretKey = isS3Enabled
    ? readRequiredString(rawEnvironment, 'S3_SECRET_KEY')
    : readOptionalString(rawEnvironment, 'S3_SECRET_KEY');
  const isS3ForcePathStyle = readBoolean(
    rawEnvironment,
    'S3_FORCE_PATH_STYLE',
    true,
  );

  return {
    NODE_ENV: nodeEnv,
    PORT: readPositiveInteger(rawEnvironment, 'PORT', 3000),
    POSTGRES_USER: readRequiredString(rawEnvironment, 'POSTGRES_USER'),
    POSTGRES_PASSWORD: postgresPassword,
    POSTGRES_DB: readRequiredString(rawEnvironment, 'POSTGRES_DB'),
    DB_HOST: readRequiredString(rawEnvironment, 'DB_HOST'),
    DB_PORT: readPositiveInteger(rawEnvironment, 'DB_PORT', 5432),
    DB_SYNC: readBoolean(rawEnvironment, 'DB_SYNC', false),
    JWT_ACCESS_SECRET: jwtAccessSecret,
    JWT_ACCESS_TTL: jwtAccessTtl,
    JWT_REFRESH_SECRET: jwtRefreshSecret,
    JWT_REFRESH_TTL_DAYS: readPositiveInteger(
      rawEnvironment,
      'JWT_REFRESH_TTL_DAYS',
      7,
    ),
    APP_MASTER_KEY: masterKey,
    DICE_ROLL_SIGNING_SECRET: diceRollSigningSecret,
    OLLAMA_BASE_URL: readOptionalString(rawEnvironment, 'OLLAMA_BASE_URL'),
    OPENROUTER_APP_URL: readOptionalString(rawEnvironment, 'OPENROUTER_APP_URL'),
    OPENROUTER_APP_NAME: readOptionalString(
      rawEnvironment,
      'OPENROUTER_APP_NAME',
    ),
    S3_ENABLED: isS3Enabled,
    S3_ENDPOINT: s3Endpoint,
    S3_REGION: s3Region,
    S3_BUCKET: s3Bucket,
    S3_ACCESS_KEY: s3AccessKey,
    S3_SECRET_KEY: s3SecretKey,
    S3_FORCE_PATH_STYLE: isS3ForcePathStyle,
    MEDIA_MAX_UPLOAD_MB: readPositiveInteger(
      rawEnvironment,
      'MEDIA_MAX_UPLOAD_MB',
      5,
    ),
    MCP_ENABLED: readBoolean(rawEnvironment, 'MCP_ENABLED', true),
    MCP_ALLOWED_ORIGINS: readOptionalString(
      rawEnvironment,
      'MCP_ALLOWED_ORIGINS',
    ),
  };
}
