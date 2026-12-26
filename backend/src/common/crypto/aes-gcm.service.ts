import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'node:crypto';
import {
  EmptySecretEncryptionException,
  EmptyTokenHashException,
  EncryptedCredentialIntegrityException,
  InvalidEncryptedPayloadDimensionsException,
  InvalidEncryptedPayloadFormatException,
  InvalidMasterKeyException,
  UnsupportedEncryptedPayloadVersionException,
} from '../exceptions/crypto.exceptions';

const CIPHER_ALGORITHM = 'aes-256-gcm';
const IV_BYTE_LENGTH = 12;
const AUTH_TAG_BYTE_LENGTH = 16;
const MASTER_KEY_BYTE_LENGTH = 32;
const FORMAT_VERSION = 'v1';
const ACTIVE_KEY_ID = 'k1';
const PAYLOAD_SEGMENT_COUNT = 5;

interface EncryptedPayloadSegments {
  version: string;
  keyId: string;
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
}

interface ParsedEncryptedPayload {
  initializationVector: Buffer;
  authenticationTag: Buffer;
  ciphertext: Buffer;
}

@Injectable()
export class AesGcmService {
  private readonly masterKeyBuffer: Buffer;

  constructor(private readonly configService: ConfigService) {
    const encodedMasterKey = this.configService.getOrThrow<string>('APP_MASTER_KEY');
    const decodedMasterKey = Buffer.from(encodedMasterKey, 'base64');

    if (decodedMasterKey.length !== MASTER_KEY_BYTE_LENGTH) {
      throw new InvalidMasterKeyException();
    }

    this.masterKeyBuffer = decodedMasterKey;
  }

  encryptSecret(plainSecret: string): string {
    if (plainSecret.trim().length === 0) {
      throw new EmptySecretEncryptionException();
    }

    const initializationVector = randomBytes(IV_BYTE_LENGTH);
    const cipher = createCipheriv(
      CIPHER_ALGORITHM,
      this.masterKeyBuffer,
      initializationVector,
      { authTagLength: AUTH_TAG_BYTE_LENGTH },
    );

    const encryptedChunks = Buffer.concat([
      cipher.update(plainSecret, 'utf8'),
      cipher.final(),
    ]);
    const authenticationTag = cipher.getAuthTag();

    return [
      FORMAT_VERSION,
      ACTIVE_KEY_ID,
      initializationVector.toString('base64'),
      authenticationTag.toString('base64'),
      encryptedChunks.toString('base64'),
    ].join(':');
  }

  decryptSecret(encryptedApiKeyPayload: string): string {
    const parsedPayload = this.parseEncryptedPayload(encryptedApiKeyPayload);

    try {
      const decipher = createDecipheriv(
        CIPHER_ALGORITHM,
        this.masterKeyBuffer,
        parsedPayload.initializationVector,
        { authTagLength: AUTH_TAG_BYTE_LENGTH },
      );
      decipher.setAuthTag(parsedPayload.authenticationTag);

      const decryptedBuffer = Buffer.concat([
        decipher.update(parsedPayload.ciphertext),
        decipher.final(),
      ]);

      return decryptedBuffer.toString('utf8');
    } catch {
      // No filtrar detalles criptográficos ni contenido cifrado en excepciones.
      throw new EncryptedCredentialIntegrityException();
    }
  }

  maskApiKey(rawApiKey: string): string {
    const trimmedApiKey = rawApiKey.trim();
    if (trimmedApiKey.length === 0) {
      return '****';
    }

    if (trimmedApiKey.length <= 8) {
      return `${'*'.repeat(Math.max(4, trimmedApiKey.length - 2))}${trimmedApiKey.slice(-2)}`;
    }

    const visiblePrefix = trimmedApiKey.startsWith('sk-or-')
      ? 'sk-or-'
      : trimmedApiKey.slice(0, Math.min(4, trimmedApiKey.length - 4));
    const visibleSuffix = trimmedApiKey.slice(-4);

    return `${visiblePrefix}...${visibleSuffix}`;
  }

  hashOpaqueToken(rawToken: string): string {
    if (rawToken.length === 0) {
      throw new EmptyTokenHashException();
    }

    return createHash('sha256').update(rawToken, 'utf8').digest('hex');
  }

  hashOpaqueTokenWithSecret(rawToken: string, hmacSecret: string): string {
    if (rawToken.length === 0) {
      throw new EmptyTokenHashException();
    }

    return createHmac('sha256', hmacSecret)
      .update(rawToken, 'utf8')
      .digest('hex');
  }

  private parseEncryptedPayload(encryptedPayload: string): ParsedEncryptedPayload {
    const payloadSegments = this.splitEncryptedPayloadSegments(encryptedPayload);
    this.assertSupportedPayloadHeader(payloadSegments.version, payloadSegments.keyId);
    this.assertNonEmptyEncodedSegments(payloadSegments);

    const parsedPayload = this.decodePayloadBuffers(payloadSegments);
    this.assertValidPayloadDimensions(parsedPayload);

    return parsedPayload;
  }

  private splitEncryptedPayloadSegments(
    encryptedPayload: string,
  ): EncryptedPayloadSegments {
    const segments = encryptedPayload.split(':');
    if (segments.length !== PAYLOAD_SEGMENT_COUNT) {
      throw new InvalidEncryptedPayloadFormatException();
    }

    const [version, keyId, ivBase64, authTagBase64, ciphertextBase64] = segments;
    return { version, keyId, ivBase64, authTagBase64, ciphertextBase64 };
  }

  private assertSupportedPayloadHeader(version: string, keyId: string): void {
    const isSupportedHeader = version === FORMAT_VERSION && keyId === ACTIVE_KEY_ID;
    if (!isSupportedHeader) {
      throw new UnsupportedEncryptedPayloadVersionException();
    }
  }

  private assertNonEmptyEncodedSegments(
    payloadSegments: EncryptedPayloadSegments,
  ): void {
    const encodedValues = [
      payloadSegments.ivBase64,
      payloadSegments.authTagBase64,
      payloadSegments.ciphertextBase64,
    ];
    const hasEmptySegment = encodedValues.some(
      (segmentValue) => segmentValue.trim().length === 0,
    );
    if (hasEmptySegment) {
      throw new InvalidEncryptedPayloadFormatException();
    }
  }

  private decodePayloadBuffers(
    payloadSegments: EncryptedPayloadSegments,
  ): ParsedEncryptedPayload {
    return {
      initializationVector: Buffer.from(payloadSegments.ivBase64, 'base64'),
      authenticationTag: Buffer.from(payloadSegments.authTagBase64, 'base64'),
      ciphertext: Buffer.from(payloadSegments.ciphertextBase64, 'base64'),
    };
  }

  private assertValidPayloadDimensions(
    parsedPayload: ParsedEncryptedPayload,
  ): void {
    const hasValidIvLength =
      parsedPayload.initializationVector.length === IV_BYTE_LENGTH;
    const hasValidAuthTagLength =
      parsedPayload.authenticationTag.length === AUTH_TAG_BYTE_LENGTH;
    const hasCiphertextBytes = parsedPayload.ciphertext.length > 0;

    if (!hasValidIvLength || !hasValidAuthTagLength || !hasCiphertextBytes) {
      throw new InvalidEncryptedPayloadDimensionsException();
    }
  }
}
