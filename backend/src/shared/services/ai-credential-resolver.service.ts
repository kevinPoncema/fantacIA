import { Injectable } from '@nestjs/common';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { MissingApiKeyException } from '../exceptions/ai-credential.exceptions';
import { AiCredentialRepository } from '../repositories/ai-credential.repository';

@Injectable()
export class AiCredentialResolverService {
  constructor(
    private readonly aiCredentialRepository: AiCredentialRepository,
    private readonly aesGcmService: AesGcmService,
  ) {}

  async resolveDecryptedApiKey(
    userId: string,
    provider: AiProvider,
    requiresApiKey: boolean,
  ): Promise<string | undefined> {
    if (!requiresApiKey) {
      return undefined;
    }

    const credential =
      await this.aiCredentialRepository.findByUserAndProviderWithSecret(
        userId,
        provider,
      );
    if (!credential || !credential.isActive || !credential.encryptedApiKey) {
      throw new MissingApiKeyException();
    }

    return this.aesGcmService.decryptSecret(credential.encryptedApiKey);
  }
}
