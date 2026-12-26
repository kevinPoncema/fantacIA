import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from '../guards/jwt-auth.guard';
import { InvalidOrExpiredSessionException } from '../../shared/exceptions/session.exceptions';
import type { AuthenticatedUser } from '../types/authenticated-user.types';

export const CurrentUser = createParamDecorator(
  (_unused: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new InvalidOrExpiredSessionException();
    }
    return request.user;
  },
);
