import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AiProvider,
  AiProviderDefinition,
} from '../../ai/catalogs/ai-provider.types';
import { MODEL_CATALOG_REGISTRY } from '../../ai/catalogs/model-catalog.registry';
import {
  InvalidModelForProviderException,
  InvalidProviderException,
} from '../../ai/exceptions/ai-provider.exceptions';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import type {
  UpdateCredentialPreferencesDto,
  UpsertCredentialDto,
} from '../dto/settings.dto';
import { AiCredential } from '../entities/ai-credential.entity';
import { ApiKeyRequiredException } from '../exceptions/ai-credential.exceptions';
import { AiCredentialRepository } from '../repositories/ai-credential.repository';

const SUPPORTED_PROVIDERS: readonly AiProvider[] = ['openrouter', 'ollama'];

export interface MaskedAiCredentialView {
  id: string | null;
  provider: AiProvider;
  hasApiKey: boolean;
  keyMask: string | null;
  preferredModelKey: string | null;
  isActive: boolean;
  updatedAt: string | null;
}

export interface SettingsOverviewView {
  isS3StorageEnabled: boolean;
  credentials: MaskedAiCredentialView[];
}

@Injectable()
export class SettingsService {
  private readonly isS3StorageEnabled: boolean;

  constructor(
    private readonly configService: ConfigService,
    private readonly aesGcmService: AesGcmService,
    private readonly aiCredentialRepository: AiCredentialRepository,
  ) {
    this.isS3StorageEnabled = this.configService.get<boolean>('S3_ENABLED', false);
  }

  async getSettings(userId: string): Promise<SettingsOverviewView> {
    const storedCredentials =
      await this.aiCredentialRepository.findAllByUserId(userId);
    const credentialsByProvider = new Map(
      storedCredentials.map((credential) => [credential.provider, credential]),
    );

    const credentials = SUPPORTED_PROVIDERS.map((provider) =>
      this.toMaskedCredentialView(
        provider,
        credentialsByProvider.get(provider) ?? null,
      ),
    );

    return {
      isS3StorageEnabled: this.isS3StorageEnabled,
      credentials,
    };
  }

  async upsertCredential(
    userId: string,
    rawProvider: string,
    dto: UpsertCredentialDto,
  ): Promise<MaskedAiCredentialView> {
    const providerDefinition = this.resolveProviderDefinition(rawProvider);
    const preferredModelKey = this.validateOptionalModelKey(
      providerDefinition,
      dto.preferredModelKey,
    );
    const { encryptedApiKey, keyMask } = this.encryptIncomingApiKey(
      providerDefinition,
      dto.apiKey,
    );

    const savedCredential = await this.aiCredentialRepository.upsertCredential({
      userId,
      provider: providerDefinition.provider,
      encryptedApiKey,
      keyMask,
      preferredModelKey,
      isActive: dto.isActive ?? true,
    });

    return this.toMaskedCredentialView(
      providerDefinition.provider,
      savedCredential,
    );
  }

  async updateCredentialPreferences(
    userId: string,
    rawProvider: string,
    dto: UpdateCredentialPreferencesDto,
  ): Promise<MaskedAiCredentialView> {
    const providerDefinition = this.resolveProviderDefinition(rawProvider);
    const validatedModelKey =
      dto.preferredModelKey === undefined
        ? undefined
        : this.validateOptionalModelKey(providerDefinition, dto.preferredModelKey);

    const existingCredential =
      await this.aiCredentialRepository.findByUserAndProvider(
        userId,
        providerDefinition.provider,
      );

    if (!existingCredential) {
      return this.initializeLocalCredentialPreferences(
        userId,
        providerDefinition,
        validatedModelKey,
        dto.isActive,
      );
    }

    const updatedCredential = await this.aiCredentialRepository.updatePreferences(
      userId,
      providerDefinition.provider,
      {
        preferredModelKey: validatedModelKey,
        isActive: dto.isActive,
      },
    );

    return this.toMaskedCredentialView(
      providerDefinition.provider,
      updatedCredential,
    );
  }

  async deleteCredential(userId: string, rawProvider: string): Promise<void> {
    const providerDefinition = this.resolveProviderDefinition(rawProvider);
    await this.aiCredentialRepository.deleteByUserAndProvider(
      userId,
      providerDefinition.provider,
    );
  }

  private resolveProviderDefinition(rawProvider: string): AiProviderDefinition {
    if (!SUPPORTED_PROVIDERS.includes(rawProvider as AiProvider)) {
      throw new InvalidProviderException();
    }
    return MODEL_CATALOG_REGISTRY[rawProvider as AiProvider];
  }

  private validateOptionalModelKey(
    providerDefinition: AiProviderDefinition,
    rawModelKey: string | null | undefined,
  ): string | null {
    if (rawModelKey === undefined || rawModelKey === null) {
      return null;
    }

    const trimmedModelKey = rawModelKey.trim();
    if (trimmedModelKey.length === 0) {
      return null;
    }

    const modelEntry = providerDefinition.models[trimmedModelKey];
    if (!modelEntry || !modelEntry.isActive) {
      throw new InvalidModelForProviderException();
    }

    return modelEntry.modelKey;
  }

  private encryptIncomingApiKey(
    providerDefinition: AiProviderDefinition,
    rawApiKey: string | null | undefined,
  ): { encryptedApiKey: string | null; keyMask: string | null } {
    const trimmedApiKey = rawApiKey?.trim() ?? '';

    if (trimmedApiKey.length === 0) {
      if (providerDefinition.requiresApiKey) {
        throw new ApiKeyRequiredException();
      }
      return { encryptedApiKey: null, keyMask: null };
    }

    return {
      encryptedApiKey: this.aesGcmService.encryptSecret(trimmedApiKey),
      keyMask: this.aesGcmService.maskApiKey(trimmedApiKey),
    };
  }

  private async initializeLocalCredentialPreferences(
    userId: string,
    providerDefinition: AiProviderDefinition,
    preferredModelKey: string | null | undefined,
    isActive: boolean | undefined,
  ): Promise<MaskedAiCredentialView> {
    if (providerDefinition.requiresApiKey) {
      throw new ApiKeyRequiredException();
    }

    const createdCredential = await this.aiCredentialRepository.upsertCredential({
      userId,
      provider: providerDefinition.provider,
      encryptedApiKey: null,
      keyMask: null,
      preferredModelKey: preferredModelKey ?? null,
      isActive: isActive ?? true,
    });

    return this.toMaskedCredentialView(
      providerDefinition.provider,
      createdCredential,
    );
  }

  private toMaskedCredentialView(
    provider: AiProvider,
    credential: AiCredential | null,
  ): MaskedAiCredentialView {
    if (!credential) {
      return {
        id: null,
        provider,
        hasApiKey: false,
        keyMask: null,
        preferredModelKey: null,
        isActive: true,
        updatedAt: null,
      };
    }

    return {
      id: credential.id,
      provider: credential.provider,
      hasApiKey: credential.keyMask !== null,
      keyMask: credential.keyMask,
      preferredModelKey: credential.preferredModelKey,
      isActive: credential.isActive,
      updatedAt: credential.updatedAt.toISOString(),
    };
  }
}
