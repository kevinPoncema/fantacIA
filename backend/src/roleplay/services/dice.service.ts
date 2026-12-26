import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  DiceBiasMode,
  DiceOutcome,
  MessageDiceRollEvent,
} from '../../shared/entities/domain.types';
import { InvalidRollTokenException } from '../exceptions/dice-roll.exceptions';

const ROLL_COUNT_BY_BIAS_MODE: Readonly<Record<DiceBiasMode, number>> = {
  fair: 1,
  favorable: 2,
  epic: 3,
};

const ROLL_TOKEN_TTL_MS = 5 * 60 * 1_000;

interface SignedRollTokenPayload {
  jti: string;
  chatId: string;
  userId: string;
  diceRoll: MessageDiceRollEvent;
  expiresAtMs: number;
}

export interface DiceRollInput {
  chatId: string;
  userId: string;
  sides: number;
  modifier: number;
  difficulty: number | null;
  biasMode: DiceBiasMode;
  reason: string | null;
}

export interface SignedDiceRollResult {
  diceRoll: MessageDiceRollEvent;
  rollToken: string;
  expiresAt: string;
}

@Injectable()
export class DiceService {
  private readonly signingSecret: string;
  private readonly consumedTokenExpiryByJti = new Map<string, number>();

  constructor(private readonly configService: ConfigService) {
    this.signingSecret = this.configService.getOrThrow<string>(
      'DICE_ROLL_SIGNING_SECRET',
    );
  }

  rollDice(input: DiceRollInput): SignedDiceRollResult {
    const rollCount = ROLL_COUNT_BY_BIAS_MODE[input.biasMode];
    const rawRolls = Array.from({ length: rollCount }, () =>
      randomInt(1, input.sides + 1),
    );
    const chosenRoll = Math.max(...rawRolls);
    const total = chosenRoll + input.modifier;
    const outcome = this.interpretOutcome(
      input.sides,
      total,
      input.difficulty,
    );

    const diceRoll: MessageDiceRollEvent = {
      sides: input.sides,
      rawRolls,
      chosenRoll,
      modifier: input.modifier,
      total,
      difficulty: input.difficulty,
      biasMode: input.biasMode,
      outcome,
      reason: input.reason,
    };

    const expiresAtMs = Date.now() + ROLL_TOKEN_TTL_MS;
    const rollToken = this.signTokenPayload({
      jti: randomUUID(),
      chatId: input.chatId,
      userId: input.userId,
      diceRoll,
      expiresAtMs,
    });

    return {
      diceRoll,
      rollToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  consumeRollToken(
    rawToken: string,
    expectedChatId: string,
    expectedUserId: string,
  ): MessageDiceRollEvent {
    const nowMs = Date.now();
    this.pruneExpiredConsumedTokens(nowMs);

    const { payloadBase64, signatureBase64 } = this.splitRollToken(rawToken);
    this.assertValidSignature(payloadBase64, signatureBase64);

    const payload = this.parseTokenPayload(payloadBase64);
    this.assertTokenMatchesContext(payload, expectedChatId, expectedUserId, nowMs);
    this.markTokenAsConsumed(payload.jti, payload.expiresAtMs);

    return payload.diceRoll;
  }

  verifyRollToken(
    rawToken: string,
    expectedChatId: string,
    expectedUserId: string,
  ): MessageDiceRollEvent {
    return this.consumeRollToken(rawToken, expectedChatId, expectedUserId);
  }

  private interpretOutcome(
    sides: number,
    total: number,
    difficulty: number | null,
  ): DiceOutcome {
    if (difficulty !== null) {
      if (total >= difficulty) {
        return 'success';
      }
      return total >= difficulty - 2 ? 'partial_success' : 'failure';
    }

    const rollRatio = Math.min(1, Math.max(0, total / sides));
    if (rollRatio >= 0.65) {
      return 'success';
    }
    return rollRatio >= 0.35 ? 'partial_success' : 'failure';
  }

  private signTokenPayload(payload: SignedRollTokenPayload): string {
    const payloadBase64 = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    const signatureBase64 = this.computeHmacSignature(payloadBase64);
    return `${payloadBase64}.${signatureBase64}`;
  }

  private computeHmacSignature(payloadBase64: string): string {
    return createHmac('sha256', this.signingSecret)
      .update(payloadBase64, 'utf8')
      .digest('base64url');
  }

  private splitRollToken(rawToken: string): {
    payloadBase64: string;
    signatureBase64: string;
  } {
    const parts = rawToken.trim().split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new InvalidRollTokenException();
    }
    return { payloadBase64: parts[0], signatureBase64: parts[1] };
  }

  private assertValidSignature(
    payloadBase64: string,
    providedSignatureBase64: string,
  ): void {
    const expectedBuffer = Buffer.from(
      this.computeHmacSignature(payloadBase64),
      'utf8',
    );
    const providedBuffer = Buffer.from(providedSignatureBase64, 'utf8');

    const matchesLength = expectedBuffer.length === providedBuffer.length;
    if (!matchesLength || !timingSafeEqual(expectedBuffer, providedBuffer)) {
      throw new InvalidRollTokenException();
    }
  }

  private parseTokenPayload(payloadBase64: string): SignedRollTokenPayload {
    try {
      const decodedText = Buffer.from(payloadBase64, 'base64url').toString(
        'utf8',
      );
      return JSON.parse(decodedText) as SignedRollTokenPayload;
    } catch {
      throw new InvalidRollTokenException();
    }
  }

  private assertTokenMatchesContext(
    payload: SignedRollTokenPayload,
    expectedChatId: string,
    expectedUserId: string,
    nowMs: number,
  ): void {
    const hasValidJti =
      typeof payload.jti === 'string' && payload.jti.trim().length > 0;
    const isExpired =
      typeof payload.expiresAtMs !== 'number' || nowMs > payload.expiresAtMs;
    const isWrongOwner =
      payload.chatId !== expectedChatId || payload.userId !== expectedUserId;

    if (!hasValidJti || isExpired || isWrongOwner || !payload.diceRoll) {
      throw new InvalidRollTokenException();
    }
  }

  private pruneExpiredConsumedTokens(nowMs: number): void {
    for (const [tokenId, expiresAtMs] of this.consumedTokenExpiryByJti) {
      if (expiresAtMs <= nowMs) {
        this.consumedTokenExpiryByJti.delete(tokenId);
      }
    }
  }

  private markTokenAsConsumed(jti: string, expiresAtMs: number): void {
    if (this.consumedTokenExpiryByJti.has(jti)) {
      throw new InvalidRollTokenException();
    }
    this.consumedTokenExpiryByJti.set(jti, expiresAtMs);
  }
}
