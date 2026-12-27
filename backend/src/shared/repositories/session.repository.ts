import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { Session } from '../entities/session.entity';

export interface CreateSessionInput {
  userId: string;
  tokenHash: string;
  deviceLabel?: string | null;
  expiresAt: Date;
}

@Injectable()
export class SessionRepository {
  constructor(
    @InjectRepository(Session)
    private readonly ormRepository: Repository<Session>,
  ) {}

  async createSession(input: CreateSessionInput): Promise<Session> {
    const newSession = this.ormRepository.create({
      userId: input.userId,
      tokenHash: input.tokenHash,
      deviceLabel: input.deviceLabel ?? null,
      expiresAt: input.expiresAt,
      revokedAt: null,
    });
    const savedSession = await this.ormRepository.save(newSession);
    return (await this.findById(savedSession.id)) as Session;
  }

  findById(sessionId: string): Promise<Session | null> {
    return this.ormRepository.findOne({ where: { id: sessionId } });
  }

  findActiveById(sessionId: string, currentDate: Date): Promise<Session | null> {
    return this.ormRepository.findOne({
      where: {
        id: sessionId,
        revokedAt: IsNull(),
        expiresAt: MoreThan(currentDate),
      },
    });
  }

  findActiveByTokenHash(
    tokenHash: string,
    currentDate: Date,
  ): Promise<Session | null> {
    return this.ormRepository
      .createQueryBuilder('session')
      .where('session.tokenHash = :tokenHash', { tokenHash })
      .andWhere('session.revokedAt IS NULL')
      .andWhere('session.expiresAt > :currentDate', { currentDate })
      .getOne();
  }

  findActiveByUserId(userId: string, currentDate: Date): Promise<Session[]> {
    return this.ormRepository.find({
      where: {
        userId,
        revokedAt: IsNull(),
        expiresAt: MoreThan(currentDate),
      },
      order: { createdAt: 'DESC' },
    });
  }

  async rotateSessionToken(
    sessionId: string,
    currentTokenHash: string,
    nextTokenHash: string,
    nextExpiresAt: Date,
    currentDate: Date,
  ): Promise<boolean> {
    const updateResult = await this.ormRepository
      .createQueryBuilder()
      .update(Session)
      .set({ tokenHash: nextTokenHash, expiresAt: nextExpiresAt })
      .where('id = :sessionId', { sessionId })
      .andWhere('token_hash = :currentTokenHash', { currentTokenHash })
      .andWhere('revoked_at IS NULL')
      .andWhere('expires_at > :currentDate', { currentDate })
      .execute();

    return (updateResult.affected ?? 0) === 1;
  }

  async revokeByIdForUser(sessionId: string, userId: string): Promise<boolean> {
    const updateResult = await this.ormRepository.update(
      { id: sessionId, userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return (updateResult.affected ?? 0) > 0;
  }

  async findOwnedById(sessionId: string, userId: string): Promise<Session | null> {
    return this.ormRepository.findOne({
      where: { id: sessionId, userId },
    });
  }
}
