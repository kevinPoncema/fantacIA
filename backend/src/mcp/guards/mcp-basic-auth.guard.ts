import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { InvalidCredentialsException } from '../../shared/exceptions/user.exceptions';
import { AuthService } from '../../shared/services/auth.service';
import {
  McpBasicAuthRequiredException,
  McpDisabledException,
  McpInvalidOriginException,
} from '../exceptions/mcp.exceptions';
import type { McpAuthenticatedUser } from '../tools/mcp-tool-registrar.interface';

export interface McpAuthenticatedRequest extends Request {
  mcpUser?: McpAuthenticatedUser;
}

const BASIC_AUTH_REALM_HEADER = 'Basic realm="fantacIA MCP", charset="UTF-8"';
const DEFAULT_DEV_ALLOWED_ORIGINS: readonly string[] = [
  'http://localhost:8080',
  'http://localhost:5173',
  'http://127.0.0.1:8080',
  'http://127.0.0.1:5173',
];

@Injectable()
export class McpBasicAuthGuard implements CanActivate {
  private readonly isMcpEnabled: boolean;
  private readonly allowedOrigins: ReadonlySet<string>;

  constructor(
    private readonly configService: ConfigService,
    private readonly authService: AuthService,
  ) {
    this.isMcpEnabled = this.configService.get<boolean>('MCP_ENABLED', true);
    this.allowedOrigins = this.resolveAllowedOrigins();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.isMcpEnabled) {
      throw new McpDisabledException();
    }

    const httpContext = context.switchToHttp();
    const request = httpContext.getRequest<McpAuthenticatedRequest>();
    const response = httpContext.getResponse<Response>();

    this.assertAllowedOrigin(request);

    const credentials = this.extractBasicCredentials(request, response);
    const verifiedUser = await this.verifyCredentialsOrChallenge(
      credentials.identifier,
      credentials.password,
      response,
    );

    request.mcpUser = verifiedUser;
    return true;
  }

  private resolveAllowedOrigins(): ReadonlySet<string> {
    const rawAllowedOrigins = this.configService.get<string | undefined>(
      'MCP_ALLOWED_ORIGINS',
    );
    if (rawAllowedOrigins && rawAllowedOrigins.trim().length > 0) {
      const normalizedOrigins = rawAllowedOrigins
        .split(',')
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter((origin) => origin.length > 0);
      return new Set(normalizedOrigins);
    }

    const nodeEnv = this.configService.get<string>('NODE_ENV', 'development');
    if (nodeEnv === 'production') {
      return new Set();
    }
    return new Set(DEFAULT_DEV_ALLOWED_ORIGINS);
  }

  private assertAllowedOrigin(request: Request): void {
    const rawOrigin = request.headers.origin;
    if (typeof rawOrigin !== 'string' || rawOrigin.trim().length === 0) {
      return;
    }

    const normalizedOrigin = rawOrigin.trim().replace(/\/+$/, '');
    if (!this.allowedOrigins.has(normalizedOrigin)) {
      throw new McpInvalidOriginException();
    }
  }

  private extractBasicCredentials(
    request: Request,
    response: Response,
  ): { identifier: string; password: string } {
    const authorizationHeader = request.headers.authorization;
    if (typeof authorizationHeader !== 'string') {
      response.setHeader('WWW-Authenticate', BASIC_AUTH_REALM_HEADER);
      throw new McpBasicAuthRequiredException();
    }

    const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(
      authorizationHeader.trim(),
    );
    if (!match) {
      response.setHeader('WWW-Authenticate', BASIC_AUTH_REALM_HEADER);
      throw new McpBasicAuthRequiredException();
    }

    const decodedCredentials = this.decodeBase64Utf8(match[1], response);
    const separatorIndex = decodedCredentials.indexOf(':');
    if (separatorIndex <= 0) {
      response.setHeader('WWW-Authenticate', BASIC_AUTH_REALM_HEADER);
      throw new McpBasicAuthRequiredException();
    }

    const identifier = decodedCredentials.slice(0, separatorIndex).trim();
    const password = decodedCredentials.slice(separatorIndex + 1);
    if (identifier.length === 0 || password.length === 0) {
      response.setHeader('WWW-Authenticate', BASIC_AUTH_REALM_HEADER);
      throw new McpBasicAuthRequiredException();
    }

    return { identifier, password };
  }

  private decodeBase64Utf8(
    encodedValue: string,
    response: Response,
  ): string {
    const decodedBytes = Buffer.from(encodedValue, 'base64');
    if (decodedBytes.length === 0) {
      response.setHeader('WWW-Authenticate', BASIC_AUTH_REALM_HEADER);
      throw new McpBasicAuthRequiredException();
    }
    return decodedBytes.toString('utf8');
  }

  private async verifyCredentialsOrChallenge(
    identifier: string,
    password: string,
    response: Response,
  ): Promise<McpAuthenticatedUser> {
    try {
      return await this.authService.verifyBasicCredentials(
        identifier,
        password,
      );
    } catch (caughtError: unknown) {
      if (caughtError instanceof InvalidCredentialsException) {
        response.setHeader('WWW-Authenticate', BASIC_AUTH_REALM_HEADER);
      }
      throw caughtError;
    }
  }
}
