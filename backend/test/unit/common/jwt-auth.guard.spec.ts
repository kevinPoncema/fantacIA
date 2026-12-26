import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../../../src/common/guards/jwt-auth.guard';
import { InvalidOrExpiredSessionException } from '../../../src/shared/exceptions/session.exceptions';
import type { SessionRepository } from '../../../src/shared/repositories/session.repository';
import {
  buildSessionEntity,
  TEST_OTHER_USER_ID,
  TEST_SESSION_ID,
  TEST_USER_ID,
} from '../../fixtures/users.fixture';

const ACCESS_SECRET = 'jwt-guard-unit-test-secret-with-safe-length-1234';

function createGuardDependencies(options?: {
  isPublic?: boolean;
  activeSession?: ReturnType<typeof buildSessionEntity> | null;
}) {
  const jwtService = new JwtService({});
  const configService = {
    getOrThrow: jest.fn((key: string) => {
      if (key === 'JWT_ACCESS_SECRET') {
        return ACCESS_SECRET;
      }
      throw new Error(`Unexpected key ${key}`);
    }),
  } as unknown as ConfigService;
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(options?.isPublic ?? false),
  } as unknown as Reflector;
  const sessionRepository = {
    findActiveById: jest
      .fn()
      .mockResolvedValue(
        options?.activeSession === undefined
          ? buildSessionEntity()
          : options.activeSession,
      ),
  } as unknown as SessionRepository;

  const guard = new JwtAuthGuard(
    reflector,
    jwtService,
    configService,
    sessionRepository,
  );

  return { guard, jwtService, reflector, sessionRepository };
}

function createHttpExecutionContext(authorizationHeader?: string): {
  context: ExecutionContext;
  request: { headers: Record<string, string | undefined>; user?: unknown };
} {
  const request: {
    headers: Record<string, string | undefined>;
    user?: unknown;
  } = {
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

describe('JwtAuthGuard', () => {
  it('U-GRD-01: allows @Public() routes without checking JWT or SessionRepository', async () => {
    const { guard, jwtService, sessionRepository } = createGuardDependencies({
      isPublic: true,
    });
    const verifySpy = jest.spyOn(jwtService, 'verifyAsync');
    const { context } = createHttpExecutionContext(undefined);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verifySpy).not.toHaveBeenCalled();
    expect(sessionRepository.findActiveById).not.toHaveBeenCalled();
  });

  it('U-GRD-02: accepts valid HS256 Bearer token with active session and injects request.user', async () => {
    const { guard, jwtService } = createGuardDependencies();
    const token = await jwtService.signAsync(
      {
        sub: TEST_USER_ID,
        sid: TEST_SESSION_ID,
        username: 'kevin_rp',
        jti: 'jti-123',
      },
      { secret: ACCESS_SECRET, algorithm: 'HS256', expiresIn: 900 },
    );
    const { context, request } = createHttpExecutionContext(`Bearer ${token}`);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({
      userId: TEST_USER_ID,
      sessionId: TEST_SESSION_ID,
      username: 'kevin_rp',
    });
  });

  it('U-GRD-03: rejects missing, non-Bearer, or blank Authorization headers', async () => {
    const { guard } = createGuardDependencies();

    for (const header of [undefined, 'Basic dXNlcjpwYXNz', 'Bearer   ']) {
      const { context } = createHttpExecutionContext(header);
      await expect(guard.canActivate(context)).rejects.toThrow(
        InvalidOrExpiredSessionException,
      );
    }
  });

  it('U-GRD-04: rejects expired, badly signed, or incomplete JWT payloads', async () => {
    const { guard, jwtService } = createGuardDependencies();

    const wrongSecretToken = await jwtService.signAsync(
      { sub: TEST_USER_ID, sid: TEST_SESSION_ID, username: 'kevin_rp' },
      { secret: 'wrong-secret', algorithm: 'HS256', expiresIn: 900 },
    );
    const expiredToken = await jwtService.signAsync(
      { sub: TEST_USER_ID, sid: TEST_SESSION_ID, username: 'kevin_rp' },
      { secret: ACCESS_SECRET, algorithm: 'HS256', expiresIn: -10 },
    );
    const incompletePayloadToken = await jwtService.signAsync(
      { sub: TEST_USER_ID },
      { secret: ACCESS_SECRET, algorithm: 'HS256', expiresIn: 900 },
    );

    for (const token of [wrongSecretToken, expiredToken, incompletePayloadToken]) {
      const { context } = createHttpExecutionContext(`Bearer ${token}`);
      await expect(guard.canActivate(context)).rejects.toThrow(
        InvalidOrExpiredSessionException,
      );
    }
  });

  it('U-GRD-05: rejects revoked/expired sessions or sessions belonging to a different user', async () => {
    const { guard: revokedGuard, jwtService } = createGuardDependencies({
      activeSession: null,
    });
    const token = await jwtService.signAsync(
      {
        sub: TEST_USER_ID,
        sid: TEST_SESSION_ID,
        username: 'kevin_rp',
        jti: 'jti-1',
      },
      { secret: ACCESS_SECRET, algorithm: 'HS256', expiresIn: 900 },
    );

    await expect(
      revokedGuard.canActivate(createHttpExecutionContext(`Bearer ${token}`).context),
    ).rejects.toThrow(InvalidOrExpiredSessionException);

    const { guard: foreignUserGuard } = createGuardDependencies({
      activeSession: buildSessionEntity({ userId: TEST_OTHER_USER_ID }),
    });
    await expect(
      foreignUserGuard.canActivate(
        createHttpExecutionContext(`Bearer ${token}`).context,
      ),
    ).rejects.toThrow(InvalidOrExpiredSessionException);
  });

  it('U-GRD-06 [REG-SEC-03]: rejects alg=none and HS512 tokens and passes algorithms: [HS256] to verifyAsync', async () => {
    const { guard, jwtService } = createGuardDependencies();
    const verifySpy = jest.spyOn(jwtService, 'verifyAsync');

    const hs512Token = await jwtService.signAsync(
      { sub: TEST_USER_ID, sid: TEST_SESSION_ID, username: 'kevin_rp' },
      { secret: ACCESS_SECRET, algorithm: 'HS512', expiresIn: 900 },
    );
    await expect(
      guard.canActivate(createHttpExecutionContext(`Bearer ${hs512Token}`).context),
    ).rejects.toThrow(InvalidOrExpiredSessionException);
    expect(verifySpy).toHaveBeenCalledWith(hs512Token, {
      secret: ACCESS_SECRET,
      algorithms: ['HS256'],
    });

    const unsignedHeader = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
    ).toString('base64url');
    const unsignedPayload = Buffer.from(
      JSON.stringify({
        sub: TEST_USER_ID,
        sid: TEST_SESSION_ID,
        username: 'kevin_rp',
      }),
    ).toString('base64url');
    const algNoneToken = `${unsignedHeader}.${unsignedPayload}.`;

    await expect(
      guard.canActivate(
        createHttpExecutionContext(`Bearer ${algNoneToken}`).context,
      ),
    ).rejects.toThrow(InvalidOrExpiredSessionException);
  });
});
