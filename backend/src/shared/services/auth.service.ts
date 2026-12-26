import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import type {
  AccessTokenPayload,
  AuthenticatedUser,
} from '../../common/types/authenticated-user.types';
import type { LoginDto, RegisterDto, UpdateProfileDto } from '../dto/auth.dto';
import { Session } from '../entities/session.entity';
import { User } from '../entities/user.entity';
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

const BCRYPT_SALT_ROUNDS = 12;
const REFRESH_TOKEN_BYTE_LENGTH = 48;
const SECONDS_PER_DAY = 86_400;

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
  private readonly accessTokenTtlSeconds: number;
  private readonly refreshTokenTtlDays: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly aesGcmService: AesGcmService,
    private readonly userRepository: UserRepository,
    private readonly sessionRepository: SessionRepository,
  ) {
    this.jwtAccessSecret = this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.accessTokenTtlSeconds = this.parseDurationToSeconds(
      this.configService.getOrThrow<string>('JWT_ACCESS_TTL'),
    );
    this.refreshTokenTtlDays = this.configService.getOrThrow<number>(
      'JWT_REFRESH_TTL_DAYS',
    );
  }

  async registerUser(dto: RegisterDto): Promise<AuthTokenResult> {
    const normalizedEmail = this.normalizeEmail(dto.email);
    const trimmedUsername = dto.username.trim();

    await this.assertEmailIsAvailable(normalizedEmail);
    await this.assertUsernameIsAvailable(trimmedUsername);

    const passwordHash = await hash(dto.password, BCRYPT_SALT_ROUNDS);
    const createdUser = await this.userRepository.createUser({
      username: trimmedUsername,
      email: normalizedEmail,
      passwordHash,
    });

    return this.issueSessionAndTokens(createdUser);
  }

  async loginUser(dto: LoginDto): Promise<AuthTokenResult> {
    const normalizedEmail = this.normalizeEmail(dto.email);
    const matchedUser =
      await this.userRepository.findByEmailWithPasswordHash(normalizedEmail);

    await this.assertValidCredentials(matchedUser, dto.password);

    return this.issueSessionAndTokens(matchedUser as User);
  }

  async refreshAccessToken(
    rawRefreshToken: string | undefined,
  ): Promise<RefreshedTokenResult> {
    if (!rawRefreshToken || rawRefreshToken.trim().length === 0) {
      throw new InvalidOrExpiredSessionException();
    }

    const tokenHash = this.aesGcmService.hashOpaqueToken(rawRefreshToken.trim());
    const activeSession = await this.sessionRepository.findActiveByTokenHash(
      tokenHash,
      new Date(),
    );
    if (!activeSession) {
      throw new InvalidOrExpiredSessionException();
    }

    const sessionOwner = await this.userRepository.findById(activeSession.userId);
    if (!sessionOwner) {
      throw new InvalidOrExpiredSessionException();
    }

    const rotatedRefreshToken = this.generateOpaqueRefreshToken();
    const rotatedTokenHash =
      this.aesGcmService.hashOpaqueToken(rotatedRefreshToken);
    const nextExpiresAt = this.computeRefreshTokenExpiryDate();

    await this.sessionRepository.rotateSessionToken(
      activeSession.id,
      rotatedTokenHash,
      nextExpiresAt,
    );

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

    const updatedUser = await this.userRepository.updateProfile(userId, {
      username: trimmedUsername,
      avatarUrl: dto.avatarUrl,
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

  private async issueSessionAndTokens(user: User): Promise<AuthTokenResult> {
    const rawRefreshToken = this.generateOpaqueRefreshToken();
    const refreshTokenHash = this.aesGcmService.hashOpaqueToken(rawRefreshToken);
    const expiresAt = this.computeRefreshTokenExpiryDate();

    const createdSession = await this.sessionRepository.createSession({
      userId: user.id,
      tokenHash: refreshTokenHash,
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

  private async assertValidCredentials(
    matchedUser: User | null,
    plainPassword: string,
  ): Promise<void> {
    if (!matchedUser) {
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
    const match = /^(\d+)([smhd])$/.exec(rawDuration.trim());
    if (!match) {
      return 900;
    }

    const amount = Number(match[1]);
    const unit = match[2];
    switch (unit) {
      case 's':
        return amount;
      case 'm':
        return amount * 60;
      case 'h':
        return amount * 3_600;
      case 'd':
        return amount * SECONDS_PER_DAY;
      default:
        return 900;
    }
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
      createdAt: sessionRecord.createdAt.toISOString(),
      expiresAt: sessionRecord.expiresAt.toISOString(),
      revokedAt: sessionRecord.revokedAt
        ? sessionRecord.revokedAt.toISOString()
        : null,
    };
  }
}
