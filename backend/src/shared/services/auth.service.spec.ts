import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { Session } from '../entities/session.entity';
import type { User } from '../entities/user.entity';
import {
  InvalidObjectPathException,
  S3StorageDisabledException,
} from '../exceptions/media.exceptions';
import { InvalidOrExpiredSessionException } from '../exceptions/session.exceptions';
import {
  EmailAlreadyExistsException,
  InvalidCredentialsException,
} from '../exceptions/user.exceptions';
import type { SessionRepository } from '../repositories/session.repository';
import type { UserRepository } from '../repositories/user.repository';
import { AuthService } from './auth.service';
import type { StorageService } from './storage.service';

function createMockConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const values: Record<string, unknown> = {
    APP_MASTER_KEY: randomBytes(32).toString('base64'),
    JWT_ACCESS_SECRET: 'access-secret-for-unit-tests-1234567890',
    JWT_REFRESH_SECRET: 'refresh-secret-for-unit-tests-0987654321',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL_DAYS: 7,
    ...overrides,
  };

  return {
    getOrThrow: jest.fn((key: string) => {
      if (!(key in values)) {
        throw new Error(`Missing key ${key}`);
      }
      return values[key];
    }),
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

function createSampleUser(overrides: Partial<User> = {}): User {
  const now = new Date('2026-12-26T20:00:00.000Z');
  return {
    id: '8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10',
    username: 'kevin_rp',
    email: 'kevin@ejemplo.com',
    passwordHash: '$2b$10$hash',
    avatarUrl: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as User;
}

function createSampleSession(overrides: Partial<Session> = {}): Session {
  const now = new Date('2026-12-26T20:00:00.000Z');
  return {
    id: '3a1b9c8d-7e6f-4d5c-8b4a-1e2f3a4b5c6d',
    userId: '8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10',
    tokenHash: 'hashed-refresh-token',
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    createdAt: now,
    ...overrides,
  } as Session;
}

describe('AuthService and JwtAuthGuard', () => {
  describe('JwtAuthGuard', () => {
    function createExecutionContext(
      authorizationHeader?: string,
    ): { context: ExecutionContext; request: { headers: Record<string, string | undefined>; user?: unknown } } {
      const request: { headers: Record<string, string | undefined>; user?: unknown } = {
        headers: { authorization: authorizationHeader },
      };
      const context = {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => request,
        }),
      } as unknown as ExecutionContext;
      return { context, request };
    }

    it('enforces HS256 algorithm and verifies active session in database', async () => {
      const configService = createMockConfig();
      const jwtService = new JwtService({});
      const verifySpy = jest.spyOn(jwtService, 'verifyAsync');
      const token = await jwtService.signAsync(
        {
          sub: 'user-1',
          sid: 'session-1',
          username: 'hero',
          jti: 'jti-1',
        },
        {
          secret: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
          algorithm: 'HS256',
          expiresIn: 900,
        },
      );

      const sessionRepository = {
        findActiveById: jest
          .fn()
          .mockResolvedValue(
            createSampleSession({ id: 'session-1', userId: 'user-1' }),
          ),
      } as unknown as SessionRepository;
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;

      const guard = new JwtAuthGuard(
        reflector,
        jwtService,
        configService,
        sessionRepository,
      );
      const { context, request } = createExecutionContext(`Bearer ${token}`);

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(verifySpy).toHaveBeenCalledWith(token, {
        secret: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        algorithms: ['HS256'],
      });
      expect(request.user).toEqual({
        userId: 'user-1',
        sessionId: 'session-1',
        username: 'hero',
      });
    });

    it('rejects revoked or expired sessions even when JWT signature is valid', async () => {
      const configService = createMockConfig();
      const jwtService = new JwtService({});
      const token = await jwtService.signAsync(
        { sub: 'user-1', sid: 'session-revoked', username: 'hero', jti: 'jti-2' },
        {
          secret: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
          algorithm: 'HS256',
          expiresIn: 900,
        },
      );

      const sessionRepository = {
        findActiveById: jest.fn().mockResolvedValue(null),
      } as unknown as SessionRepository;
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;

      const guard = new JwtAuthGuard(
        reflector,
        jwtService,
        configService,
        sessionRepository,
      );
      const { context } = createExecutionContext(`Bearer ${token}`);

      await expect(guard.canActivate(context)).rejects.toThrow(
        InvalidOrExpiredSessionException,
      );
    });

    it('rejects tokens signed with alg none or unexpected algorithms', async () => {
      const configService = createMockConfig();
      const jwtService = new JwtService({});
      const unsignedHeader = Buffer.from(
        JSON.stringify({ alg: 'none', typ: 'JWT' }),
      ).toString('base64url');
      const unsignedPayload = Buffer.from(
        JSON.stringify({ sub: 'user-1', sid: 'session-1', username: 'hero' }),
      ).toString('base64url');
      const forgedToken = `${unsignedHeader}.${unsignedPayload}.`;

      const sessionRepository = {
        findActiveById: jest.fn(),
      } as unknown as SessionRepository;
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;

      const guard = new JwtAuthGuard(
        reflector,
        jwtService,
        configService,
        sessionRepository,
      );
      const { context } = createExecutionContext(`Bearer ${forgedToken}`);

      await expect(guard.canActivate(context)).rejects.toThrow(
        InvalidOrExpiredSessionException,
      );
    });
  });

  describe('AuthService', () => {
    function buildAuthService(overrides?: {
      userRepository?: Partial<UserRepository>;
      sessionRepository?: Partial<SessionRepository>;
      storageService?: Partial<StorageService>;
    }) {
      const configService = createMockConfig();
      const jwtService = new JwtService({});
      const aesGcmService = new AesGcmService(configService);
      const userRepository = {
        findByEmail: jest.fn().mockResolvedValue(null),
        findByUsername: jest.fn().mockResolvedValue(null),
        findById: jest.fn().mockResolvedValue(createSampleUser()),
        findByEmailWithPasswordHash: jest.fn(),
        createUser: jest.fn().mockResolvedValue(createSampleUser()),
        updateProfile: jest.fn().mockResolvedValue(createSampleUser()),
        ...overrides?.userRepository,
      } as unknown as UserRepository;
      const sessionRepository = {
        createSession: jest.fn().mockResolvedValue(createSampleSession()),
        findActiveByTokenHash: jest.fn(),
        rotateSessionToken: jest.fn().mockResolvedValue(true),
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
        aesGcmService,
        userRepository,
        sessionRepository,
        storageService,
        configService,
      };
    }

    it('emits an Access JWT without email, passwordHash, or apiKey fields', async () => {
      const passwordHash = await hash('PasswordSeguro123!', 4);
      const { authService, jwtService, configService } = buildAuthService({
        userRepository: {
          findByEmailWithPasswordHash: jest
            .fn()
            .mockResolvedValue(createSampleUser({ passwordHash })),
        },
      });

      const result = await authService.loginUser({
        email: 'kevin@ejemplo.com',
        password: 'PasswordSeguro123!',
      });

      const decoded = await jwtService.verifyAsync<Record<string, unknown>>(
        result.accessToken,
        {
          secret: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
          algorithms: ['HS256'],
        },
      );

      expect(decoded.sub).toBe('8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10');
      expect(decoded.sid).toBe('3a1b9c8d-7e6f-4d5c-8b4a-1e2f3a4b5c6d');
      expect(decoded.username).toBe('kevin_rp');
      expect(decoded).not.toHaveProperty('email');
      expect(decoded).not.toHaveProperty('passwordHash');
      expect(decoded).not.toHaveProperty('apiKey');
      expect(decoded).not.toHaveProperty('encryptedApiKey');
    });

    it('rejects concurrent refresh attempts when atomic rotation returns false', async () => {
      const { authService, sessionRepository } = buildAuthService({
        sessionRepository: {
          findActiveByTokenHash: jest
            .fn()
            .mockResolvedValue(createSampleSession()),
          rotateSessionToken: jest.fn().mockResolvedValue(false),
        },
      });

      await expect(
        authService.refreshAccessToken('raw-refresh-token-value'),
      ).rejects.toThrow(InvalidOrExpiredSessionException);
      expect(sessionRepository.rotateSessionToken).toHaveBeenCalledTimes(1);
    });

    it('maps PostgreSQL unique violation 23505 on registration to EmailAlreadyExistsException', async () => {
      const { authService } = buildAuthService({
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
        authService.registerUser({
          username: 'new_user',
          email: 'dup@ejemplo.com',
          password: 'PasswordSeguro123!',
        }),
      ).rejects.toThrow(EmailAlreadyExistsException);
    });

    it('validates internal relative avatar URL ownership and S3 enabled status', async () => {
      const userId = '8d4c1c2e-5f7a-4b1e-9a21-0c5a9b1e2f10';
      const { authService, userRepository } = buildAuthService({
        userRepository: {
          updateProfile: jest.fn().mockResolvedValue(
            createSampleUser({
              avatarUrl: `/api/media/object?path=${encodeURIComponent(`avatars/${userId}/me.webp`)}`,
            }),
          ),
        },
      });

      const updated = await authService.updateCurrentUser(userId, {
        avatarUrl: `/api/media/object?path=${encodeURIComponent(`avatars/${userId}/me.webp`)}`,
      });
      expect(updated.avatarUrl).toContain(encodeURIComponent(`avatars/${userId}/me.webp`));
      expect(userRepository.updateProfile).toHaveBeenCalled();

      await expect(
        authService.updateCurrentUser(userId, {
          avatarUrl: '/api/media/object?path=avatars%2Fother-user%2Fme.webp',
        }),
      ).rejects.toThrow(InvalidObjectPathException);

      const disabledAuth = buildAuthService({
        storageService: {
          assertEnabled: jest.fn(() => {
            throw new S3StorageDisabledException();
          }),
        },
      });
      await expect(
        disabledAuth.authService.updateCurrentUser(userId, {
          avatarUrl: `/api/media/object?path=${encodeURIComponent(`avatars/${userId}/me.webp`)}`,
        }),
      ).rejects.toThrow(S3StorageDisabledException);
    });

    it('rejects unknown email login with InvalidCredentialsException', async () => {
      const { authService } = buildAuthService({
        userRepository: {
          findByEmailWithPasswordHash: jest.fn().mockResolvedValue(null),
        },
      });

      await expect(
        authService.loginUser({
          email: 'nobody@ejemplo.com',
          password: 'WrongPassword123!',
        }),
      ).rejects.toThrow(InvalidCredentialsException);
    });
  });
});
