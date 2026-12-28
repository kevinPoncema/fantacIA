import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { extractPostgresErrorInfo } from '../../common/helpers/pg-error.helper';
import type {
  AccessTokenPayload,
  AuthenticatedUser,
} from '../../common/types/authenticated-user.types';
import type { LoginDto, RegisterDto, UpdateProfileDto } from '../dto/auth.dto';
import { Session } from '../entities/session.entity';
import { User } from '../entities/user.entity';
import { InvalidObjectPathException } from '../exceptions/media.exceptions';
import {
  InvalidOrExpiredSessionException,
  SessionNotFoundException,
} from '../exceptions/session.exceptions';
import {
  EmailAlreadyExistsException,
  InvalidCredentialsException,
  UsernameAlreadyExistsException,
  UserNotFoundException,
} from '../exceptions/user.exceptions';
import { SessionRepository } from '../repositories/session.repository';
import { UserRepository } from '../repositories/user.repository';
import { StorageService } from './storage.service';

const BCRYPT_SALT_ROUNDS = 12;
const REFRESH_TOKEN_BYTE_LENGTH = 48;
const SECONDS_PER_DAY = 86_400;
const INTERNAL_MEDIA_URL_PREFIX = '/api/media/object?path=';
const DUMMY_BCRYPT_HASH =
  '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewY5GyYIwS5k2Y.e';

export interface PublicUserView {
  id: string;
  username: string;
  email: string;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionView {
  id: string;
  isCurrent: boolean;
  deviceLabel: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface AuthTokenResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  refreshToken: string;
  refreshTokenMaxAgeMs: number;
  user: PublicUserView;
}

export interface RefreshedTokenResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  refreshToken: string;
  refreshTokenMaxAgeMs: number;
}

