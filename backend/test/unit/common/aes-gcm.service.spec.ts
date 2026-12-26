import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { AesGcmService } from '../../../src/common/crypto/aes-gcm.service';
import {
  EmptySecretEncryptionException,
  EmptyTokenHashException,
  EncryptedCredentialIntegrityException,
  InvalidEncryptedPayloadDimensionsException,
  InvalidEncryptedPayloadFormatException,
  InvalidMasterKeyException,
  UnsupportedEncryptedPayloadVersionException,
} from '../../../src/common/exceptions/crypto.exceptions';

function createConfigWithMasterKey(encodedMasterKey: string): ConfigService {
  return {
    getOrThrow: jest.fn((key: string) => {
      if (key === 'APP_MASTER_KEY') {
        return encodedMasterKey;
      }
      throw new Error(`Unexpected config key: ${key}`);
    }),
  } as unknown as ConfigService;
}

describe('AesGcmService', () => {
  const validMasterKey = randomBytes(32).toString('base64');

  it('U-CRY-01: encrypts and decrypts secrets round-trip in versioned 5-segment format', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));
    const secret = 'sk-or-v1-abc123def456';

    const encrypted = service.encryptSecret(secret);
    const segments = encrypted.split(':');

    expect(segments).toHaveLength(5);
    expect(segments[0]).toBe('v1');
    expect(segments[1]).toBe('k1');
    expect(Buffer.from(segments[2], 'base64')).toHaveLength(12);
    expect(Buffer.from(segments[3], 'base64')).toHaveLength(16);
    expect(encrypted).not.toContain(secret);
    expect(service.decryptSecret(encrypted)).toBe(secret);
  });

  it('U-CRY-02: generates a unique IV and ciphertext for each encryption of the same secret', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));
    const secret = 'sk-or-v1-duplicate-secret-check';

    const firstEncrypted = service.encryptSecret(secret);
    const secondEncrypted = service.encryptSecret(secret);

    expect(firstEncrypted).not.toBe(secondEncrypted);
    expect(firstEncrypted.split(':')[2]).not.toBe(secondEncrypted.split(':')[2]);
    expect(firstEncrypted.split(':')[4]).not.toBe(secondEncrypted.split(':')[4]);
    expect(service.decryptSecret(firstEncrypted)).toBe(secret);
    expect(service.decryptSecret(secondEncrypted)).toBe(secret);
  });

  it('U-CRY-03: masks OpenRouter keys, generic long keys, short keys, and blank keys safely', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));

    expect(service.maskApiKey('sk-or-v1-1234567890abcdef9f4a')).toBe(
      'sk-or-...9f4a',
    );
    expect(service.maskApiKey('custom-provider-token-9876')).toBe('cust...9876');
    expect(service.maskApiKey('abcd1234')).toBe('******34');
    expect(service.maskApiKey('   ')).toBe('****');
  });

  it('U-CRY-04: computes deterministic 64-char hex hashes for opaque tokens (plain and keyed HMAC)', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));

    const firstSha = service.hashOpaqueToken('opaque-token-1');
    const repeatedSha = service.hashOpaqueToken('opaque-token-1');
    const differentSha = service.hashOpaqueToken('opaque-token-2');

    expect(firstSha).toHaveLength(64);
    expect(firstSha).toMatch(/^[0-9a-f]{64}$/);
    expect(firstSha).toBe(repeatedSha);
    expect(firstSha).not.toBe(differentSha);

    const hmacA = service.hashOpaqueTokenWithSecret('opaque-token-1', 'secret-a');
    const hmacB = service.hashOpaqueTokenWithSecret('opaque-token-1', 'secret-b');
    expect(hmacA).toHaveLength(64);
    expect(hmacA).not.toBe(hmacB);
  });

  it('U-CRY-05: throws InvalidMasterKeyException when APP_MASTER_KEY does not decode to 32 bytes', () => {
    const shortMasterKey = randomBytes(16).toString('base64');

    let caughtError: unknown;
    try {
      new AesGcmService(createConfigWithMasterKey(shortMasterKey));
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(InvalidMasterKeyException);
    expect((caughtError as InvalidMasterKeyException).httpStatus).toBe(500);
    expect((caughtError as InvalidMasterKeyException).code).toBe(
      'invalid_master_key',
    );
  });

  it('U-CRY-06: throws EmptySecretEncryptionException on empty or whitespace-only secret', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));

    expect(() => service.encryptSecret('')).toThrow(
      EmptySecretEncryptionException,
    );
    expect(() => service.encryptSecret('   ')).toThrow(
      EmptySecretEncryptionException,
    );
  });

  it('U-CRY-07: throws EmptyTokenHashException when hashing an empty token', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));

    expect(() => service.hashOpaqueToken('')).toThrow(EmptyTokenHashException);
    expect(() => service.hashOpaqueTokenWithSecret('', 'secret')).toThrow(
      EmptyTokenHashException,
    );
  });

  it('U-CRY-08: throws InvalidEncryptedPayloadFormatException on malformed segment count or empty segments', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));

    expect(() => service.decryptSecret('invalid-payload')).toThrow(
      InvalidEncryptedPayloadFormatException,
    );
    expect(() => service.decryptSecret('v1:k1:a:b:c:d')).toThrow(
      InvalidEncryptedPayloadFormatException,
    );
    expect(() => service.decryptSecret('v1:k1::tag:ct')).toThrow(
      InvalidEncryptedPayloadFormatException,
    );
  });

  it('U-CRY-09: throws UnsupportedEncryptedPayloadVersionException on unsupported version or keyId', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));

    expect(() => service.decryptSecret('v2:k1:aXY=:dGFn:Y2lwaGVy')).toThrow(
      UnsupportedEncryptedPayloadVersionException,
    );
    expect(() => service.decryptSecret('v1:k2:aXY=:dGFn:Y2lwaGVy')).toThrow(
      UnsupportedEncryptedPayloadVersionException,
    );
  });

  it('U-CRY-10: throws InvalidEncryptedPayloadDimensionsException on invalid IV, authTag, or empty ciphertext', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));
    const validIv = randomBytes(12).toString('base64');
    const validTag = randomBytes(16).toString('base64');
    const validCt = randomBytes(8).toString('base64');

    expect(() =>
      service.decryptSecret(
        `v1:k1:${randomBytes(11).toString('base64')}:${validTag}:${validCt}`,
      ),
    ).toThrow(InvalidEncryptedPayloadDimensionsException);

    expect(() =>
      service.decryptSecret(
        `v1:k1:${validIv}:${randomBytes(15).toString('base64')}:${validCt}`,
      ),
    ).toThrow(InvalidEncryptedPayloadDimensionsException);

    expect(() =>
      service.decryptSecret(`v1:k1:${validIv}:${validTag}:===`),
    ).toThrow(InvalidEncryptedPayloadDimensionsException);
  });

  it('U-CRY-11: throws EncryptedCredentialIntegrityException when ciphertext, authTag, or master key is tampered without leaking secret', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));
    const secret = 'sk-or-v1-very-sensitive-key';
    const encrypted = service.encryptSecret(secret);

    const tagTamperedSegments = encrypted.split(':');
    const tagBytes = Buffer.from(tagTamperedSegments[3], 'base64');
    tagBytes[0] ^= 0xff;
    tagTamperedSegments[3] = tagBytes.toString('base64');

    let tagError: unknown;
    try {
      service.decryptSecret(tagTamperedSegments.join(':'));
    } catch (error: unknown) {
      tagError = error;
    }
    expect(tagError).toBeInstanceOf(EncryptedCredentialIntegrityException);
    expect((tagError as EncryptedCredentialIntegrityException).userMessage).not.toContain(
      secret,
    );

    const ctTamperedSegments = encrypted.split(':');
    const ctBytes = Buffer.from(ctTamperedSegments[4], 'base64');
    ctBytes[0] ^= 0xff;
    ctTamperedSegments[4] = ctBytes.toString('base64');
    expect(() => service.decryptSecret(ctTamperedSegments.join(':'))).toThrow(
      EncryptedCredentialIntegrityException,
    );

    const otherKeyService = new AesGcmService(
      createConfigWithMasterKey(randomBytes(32).toString('base64')),
    );
    expect(() => otherKeyService.decryptSecret(encrypted)).toThrow(
      EncryptedCredentialIntegrityException,
    );
  });

  it('U-CRY-12: preserves 1-char and 512-char UTF-8 secrets with emojis and accents', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));
    const singleChar = 'x';
    const longUnicodeSecret = 'clave-fantasía-🐉-áéíóú-ñ-'.repeat(20);

    expect(service.decryptSecret(service.encryptSecret(singleChar))).toBe(
      singleChar,
    );
    expect(
      service.decryptSecret(service.encryptSecret(longUnicodeSecret)),
    ).toBe(longUnicodeSecret);
  });
});
