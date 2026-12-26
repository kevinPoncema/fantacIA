import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { AesGcmService } from '../../../src/common/crypto/aes-gcm.service';

jest.mock('bcryptjs', () => {
  const actual = jest.requireActual<typeof import('bcryptjs')>('bcryptjs');
  return {
    ...actual,
    compare: jest.fn(actual.compare),
  };
});

const mockedBcryptCompare = compare as unknown as jest.Mock;
import {
  InvalidObjectPathException,
  S3StorageDisabledException,
} from '../../../src/shared/exceptions/media.exceptions';
import {
  InvalidOrExpiredSessionException,
  SessionNotFoundException,
} from '../../../src/shared/exceptions/session.exceptions';
import {
  EmailAlreadyExistsException,
  InvalidCredentialsException,
  UsernameAlreadyExistsException,
} from '../../../src/shared/exceptions/user.exceptions';
import type { SessionRepository } from '../../../src/shared/repositories/session.repository';
import type { UserRepository } from '../../../src/shared/repositories/user.repository';
import { AuthService } from '../../../src/shared/services/auth.service';
import type { StorageService } from '../../../src/shared/services/storage.service';
import {
  buildSessionEntity,
  buildUserEntity,
  TEST_SESSION_ID,
  TEST_USER_ID,
} from '../../fixtures/users.fixture';
import { assertNoSensitiveFields } from '../../helpers/sensitive-fields.helper';

function createConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const values: Record<string, unknown> = {
    APP_MASTER_KEY: randomBytes(32).toString('base64'),
    JWT_ACCESS_SECRET: 'access-secret-for-auth-unit-tests-12345678',
    JWT_REFRESH_SECRET: 'refresh-secret-for-auth-unit-tests-87654321',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL_DAYS: 7,
    ...overrides,
  };
  return {
    getOrThrow: jest.fn((key: string) => values[key]),
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

describe('AuthService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  function buildAuthService(overrides?: {
    userRepository?: Partial<UserRepository>;
    sessionRepository?: Partial<SessionRepository>;
    storageService?: Partial<StorageService>;
  }) {
    const configService = createConfig();
    const jwtService = new JwtService({});
    const aesGcmService = new AesGcmService(configService);

    const userRepository = {
      findByEmail: jest.fn().mockResolvedValue(null),
      findByUsername: jest.fn().mockResolvedValue(null),
      findById: jest.fn().mockResolvedValue(buildUserEntity()),
      findByEmailWithPasswordHash: jest.fn(),
      createUser: jest.fn(async (input: { username: string; email: string; passwordHash: string }) =>
        buildUserEntity({
          username: input.username,
          email: input.email,
          passwordHash: input.passwordHash,
        }),
      ),
      updateProfile: jest.fn().mockResolvedValue(buildUserEntity()),
      ...overrides?.userRepository,
    } as unknown as UserRepository;

    const sessionRepository = {
      createSession: jest.fn().mockResolvedValue(buildSessionEntity()),
      findActiveByTokenHash: jest.fn(),
      rotateSessionToken: jest.fn().mockResolvedValue(true),
      findActiveByUserId: jest.fn().mockResolvedValue([buildSessionEntity()]),
      findOwnedById: jest.fn().mockResolvedValue(buildSessionEntity()),
      revokeByIdForUser: jest.fn().mockResolvedValue(undefined),
      ...overrides?.sessionRepository,
    } as unknown as SessionRepository;

    const storageService = {
      assertEnabled: jest.fn(),
      validateObjectPath: jest.fn((raw: string) => raw),
      ...overrides?.storageService,
    } as unknown as StorageService;

    const authService = new AuthService(
      configService,
      jwtService,
      aesGcmService,
      userRepository,
      sessionRepository,
      storageService,
    );

    return {
      authService,
      jwtService,
      configService,
      userRepository,
      sessionRepository,
      storageService,
    };
  }

  it('U-AUT-01: registers user normalizing email to lowercase, hashes password with bcrypt, and signs clean JWT', async () => {
    const { authService, jwtService, configService, userRepository } =
      buildAuthService();

    const result = await authService.registerUser({
      username: '  kevin_rp  ',
      email: '  USER@Test.COM  ',
      password: 'PasswordSeguro123!',
    });

    const createCall = (userRepository.createUser as jest.Mock).mock.calls[0][0] as {
      email: string;
      username: string;
      passwordHash: string;
    };
    expect(createCall.email).toBe('user@test.com');
    expect(createCall.username).toBe('kevin_rp');
    expect(createCall.passwordHash).toMatch(/^\$2[ab]\$/);
    expect(createCall.passwordHash).not.toBe('PasswordSeguro123!');

    assertNoSensitiveFields(result.user, ['PasswordSeguro123!']);

    const decoded = await jwtService.verifyAsync<Record<string, unknown>>(
      result.accessToken,
      {
        secret: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        algorithms: ['HS256'],
      },
    );
    expect(decoded.sub).toBe(TEST_USER_ID);
    expect(decoded.sid).toBe(TEST_SESSION_ID);
    expect(decoded.username).toBe('kevin_rp');
    expect(decoded).not.toHaveProperty('email');
    expect(decoded).not.toHaveProperty('passwordHash');
    expect(decoded).not.toHaveProperty('apiKey');
    expect(decoded).not.toHaveProperty('encryptedApiKey');
  });

  it('U-AUT-02: logs in valid user issuing HS256 accessToken, opaque refreshToken, and public user view', async () => {
    const passwordHash = await hash('PasswordSeguro123!', 4);
    const { authService } = buildAuthService({
      userRepository: {
        findByEmailWithPasswordHash: jest
          .fn()
          .mockResolvedValue(buildUserEntity({ passwordHash })),
      },
    });

    const result = await authService.loginUser({
      email: 'KEVIN@ejemplo.com',
      password: 'PasswordSeguro123!',
    });

    expect(result.tokenType).toBe('Bearer');
    expect(result.expiresInSeconds).toBe(900);
    expect(result.refreshToken.length).toBeGreaterThan(20);
    assertNoSensitiveFields(result.user);
  });

  it('U-AUT-03: rotates refresh token in SessionRepository and returns fresh accessToken and refreshToken', async () => {
    const { authService, sessionRepository } = buildAuthService({
      sessionRepository: {
        findActiveByTokenHash: jest.fn().mockResolvedValue(buildSessionEntity()),
        rotateSessionToken: jest.fn().mockResolvedValue(true),
      },
    });

    const refreshed = await authService.refreshAccessToken('raw-refresh-token');

    expect(sessionRepository.rotateSessionToken).toHaveBeenCalledTimes(1);
    expect(refreshed.accessToken).toBeTruthy();
    expect(refreshed.refreshToken).not.toBe('raw-refresh-token');
  });

  it('U-AUT-04: revokes current session on logoutSession and owned target session on revokeUserSession', async () => {
    const { authService, sessionRepository } = buildAuthService();
    const currentUser = {
      userId: TEST_USER_ID,
      sessionId: TEST_SESSION_ID,
      username: 'kevin_rp',
    };

    await authService.logoutSession(currentUser);
    expect(sessionRepository.revokeByIdForUser).toHaveBeenCalledWith(
      TEST_SESSION_ID,
      TEST_USER_ID,
    );

    await authService.revokeUserSession(currentUser, TEST_SESSION_ID);
    expect(sessionRepository.revokeByIdForUser).toHaveBeenCalledTimes(2);
  });

  it('U-AUT-05: rejects duplicate email or username with 409 domain exceptions (including DB 23505 race)', async () => {
    const emailDup = buildAuthService({
      userRepository: { findByEmail: jest.fn().mockResolvedValue(buildUserEntity()) },
    });
    await expect(
      emailDup.authService.registerUser({
        username: 'other',
        email: 'kevin@ejemplo.com',
        password: 'PasswordSeguro123!',
      }),
    ).rejects.toThrow(EmailAlreadyExistsException);

    const usernameDup = buildAuthService({
      userRepository: {
        findByUsername: jest.fn().mockResolvedValue(buildUserEntity()),
      },
    });
    await expect(
      usernameDup.authService.registerUser({
        username: 'kevin_rp',
        email: 'other@ejemplo.com',
        password: 'PasswordSeguro123!',
      }),
    ).rejects.toThrow(UsernameAlreadyExistsException);

    const raceDup = buildAuthService({
      userRepository: {
        createUser: jest.fn().mockRejectedValue({
          driverError: {
            code: '23505',
            constraint: 'UQ_users_email',
            detail: 'Key (email)=(dup@ejemplo.com) already exists.',
          },
        }),
      },
    });
    await expect(
      raceDup.authService.registerUser({
        username: 'new_user',
        email: 'dup@ejemplo.com',
        password: 'PasswordSeguro123!',
      }),
    ).rejects.toThrow(EmailAlreadyExistsException);
  });

  it('U-AUT-06 [REG-SEC-07]: runs dummy bcrypt compare when user is missing and throws InvalidCredentialsException on mismatch', async () => {
    mockedBcryptCompare.mockClear();
    const missingUser = buildAuthService({
      userRepository: {
        findByEmailWithPasswordHash: jest.fn().mockResolvedValue(null),
      },
    });

    await expect(
      missingUser.authService.loginUser({
        email: 'nobody@ejemplo.com',
        password: 'WrongPassword123!',
      }),
    ).rejects.toThrow(InvalidCredentialsException);
    expect(mockedBcryptCompare).toHaveBeenCalledTimes(1);

    const validHash = await hash('CorrectPassword123!', 4);
    const wrongPass = buildAuthService({
      userRepository: {
        findByEmailWithPasswordHash: jest
          .fn()
          .mockResolvedValue(buildUserEntity({ passwordHash: validHash })),
      },
    });
    await expect(
      wrongPass.authService.loginUser({
        email: 'kevin@ejemplo.com',
        password: 'WrongPassword123!',
      }),
    ).rejects.toThrow(InvalidCredentialsException);
  });

  it('U-AUT-07: rejects missing, blank, or revoked/unknown refresh cookies with InvalidOrExpiredSessionException', async () => {
    const { authService } = buildAuthService({
      sessionRepository: {
        findActiveByTokenHash: jest.fn().mockResolvedValue(null),
      },
    });

    await expect(authService.refreshAccessToken(undefined)).rejects.toThrow(
      InvalidOrExpiredSessionException,
    );
    await expect(authService.refreshAccessToken('   ')).rejects.toThrow(
      InvalidOrExpiredSessionException,
    );
    await expect(authService.refreshAccessToken('revoked-token')).rejects.toThrow(
      InvalidOrExpiredSessionException,
    );
  });

  it('U-AUT-08: throws SessionNotFoundException when revoking an unowned or missing session', async () => {
    const { authService } = buildAuthService({
      sessionRepository: { findOwnedById: jest.fn().mockResolvedValue(null) },
    });

    await expect(
      authService.revokeUserSession(
        {
          userId: TEST_USER_ID,
          sessionId: TEST_SESSION_ID,
          username: 'kevin_rp',
        },
        'missing-session-id',
      ),
    ).rejects.toThrow(SessionNotFoundException);
  });

  it('U-AUT-09 [REG-SEC-03]: rejects concurrent refresh when atomic rotateSessionToken returns false and validates internal avatar URLs', async () => {
    const { authService } = buildAuthService({
      sessionRepository: {
        findActiveByTokenHash: jest.fn().mockResolvedValue(buildSessionEntity()),
        rotateSessionToken: jest.fn().mockResolvedValue(false),
      },
    });

    await expect(authService.refreshAccessToken('race-token')).rejects.toThrow(
      InvalidOrExpiredSessionException,
    );

    const avatarService = buildAuthService({
      userRepository: {
        updateProfile: jest.fn().mockResolvedValue(
          buildUserEntity({
            avatarUrl: `/api/media/object?path=${encodeURIComponent(`avatars/${TEST_USER_ID}/me.webp`)}`,
          }),
        ),
      },
    });
    const updated = await avatarService.authService.updateCurrentUser(
      TEST_USER_ID,
      {
        avatarUrl: `/api/media/object?path=${encodeURIComponent(`avatars/${TEST_USER_ID}/me.webp`)}`,
      },
    );
    expect(updated.avatarUrl).toContain(
      encodeURIComponent(`avatars/${TEST_USER_ID}/me.webp`),
    );

    await expect(
      avatarService.authService.updateCurrentUser(TEST_USER_ID, {
        avatarUrl: '/api/media/object?path=avatars%2Fother-user%2Fme.webp',
      }),
    ).rejects.toThrow(InvalidObjectPathException);

    const s3Disabled = buildAuthService({
      storageService: {
        assertEnabled: jest.fn(() => {
          throw new S3StorageDisabledException();
        }),
      },
    });
    await expect(
      s3Disabled.authService.updateCurrentUser(TEST_USER_ID, {
        avatarUrl: `/api/media/object?path=${encodeURIComponent(`avatars/${TEST_USER_ID}/me.webp`)}`,
      }),
    ).rejects.toThrow(S3StorageDisabledException);
  });
});
