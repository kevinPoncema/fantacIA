import {
  extractPostgresErrorInfo,
  isPostgresUniqueViolation,
} from '../../../src/common/helpers/pg-error.helper';

describe('pg-error.helper', () => {
  it('U-CMN-02: detects PostgreSQL unique violation 23505 cleanly without false positives', () => {
    const typeOrmUniqueError = {
      driverError: {
        code: '23505',
        constraint: 'UQ_users_email',
        detail: 'Key (email)=(test@ejemplo.com) already exists.',
      },
    };
    expect(isPostgresUniqueViolation(typeOrmUniqueError)).toBe(true);
    expect(extractPostgresErrorInfo(typeOrmUniqueError)).toEqual({
      code: '23505',
      constraint: 'UQ_users_email',
      detail: 'Key (email)=(test@ejemplo.com) already exists.',
    });

    expect(isPostgresUniqueViolation({ code: '23505' })).toBe(true);
    expect(isPostgresUniqueViolation({ driverError: { code: '23503' } })).toBe(
      false,
    );
    expect(isPostgresUniqueViolation(null)).toBe(false);
    expect(isPostgresUniqueViolation(new Error('generic'))).toBe(false);
  });
});
