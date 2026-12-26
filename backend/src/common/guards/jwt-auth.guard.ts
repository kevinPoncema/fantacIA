import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { InvalidOrExpiredSessionException } from '../../shared/exceptions/session.exceptions';
import { SessionRepository } from '../../shared/repositories/session.repository';
import { IS_PUBLIC_ROUTE_KEY } from '../decorators/public.decorator';
import type {
  AccessTokenPayload,
  AuthenticatedUser,
} from '../types/authenticated-user.types';

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly sessionRepository: SessionRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublicRoute = this.reflector.getAllAndOverride<boolean>(
      IS_PUBLIC_ROUTE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublicRoute) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const accessToken = this.extractBearerToken(request);
    const verifiedPayload = await this.verifyAccessToken(accessToken);
    await this.assertSessionIsActive(verifiedPayload.sid, verifiedPayload.sub);

    request.user = {
      userId: verifiedPayload.sub,
      sessionId: verifiedPayload.sid,
      username: verifiedPayload.username,
    };

    return true;
  }

  private extractBearerToken(request: Request): string {
    const authorizationHeader = request.headers.authorization;
    if (typeof authorizationHeader !== 'string') {
      throw new InvalidOrExpiredSessionException();
    }

    const [scheme, rawToken] = authorizationHeader.split(' ');
    if (scheme !== 'Bearer' || !rawToken || rawToken.trim().length === 0) {
      throw new InvalidOrExpiredSessionException();
    }

    return rawToken.trim();
  }

  private async verifyAccessToken(
    accessToken: string,
  ): Promise<AccessTokenPayload> {
    try {
      const secret = this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
      const verifiedPayload = await this.jwtService.verifyAsync<AccessTokenPayload>(
        accessToken,
        { secret, algorithms: ['HS256'] },
      );

      if (
        typeof verifiedPayload.sub !== 'string' ||
        typeof verifiedPayload.sid !== 'string' ||
        typeof verifiedPayload.username !== 'string'
      ) {
        throw new InvalidOrExpiredSessionException();
      }

      return verifiedPayload;
    } catch {
      throw new InvalidOrExpiredSessionException();
    }
  }

  private async assertSessionIsActive(
    sessionId: string,
    userId: string,
  ): Promise<void> {
    const activeSession = await this.sessionRepository.findActiveById(
      sessionId,
      new Date(),
    );

    if (!activeSession || activeSession.userId !== userId) {
      throw new InvalidOrExpiredSessionException();
    }
  }
}
