import type { Session } from '../../src/shared/entities/session.entity';
import type { User } from '../../src/shared/entities/user.entity';

export const TEST_USER_ID = '8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10';
export const TEST_OTHER_USER_ID = '9e5d2d3f-6a8b-4c2f-8b32-1d6b0c2f3a21';
export const TEST_SESSION_ID = '3a1b9c8d-7e6f-4d5c-8b4a-1e2f3a4b5c6d';

export function buildUserEntity(overrides: Partial<User> = {}): User {
  const timestamp = new Date('2026-12-26T20:00:00.000Z');
  return {
    id: TEST_USER_ID,
    username: 'kevin_rp',
    email: 'kevin@ejemplo.com',
    passwordHash: '$2b$10$mockedhashvalueforunittests',
    avatarUrl: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  } as User;
}

export function buildSessionEntity(overrides: Partial<Session> = {}): Session {
  const timestamp = new Date('2026-12-26T20:00:00.000Z');
  return {
    id: TEST_SESSION_ID,
    userId: TEST_USER_ID,
    tokenHash: 'hashed-refresh-token-fixture',
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
    revokedAt: null,
    createdAt: timestamp,
    ...overrides,
  } as Session;
}
