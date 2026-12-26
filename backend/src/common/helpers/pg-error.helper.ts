export interface PostgresErrorInfo {
  code: string;
  constraint: string;
  detail: string;
}

export function extractPostgresErrorInfo(
  caughtError: unknown,
): PostgresErrorInfo | null {
  if (typeof caughtError !== 'object' || caughtError === null) {
    return null;
  }

  const candidate = caughtError as {
    code?: unknown;
    constraint?: unknown;
    detail?: unknown;
    driverError?: {
      code?: unknown;
      constraint?: unknown;
      detail?: unknown;
    };
  };

  const source = candidate.driverError ?? candidate;
  if (typeof source.code !== 'string') {
    return null;
  }

  return {
    code: source.code,
    constraint: typeof source.constraint === 'string' ? source.constraint : '',
    detail: typeof source.detail === 'string' ? source.detail : '',
  };
}

export function isPostgresUniqueViolation(caughtError: unknown): boolean {
  return extractPostgresErrorInfo(caughtError)?.code === '23505';
}
