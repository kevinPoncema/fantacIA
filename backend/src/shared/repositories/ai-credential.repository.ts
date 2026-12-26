import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { AiCredential } from '../entities/ai-credential.entity';

export interface UpsertAiCredentialInput {
  userId: string;
  provider: AiProvider;
  encryptedApiKey: string | null;
  keyMask: string | null;
  preferredModelKey: string | null;
  isActive: boolean;
}

export interface UpdateAiCredentialPreferencesInput {
  preferredModelKey?: string | null;
  isActive?: boolean;
}

@Injectable()
export class AiCredentialRepository {
  constructor(
    @InjectRepository(AiCredential)
    private readonly ormRepository: Repository<AiCredential>,
  ) {}

  findAllByUserId(userId: string): Promise<AiCredential[]> {
    return this.ormRepository.find({
      where: { userId },
      order: { provider: 'ASC' },
    });
  }

  findByUserAndProvider(
    userId: string,
    provider: AiProvider,
  ): Promise<AiCredential | null> {
    return this.ormRepository.findOne({
      where: { userId, provider },
    });
  }

  findByUserAndProviderWithSecret(
    userId: string,
    provider: AiProvider,
  ): Promise<AiCredential | null> {
    return this.ormRepository
      .createQueryBuilder('credential')
      .addSelect('credential.encryptedApiKey')
      .where('credential.userId = :userId', { userId })
      .andWhere('credential.provider = :provider', { provider })
      .getOne();
  }

  async upsertCredential(input: UpsertAiCredentialInput): Promise<AiCredential> {
    const existingCredential = await this.findByUserAndProvider(
      input.userId,
      input.provider,
    );

    if (existingCredential) {
      await this.ormRepository.update(
        { id: existingCredential.id },
        {
          encryptedApiKey: input.encryptedApiKey,
          keyMask: input.keyMask,
          preferredModelKey: input.preferredModelKey,
          isActive: input.isActive,
        },
      );
      return (await this.findByUserAndProvider(
        input.userId,
        input.provider,
      )) as AiCredential;
    }

    const newCredential = this.ormRepository.create({
      userId: input.userId,
      provider: input.provider,
      encryptedApiKey: input.encryptedApiKey,
      keyMask: input.keyMask,
      preferredModelKey: input.preferredModelKey,
      isActive: input.isActive,
    });
    const savedCredential = await this.ormRepository.save(newCredential);
    return (await this.findByUserAndProvider(
      savedCredential.userId,
      savedCredential.provider,
    )) as AiCredential;
  }

  async updatePreferences(
    userId: string,
    provider: AiProvider,
    input: UpdateAiCredentialPreferencesInput,
  ): Promise<AiCredential | null> {
    const updateFields: Partial<AiCredential> = {};
    if (input.preferredModelKey !== undefined) {
      updateFields.preferredModelKey = input.preferredModelKey;
    }
    if (input.isActive !== undefined) {
      updateFields.isActive = input.isActive;
    }

    if (Object.keys(updateFields).length > 0) {
      await this.ormRepository.update({ userId, provider }, updateFields);
    }

    return this.findByUserAndProvider(userId, provider);
  }

  async deleteByUserAndProvider(
    userId: string,
    provider: AiProvider,
  ): Promise<boolean> {
    const deleteResult = await this.ormRepository.delete({ userId, provider });
    return (deleteResult.affected ?? 0) > 0;
  }
}
