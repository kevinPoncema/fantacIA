const FORBIDDEN_SENSITIVE_KEYS = new Set<string>([
  'apiKey',
  'api_key',
  'encryptedApiKey',
  'encrypted_api_key',
  'passwordHash',
  'password_hash',
  'tokenHash',
  'token_hash',
  'Authorization',
  'authorization',
]);

function scanObjectForSensitiveFields(
  candidate: unknown,
  currentPath: string,
  violations: string[],
  forbiddenValues: string[],
): void {
  if (candidate === null || candidate === undefined) {
    return;
  }

  if (typeof candidate === 'string') {
    for (const secretValue of forbiddenValues) {
      if (secretValue.length > 0 && candidate.includes(secretValue)) {
        violations.push(`Found forbidden secret value at ${currentPath}`);
      }
    }
    return;
  }

  if (Array.isArray(candidate)) {
    candidate.forEach((entry, index) => {
      scanObjectForSensitiveFields(
        entry,
        `${currentPath}[${index}]`,
        violations,
        forbiddenValues,
      );
    });
    return;
  }

  if (typeof candidate === 'object') {
    for (const [key, value] of Object.entries(
      candidate as Record<string, unknown>,
    )) {
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      if (FORBIDDEN_SENSITIVE_KEYS.has(key)) {
        violations.push(`Found forbidden sensitive field "${nextPath}"`);
      }
      scanObjectForSensitiveFields(value, nextPath, violations, forbiddenValues);
    }
  }
}

export function assertNoSensitiveFields(
  payload: unknown,
  forbiddenValues: string[] = [],
): void {
  const violations: string[] = [];
  scanObjectForSensitiveFields(payload, '$', violations, forbiddenValues);
  expect(violations).toEqual([]);
}
