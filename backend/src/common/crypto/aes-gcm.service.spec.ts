import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import {
  EmptySecretEncryptionException,
  EmptyTokenHashException,
  EncryptedCredentialIntegrityException,
  InvalidEncryptedPayloadDimensionsException,
  InvalidEncryptedPayloadFormatException,
  InvalidMasterKeyException,
  UnsupportedEncryptedPayloadVersionException,
} from '../exceptions/crypto.exceptions';
import { AesGcmService } from './aes-gcm.service';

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

  it('encrypts and decrypts secrets using AES-256-GCM with unique IVs', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));
    const plainApiKey = 'sk-or-v1-secret-api-key-9876543210';

    const firstEncrypted = service.encryptSecret(plainApiKey);
    const secondEncrypted = service.encryptSecret(plainApiKey);

    expect(firstEncrypted).not.toBe(secondEncrypted);
    expect(firstEncrypted.split(':')).toHaveLength(5);
    expect(firstEncrypted.split(':')[2]).not.toBe(secondEncrypted.split(':')[2]);
    expect(service.decryptSecret(firstEncrypted)).toBe(plainApiKey);
    expect(service.decryptSecret(secondEncrypted)).toBe(plainApiKey);
  });

  it('rejects master keys that do not decode to exactly 32 bytes', () => {
    const shortMasterKey = randomBytes(16).toString('base64');

    expect(
      () => new AesGcmService(createConfigWithMasterKey(shortMasterKey)),
    ).toThrow(InvalidMasterKeyException);
  });

  it('fails integrity verification when authTag or ciphertext is tampered', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));
    const encryptedPayload = service.encryptSecret('sk-or-v1-integrity-check');
    const segments = encryptedPayload.split(':');

    const tamperedTag = Buffer.from(segments[3], 'base64');
    tamperedTag[0] ^= 0xff;
    segments[3] = tamperedTag.toString('base64');

    expect(() => service.decryptSecret(segments.join(':'))).toThrow(
      EncryptedCredentialIntegrityException,
    );
  });

  it('fails integrity verification when decrypted with a different master key', () => {
    const firstService = new AesGcmService(
      createConfigWithMasterKey(validMasterKey),
    );
    const secondService = new AesGcmService(
      createConfigWithMasterKey(randomBytes(32).toString('base64')),
    );
    const encryptedPayload = firstService.encryptSecret('sk-or-v1-key-mismatch');

    expect(() => secondService.decryptSecret(encryptedPayload)).toThrow(
      EncryptedCredentialIntegrityException,
    );
  });

  it('rejects malformed payloads, unsupported versions, and invalid byte dimensions', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));

    expect(() => service.decryptSecret('invalid-payload')).toThrow(
      InvalidEncryptedPayloadFormatException,
    );
    expect(() => service.decryptSecret('v1:k1::tag:cipher')).toThrow(
      InvalidEncryptedPayloadFormatException,
    );
    expect(() => service.decryptSecret('v2:k1:aXY=:dGFn:Y2lwaGVy')).toThrow(
      UnsupportedEncryptedPayloadVersionException,
    );
    expect(() =>
      service.decryptSecret(
        `v1:k1:${randomBytes(8).toString('base64')}:${randomBytes(16).toString('base64')}:${randomBytes(4).toString('base64')}`,
      ),
    ).toThrow(InvalidEncryptedPayloadDimensionsException);
  });

  it('rejects empty secrets and empty token hashes and computes keyed HMAC hashes', () => {
    const service = new AesGcmService(createConfigWithMasterKey(validMasterKey));

    expect(() => service.encryptSecret('   ')).toThrow(
      EmptySecretEncryptionException,
    );
    expect(() => service.hashOpaqueToken('')).toThrow(EmptyTokenHashException);
    expect(() => service.hashOpaqueTokenWithSecret('', 'secret')).toThrow(
      EmptyTokenHashException,
    );

    const firstHash = service.hashOpaqueTokenWithSecret('token-123', 'secret-a');
    const secondHash = service.hashOpaqueTokenWithSecret('token-123', 'secret-b');
    expect(firstHash).not.toBe(secondHash);
    expect(firstHash).toHaveLength(64);
  });
});
