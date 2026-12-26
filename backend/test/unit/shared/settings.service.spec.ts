import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import type { AiAdapterFactory } from '../../../src/ai/adapters/ai-adapter.factory';
import {
  InvalidModelForProviderException,
  InvalidProviderException,
} from '../../../src/ai/exceptions/ai-provider.exceptions';
import { AiService } from '../../../src/ai/services/ai.service';
import { AesGcmService } from '../../../src/common/crypto/aes-gcm.service';
import type { AiCredential } from '../../../src/shared/entities/ai-credential.entity';
import { ApiKeyRequiredException } from '../../../src/shared/exceptions/ai-credential.exceptions';
import type { AiCredentialRepository } from '../../../src/shared/repositories/ai-credential.repository';
import { SettingsService } from '../../../src/shared/services/settings.service';
import { TEST_USER_ID } from '../../fixtures/users.fixture';
import { assertNoSensitiveFields } from '../../helpers/sensitive-fields.helper';

describe('SettingsService', () => {
  function buildSettingsService(options?: {
    isS3Enabled?: boolean;
    repository?: Partial<AiCredentialRepository>;
  }) {
    const masterKey = randomBytes(32).toString('base64');
    const configService = {
      get: jest.fn((key: string, fallback?: unknown) =>
        key === 'S3_ENABLED' ? (options?.isS3Enabled ?? false) : fallback,
      ),
      getOrThrow: jest.fn((key: string) => {
        if (key === 'APP_MASTER_KEY') {
          return masterKey;
        }
        throw new Error(`Unexpected key ${key}`);
      }),
    } as unknown as ConfigService;

    const aesGcmService = new AesGcmService(configService);
    const aiService = new AiService({} as AiAdapterFactory);
    const aiCredentialRepository = {
      findAllByUserId: jest.fn().mockResolvedValue([]),
      findByUserAndProvider: jest.fn().mockResolvedValue(null),
      upsertCredential: jest.fn(async (input: Partial<AiCredential>) => ({
        id: 'cred-1',
        updatedAt: new Date('2026-12-26T20:15:00.000Z'),
        ...input,
      })),
      updatePreferences: jest.fn(),
      deleteByUserAndProvider: jest.fn().mockResolvedValue(undefined),
      ...options?.repository,
    } as unknown as AiCredentialRepository;

    const service = new SettingsService(
      configService,
      aesGcmService,
      aiService,
      aiCredentialRepository,
    );

    return { service, aesGcmService, aiCredentialRepository };
  }

  it('U-SET-01: returns both supported providers with default empty state and S3 flag', async () => {
    const { service } = buildSettingsService({ isS3Enabled: true });

    const overview = await service.getSettings(TEST_USER_ID);
    expect(overview.isS3StorageEnabled).toBe(true);
    expect(overview.credentials).toEqual([
      {
        id: null,
        provider: 'openrouter',
        hasApiKey: false,
        keyMask: null,
        preferredModelKey: null,
        isActive: true,
        updatedAt: null,
      },
      {
        id: null,
        provider: 'ollama',
        hasApiKey: false,
        keyMask: null,
        preferredModelKey: null,
        isActive: true,
        updatedAt: null,
      },
    ]);
  });

  it('U-SET-02: encrypts OpenRouter API key with AES-256-GCM returning only keyMask and allows Ollama without key', async () => {
    const { service, aesGcmService, aiCredentialRepository } =
      buildSettingsService();
    const rawKey = 'sk-or-v1-1234567890abcdef9f4a';

    const openRouterView = await service.upsertCredential(
      TEST_USER_ID,
      'openrouter',
      {
        apiKey: rawKey,
        preferredModelKey: 'mimo-v2-6-flash',
        isActive: true,
      },
    );

    const persistedArg = (aiCredentialRepository.upsertCredential as jest.Mock)
      .mock.calls[0][0] as { encryptedApiKey: string; keyMask: string };
    expect(persistedArg.encryptedApiKey.startsWith('v1:k1:')).toBe(true);
    expect(aesGcmService.decryptSecret(persistedArg.encryptedApiKey)).toBe(rawKey);
    expect(openRouterView.hasApiKey).toBe(true);
    expect(openRouterView.keyMask).toBe('sk-or-...9f4a');
    assertNoSensitiveFields(openRouterView, [rawKey]);

    const ollamaView = await service.upsertCredential(TEST_USER_ID, 'ollama', {
      apiKey: null,
      preferredModelKey: 'qwen-9b-local',
    });
    expect(ollamaView.hasApiKey).toBe(false);
    expect(ollamaView.keyMask).toBeNull();
    expect(ollamaView.preferredModelKey).toBe('qwen-9b-local');
  });

  it('U-SET-03: updates preferences via PATCH without touching encryptedApiKey', async () => {
    const existing = {
      id: 'cred-1',
      userId: TEST_USER_ID,
      provider: 'openrouter',
      keyMask: 'sk-or-...9f4a',
      preferredModelKey: 'mimo-v2-6-flash',
      isActive: true,
      updatedAt: new Date('2026-12-26T20:15:00.000Z'),
    } as AiCredential;

    const { service, aiCredentialRepository } = buildSettingsService({
      repository: {
        findByUserAndProvider: jest.fn().mockResolvedValue(existing),
        updatePreferences: jest.fn().mockResolvedValue({
          ...existing,
          preferredModelKey: 'gemma-4-26b-a4b',
        }),
      },
    });

    const updated = await service.updateCredentialPreferences(
      TEST_USER_ID,
      'openrouter',
      { preferredModelKey: 'gemma-4-26b-a4b' },
    );

    expect(aiCredentialRepository.updatePreferences).toHaveBeenCalledWith(
      TEST_USER_ID,
      'openrouter',
      { preferredModelKey: 'gemma-4-26b-a4b', isActive: undefined },
    );
    expect(updated.preferredModelKey).toBe('gemma-4-26b-a4b');
    expect(updated.hasApiKey).toBe(true);
  });

  it('U-SET-04: throws ApiKeyRequiredException when upserting openrouter without API key', async () => {
    const { service } = buildSettingsService();

    await expect(
      service.upsertCredential(TEST_USER_ID, 'openrouter', { apiKey: '' }),
    ).rejects.toThrow(ApiKeyRequiredException);
    await expect(
      service.upsertCredential(TEST_USER_ID, 'openrouter', {}),
    ).rejects.toThrow(ApiKeyRequiredException);
  });

  it('U-SET-05: rejects invalid provider or mismatched preferredModelKey', async () => {
    const { service } = buildSettingsService();

    await expect(
      service.upsertCredential(TEST_USER_ID, 'invalid-provider', {
        apiKey: 'sk-123',
      }),
    ).rejects.toThrow(InvalidProviderException);

    await expect(
      service.upsertCredential(TEST_USER_ID, 'openrouter', {
        apiKey: 'sk-or-v1-valid-key',
        preferredModelKey: 'qwen-9b-local',
      }),
    ).rejects.toThrow(InvalidModelForProviderException);
  });

  it('U-SET-06: rejects initial PATCH on openrouter when no credential exists yet', async () => {
    const { service } = buildSettingsService();

    await expect(
      service.updateCredentialPreferences(TEST_USER_ID, 'openrouter', {
        preferredModelKey: 'mimo-v2-6-flash',
      }),
    ).rejects.toThrow(ApiKeyRequiredException);
  });
});
