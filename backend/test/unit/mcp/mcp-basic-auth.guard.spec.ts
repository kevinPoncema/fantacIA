import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  McpBasicAuthRequiredException,
  McpDisabledException,
  McpInvalidOriginException,
} from '../../../src/mcp/exceptions/mcp.exceptions';
import {
  McpBasicAuthGuard,
  type McpAuthenticatedRequest,
} from '../../../src/mcp/guards/mcp-basic-auth.guard';
import { InvalidCredentialsException } from '../../../src/shared/exceptions/user.exceptions';
import { AuthService } from '../../../src/shared/services/auth.service';

interface GuardHarness {
  guard: McpBasicAuthGuard;
  authService: { verifyBasicCredentials: jest.Mock };
}

function createGuardHarness(
  configOverrides: Record<string, unknown> = {},
): GuardHarness {
  const configValues: Record<string, unknown> = {
    MCP_ENABLED: true,
    NODE_ENV: 'development',
    ...configOverrides,
  };
  const configService = {
    get: <T>(key: string, defaultValue?: T): T =>
      (configValues[key] === undefined ? defaultValue : configValues[key]) as T,
  } as unknown as ConfigService;

  const authService = {
    verifyBasicCredentials: jest.fn(),
  };

  return {
    guard: new McpBasicAuthGuard(
      configService,
      authService as unknown as AuthService,
    ),
    authService,
  };
}

function createMockContext(headers: Record<string, string | undefined>) {
  const request = { headers } as McpAuthenticatedRequest;
  const setHeader = jest.fn();
  const response = { setHeader };

  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;

  return { context, request, setHeader };
}

function encodeBasic(rawValue: string): string {
  return `Basic ${Buffer.from(rawValue, 'utf8').toString('base64')}`;
}

describe('McpBasicAuthGuard', () => {
  it('rejects requests when MCP_ENABLED=false', async () => {
    const { guard } = createGuardHarness({ MCP_ENABLED: false });
    const { context } = createMockContext({});

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      McpDisabledException,
    );
  });

  it('rejects missing or non-Basic Authorization headers with WWW-Authenticate challenge', async () => {
    const { guard } = createGuardHarness();

    const missing = createMockContext({});
    await expect(guard.canActivate(missing.context)).rejects.toBeInstanceOf(
      McpBasicAuthRequiredException,
    );
    expect(missing.setHeader).toHaveBeenCalledWith(
      'WWW-Authenticate',
      expect.stringContaining('Basic realm='),
    );

    const bearer = createMockContext({
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
    });
    await expect(guard.canActivate(bearer.context)).rejects.toBeInstanceOf(
      McpBasicAuthRequiredException,
    );
    expect(bearer.setHeader).toHaveBeenCalledWith(
      'WWW-Authenticate',
      expect.stringContaining('Basic realm='),
    );
  });

  it('rejects malformed Basic credentials', async () => {
    const { guard } = createGuardHarness();

    for (const invalidHeader of [
      encodeBasic('missing-colon'),
      encodeBasic(':only-password'),
      encodeBasic('user-only:'),
      'Basic !!!invalid-base64!!!',
    ]) {
      const mock = createMockContext({ authorization: invalidHeader });
      await expect(guard.canActivate(mock.context)).rejects.toBeInstanceOf(
        McpBasicAuthRequiredException,
      );
      expect(mock.setHeader).toHaveBeenCalledWith(
        'WWW-Authenticate',
        expect.stringContaining('Basic realm='),
      );
    }
  });

  it('accepts valid credentials including passwords containing colons', async () => {
    const { guard, authService } = createGuardHarness();
    authService.verifyBasicCredentials.mockResolvedValue({
      userId: 'user-123',
      username: 'kevin_rp',
    });

    const mock = createMockContext({
      authorization: encodeBasic('kevin@example.com:pa:ss:word!'),
    });

    await expect(guard.canActivate(mock.context)).resolves.toBe(true);
    expect(authService.verifyBasicCredentials).toHaveBeenCalledWith(
      'kevin@example.com',
      'pa:ss:word!',
    );
    expect(mock.request.mcpUser).toEqual({
      userId: 'user-123',
      username: 'kevin_rp',
    });
  });

  it('sets WWW-Authenticate header when AuthService rejects invalid credentials', async () => {
    const { guard, authService } = createGuardHarness();
    authService.verifyBasicCredentials.mockRejectedValue(
      new InvalidCredentialsException(),
    );

    const mock = createMockContext({
      authorization: encodeBasic('kevin@example.com:wrong'),
    });

    await expect(guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      InvalidCredentialsException,
    );
    expect(mock.setHeader).toHaveBeenCalledWith(
      'WWW-Authenticate',
      expect.stringContaining('Basic realm='),
    );
  });

  it('enforces Origin allowlist when Origin header is present', async () => {
    const { guard, authService } = createGuardHarness({
      MCP_ALLOWED_ORIGINS: 'https://mcp.example.com',
    });
    authService.verifyBasicCredentials.mockResolvedValue({
      userId: 'user-123',
      username: 'kevin_rp',
    });

    const blocked = createMockContext({
      origin: 'https://evil.example.com',
      authorization: encodeBasic('kevin:secret'),
    });
    await expect(guard.canActivate(blocked.context)).rejects.toBeInstanceOf(
      McpInvalidOriginException,
    );

    const allowed = createMockContext({
      origin: 'https://mcp.example.com/',
      authorization: encodeBasic('kevin:secret'),
    });
    await expect(guard.canActivate(allowed.context)).resolves.toBe(true);

    const noOrigin = createMockContext({
      authorization: encodeBasic('kevin:secret'),
    });
    await expect(guard.canActivate(noOrigin.context)).resolves.toBe(true);
  });

  it('rejects any Origin header in production when MCP_ALLOWED_ORIGINS is unset', async () => {
    const { guard } = createGuardHarness({
      NODE_ENV: 'production',
      MCP_ALLOWED_ORIGINS: undefined,
    });

    const withOrigin = createMockContext({
      origin: 'http://localhost:8080',
      authorization: encodeBasic('kevin:secret'),
    });
    await expect(guard.canActivate(withOrigin.context)).rejects.toBeInstanceOf(
      McpInvalidOriginException,
    );
  });
});
