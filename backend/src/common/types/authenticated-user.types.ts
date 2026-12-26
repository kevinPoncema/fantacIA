export interface AccessTokenPayload {
  sub: string;
  sid: string;
  username: string;
  jti: string;
  iat?: number;
  exp?: number;
}

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  username: string;
}
