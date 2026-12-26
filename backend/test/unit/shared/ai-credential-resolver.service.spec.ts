import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { AesGcmService } from '../../../src/common/crypto/aes-gcm.service';
import type { AiCredential } from '../../../src/shared/entities/ai-credential.entity';
import { MissingApiKeyException } from '../../../src/shared/exceptions/ai-credential.exceptions';
import type { AiCredentialRepository } from '../../../src/shared/repositories/ai-credential.repository';
import { AiCredentialResolverService } from '../../../src/shared/services/ai-credential-resolver.service';
import { TEST_USER_ID } from '../../fixtures/users.fixture';

describe('AiCredentialResolverService', () => {
  const masterKey = randomBytes(32).toString('base64');
  const configService = {
    getOrThrow: jest.fn(() => masterKey),
  } as unknown as ConfigService;
  const aesGcmService = new AesGcmService(configService);

  it('U-ACR-01: bypasses lookup when requiresApiKey=false, decrypts active key, and throws MissingApiKeyException when absent or inactive', async () => {
    const encrypted = aesGcmService.encryptSecret('sk-or-v1-decrypted-secret');
    const findByUserAndProviderWithSecret = jest.fn();
    const repository = {
      findByUserAndProviderWithSecret,
    } as unknown as AiCredentialRepository;

    const resolver = new AiCredentialResolverService(repository, aesGcmService);

    await expect(
      resolver.resolveDecryptedApiKey(TEST_USER_ID, 'ollama', false),
    ).resolves.toBeUndefined();
    expect(findByUserAndProviderWithSecret).not.toHaveBeenCalled();

    findByUserAndProviderWithSecret.mockResolvedValueOnce({
      isActive: true,
      encryptedApiKey: encrypted,
    } as AiCredential);
    await expect(
      resolver.resolveDecryptedApiKey(TEST_USER_ID, 'openrouter', true),
    ).resolves.toBe('sk-or-v1-decrypted-secret');

    findByUserAndProviderWithSecret.mockResolvedValueOnce(null);
    await expect(
      resolver.resolveDecryptedApiKey(TEST_USER_ID, 'openrouter', true),
    ).rejects.toThrow(MissingApiKeyException);

    findByUserAndProviderWithSecret.mockResolvedValueOnce({
      isActive: false,
      encryptedApiKey: encrypted,
    } as AiCredential);
    await expect(
      resolver.resolveDecryptedApiKey(TEST_USER_ID, 'openrouter', true),
    ).rejects.toThrow(MissingApiKeyException);
  });
});