@Injectable()
export class AuthService {
  private readonly jwtAccessSecret: string;
  private readonly jwtRefreshSecret: string;
  private readonly accessTokenTtlSeconds: number;
  private readonly refreshTokenTtlDays: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly aesGcmService: AesGcmService,
    private readonly userRepository: UserRepository,
    private readonly sessionRepository: SessionRepository,
    private readonly storageService: StorageService,
  ) {
    this.jwtAccessSecret =
      this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.jwtRefreshSecret =
      this.configService.getOrThrow<string>('JWT_REFRESH_SECRET');
    this.accessTokenTtlSeconds = this.parseDurationToSeconds(
      this.configService.getOrThrow<string>('JWT_ACCESS_TTL'),
    );
    this.refreshTokenTtlDays = this.configService.getOrThrow<number>(
      'JWT_REFRESH_TTL_DAYS',
    );
  }

  async registerUser(
    dto: RegisterDto,
    deviceLabel: string | null = null,
  ): Promise<AuthTokenResult> {
    const normalizedEmail = this.normalizeEmail(dto.email);
    const trimmedUsername = dto.username.trim();

    await this.assertEmailIsAvailable(normalizedEmail);
    await this.assertUsernameIsAvailable(trimmedUsername);

    const passwordHash = await hash(dto.password, BCRYPT_SALT_ROUNDS);
    const createdUser = await this.createUserHandlingConflict({
      username: trimmedUsername,
      email: normalizedEmail,
      passwordHash,
    });

    return this.issueSessionAndTokens(createdUser, deviceLabel);
  }

  async loginUser(
    dto: LoginDto,
    deviceLabel: string | null = null,
  ): Promise<AuthTokenResult> {
    const normalizedEmail = this.normalizeEmail(dto.email);
    const matchedUser =
      await this.userRepository.findByEmailWithPasswordHash(normalizedEmail);

    await this.assertValidCredentials(matchedUser, dto.password);

    return this.issueSessionAndTokens(matchedUser as User, deviceLabel);
  }

  async verifyBasicCredentials(
    rawIdentifier: string,
    plainPassword: string,
  ): Promise<{ userId: string; username: string }> {
    const trimmedIdentifier = rawIdentifier.trim();
    const matchedUser = await this.findUserByIdentifierWithPasswordHash(
      trimmedIdentifier,
    );

    await this.assertValidCredentials(matchedUser, plainPassword);

    const verifiedUser = matchedUser as User;
    return {
      userId: verifiedUser.id,
      username: verifiedUser.username,
    };
  }

  async refreshAccessToken(
    rawRefreshToken: string | undefined,
  ): Promise<RefreshedTokenResult> {
    if (!rawRefreshToken || rawRefreshToken.trim().length === 0) {
      throw new InvalidOrExpiredSessionException();
    }

    const currentDate = new Date();
    const tokenHash = this.hashRefreshToken(rawRefreshToken.trim());
    const activeSession = await this.sessionRepository.findActiveByTokenHash(
      tokenHash,
      currentDate,
    );
    if (!activeSession) {
      throw new InvalidOrExpiredSessionException();
    }

    const sessionOwner = await this.userRepository.findById(activeSession.userId);
    if (!sessionOwner) {
      throw new InvalidOrExpiredSessionException();
    }

    const rotatedRefreshToken = this.generateOpaqueRefreshToken();
    const rotatedTokenHash = this.hashRefreshToken(rotatedRefreshToken);
    const nextExpiresAt = this.computeRefreshTokenExpiryDate();

    const wasRotated = await this.sessionRepository.rotateSessionToken(
      activeSession.id,
      tokenHash,
      rotatedTokenHash,
      nextExpiresAt,
      currentDate,
    );
    if (!wasRotated) {
      throw new InvalidOrExpiredSessionException();
    }

    const accessToken = await this.signAccessToken(sessionOwner, activeSession.id);

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresInSeconds: this.accessTokenTtlSeconds,
      refreshToken: rotatedRefreshToken,
      refreshTokenMaxAgeMs: this.getRefreshTokenMaxAgeMs(),
    };
  }

  async logoutSession(currentUser: AuthenticatedUser): Promise<void> {
    await this.sessionRepository.revokeByIdForUser(
      currentUser.sessionId,
      currentUser.userId,
    );
  }

  async getCurrentUser(userId: string): Promise<PublicUserView> {
    const foundUser = await this.userRepository.findById(userId);
    if (!foundUser) {
      throw new UserNotFoundException();
    }
    return this.toPublicUserView(foundUser);
  }

  async updateCurrentUser(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<PublicUserView> {
    const existingUser = await this.userRepository.findById(userId);
    if (!existingUser) {
      throw new UserNotFoundException();
    }

    const trimmedUsername = dto.username?.trim();
    if (trimmedUsername && trimmedUsername !== existingUser.username) {
      await this.assertUsernameIsAvailable(trimmedUsername);
    }

    const sanitizedAvatarUrl = this.validateAndNormalizeAvatarUrl(
      userId,
      dto.avatarUrl,
    );

    const updatedUser = await this.updateProfileHandlingConflict(userId, {
      username: trimmedUsername,
      avatarUrl: sanitizedAvatarUrl,
    });
    if (!updatedUser) {
      throw new UserNotFoundException();
    }

    return this.toPublicUserView(updatedUser);
  }

  async listActiveSessions(
    currentUser: AuthenticatedUser,
  ): Promise<{ items: SessionView[] }> {
    const activeSessions = await this.sessionRepository.findActiveByUserId(
      currentUser.userId,
      new Date(),
    );

    return {
      items: activeSessions.map((sessionRecord) =>
        this.toSessionView(sessionRecord, currentUser.sessionId),
      ),
    };
  }

  async revokeUserSession(
    currentUser: AuthenticatedUser,
    targetSessionId: string,
  ): Promise<void> {
    const ownedSession = await this.sessionRepository.findOwnedById(
      targetSessionId,
      currentUser.userId,
    );
    if (!ownedSession) {
      throw new SessionNotFoundException();
    }

    await this.sessionRepository.revokeByIdForUser(
      targetSessionId,
      currentUser.userId,
    );
  }

  private async issueSessionAndTokens(
    user: User,
    deviceLabel: string | null = null,
  ): Promise<AuthTokenResult> {
    const rawRefreshToken = this.generateOpaqueRefreshToken();
    const refreshTokenHash = this.hashRefreshToken(rawRefreshToken);
    const expiresAt = this.computeRefreshTokenExpiryDate();

    const createdSession = await this.sessionRepository.createSession({
      userId: user.id,
      tokenHash: refreshTokenHash,
      deviceLabel,
      expiresAt,
    });
    const accessToken = await this.signAccessToken(user, createdSession.id);

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresInSeconds: this.accessTokenTtlSeconds,
      refreshToken: rawRefreshToken,
      refreshTokenMaxAgeMs: this.getRefreshTokenMaxAgeMs(),
      user: this.toPublicUserView(user),
    };
  }

  private async createUserHandlingConflict(input: {
    username: string;
    email: string;
    passwordHash: string;
  }): Promise<User> {
    try {
      return await this.userRepository.createUser(input);
    } catch (caughtError: unknown) {
      const pgError = extractPostgresErrorInfo(caughtError);
      if (pgError?.code === '23505') {
        const errorContext = `${pgError.constraint} ${pgError.detail}`.toLowerCase();
        if (errorContext.includes('email')) {
          throw new EmailAlreadyExistsException();
        }
        throw new UsernameAlreadyExistsException();
      }
      throw caughtError;
    }
  }

  private async updateProfileHandlingConflict(
    userId: string,
    input: { username?: string; avatarUrl?: string | null },
  ): Promise<User | null> {
    try {
      return await this.userRepository.updateProfile(userId, input);
    } catch (caughtError: unknown) {
      const pgError = extractPostgresErrorInfo(caughtError);
      if (pgError?.code === '23505') {
        throw new UsernameAlreadyExistsException();
      }
      throw caughtError;
    }
  }

  private validateAndNormalizeAvatarUrl(
    userId: string,
    rawAvatarUrl: string | null | undefined,
  ): string | null | undefined {
    if (rawAvatarUrl === undefined || rawAvatarUrl === null) {
      return rawAvatarUrl;
    }

    const trimmedUrl = rawAvatarUrl.trim();
    if (!trimmedUrl.startsWith(INTERNAL_MEDIA_URL_PREFIX)) {
      return trimmedUrl;
    }

    this.storageService.assertEnabled();
    const parsedUrl = new URL(trimmedUrl, 'http://localhost');
    const rawObjectPath = parsedUrl.searchParams.get('path') ?? '';
    const safeObjectPath = this.storageService.validateObjectPath(rawObjectPath);

    if (!safeObjectPath.startsWith(`avatars/${userId}/`)) {
      throw new InvalidObjectPathException();
    }

    return `/api/media/object?path=${encodeURIComponent(safeObjectPath)}`;
  }

  private async assertEmailIsAvailable(normalizedEmail: string): Promise<void> {
    const existingUser = await this.userRepository.findByEmail(normalizedEmail);
    if (existingUser) {
      throw new EmailAlreadyExistsException();
    }
  }

  private async assertUsernameIsAvailable(username: string): Promise<void> {
    const existingUser = await this.userRepository.findByUsername(username);
    if (existingUser) {
      throw new UsernameAlreadyExistsException();
    }
  }

  private findUserByIdentifierWithPasswordHash(
    trimmedIdentifier: string,
  ): Promise<User | null> {
    if (trimmedIdentifier.length === 0) {
      return Promise.resolve(null);
    }
    if (trimmedIdentifier.includes('@')) {
      return this.userRepository.findByEmailWithPasswordHash(
        this.normalizeEmail(trimmedIdentifier),
      );
    }
    return this.userRepository.findByUsernameWithPasswordHash(
      trimmedIdentifier,
    );
  }

  private async assertValidCredentials(
    matchedUser: User | null,
    plainPassword: string,
  ): Promise<void> {
    if (!matchedUser) {
      // Mitiga enumeración de usuarios por diferencia de tiempo de respuesta.
      await compare(plainPassword, DUMMY_BCRYPT_HASH);
      throw new InvalidCredentialsException();
    }

    const isPasswordValid = await compare(plainPassword, matchedUser.passwordHash);
    if (!isPasswordValid) {
      throw new InvalidCredentialsException();
    }
  }

  private signAccessToken(user: User, sessionId: string): Promise<string> {
    const tokenPayload: AccessTokenPayload = {
      sub: user.id,
      sid: sessionId,
      username: user.username,
      jti: randomUUID(),
    };

    return this.jwtService.signAsync(tokenPayload, {
      secret: this.jwtAccessSecret,
      algorithm: 'HS256',
      expiresIn: this.accessTokenTtlSeconds,
    });
  }

  private hashRefreshToken(rawRefreshToken: string): string {
    return this.aesGcmService.hashOpaqueTokenWithSecret(
      rawRefreshToken,
      this.jwtRefreshSecret,
    );
  }

  private generateOpaqueRefreshToken(): string {
    return randomBytes(REFRESH_TOKEN_BYTE_LENGTH).toString('base64url');
  }

  private computeRefreshTokenExpiryDate(): Date {
    return new Date(Date.now() + this.getRefreshTokenMaxAgeMs());
  }

  private getRefreshTokenMaxAgeMs(): number {
    return this.refreshTokenTtlDays * SECONDS_PER_DAY * 1_000;
  }

  private normalizeEmail(rawEmail: string): string {
    return rawEmail.trim().toLowerCase();
  }

  private parseDurationToSeconds(rawDuration: string): number {
    const match = /^([1-9]\d*)([smhd])$/.exec(rawDuration.trim());
    if (!match) {
      throw new InvalidOrExpiredSessionException();
    }

    const amount = Number(match[1]);
    const unit = match[2];
    const multipliers: Readonly<Record<string, number>> = {
      s: 1,
      m: 60,
      h: 3_600,
      d: SECONDS_PER_DAY,
    };
    return amount * multipliers[unit];
  }

  private toPublicUserView(user: User): PublicUserView {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }

  private toSessionView(
    sessionRecord: Session,
    currentSessionId: string,
  ): SessionView {
    return {
      id: sessionRecord.id,
      isCurrent: sessionRecord.id === currentSessionId,
      deviceLabel: sessionRecord.deviceLabel ?? null,
      createdAt: sessionRecord.createdAt.toISOString(),
      expiresAt: sessionRecord.expiresAt.toISOString(),
      revokedAt: sessionRecord.revokedAt
        ? sessionRecord.revokedAt.toISOString()
        : null,
    };
  }
}
