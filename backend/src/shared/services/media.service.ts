import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { AiService } from '../../ai/services/ai.service';
import type { GenerateImageDto, MediaUploadPurpose } from '../dto/media.dto';
import { MissingApiKeyException } from '../exceptions/ai-credential.exceptions';
import {
  CostAcknowledgementRequiredException,
  FileTooLargeException,
  ImageGenerationUnsupportedException,
  UnsupportedMediaTypeException,
} from '../exceptions/media.exceptions';
import { AiCredentialRepository } from '../repositories/ai-credential.repository';
import { resolveAvatarUrl } from './avatar-url.helper';
import { StorageService, type StoredObjectPayload } from './storage.service';

const MIME_TYPE_TO_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
]);

const PURPOSE_TO_FOLDER: ReadonlyMap<MediaUploadPurpose, string> = new Map([
  ['character_avatar', 'avatars'],
  ['user_avatar', 'avatars'],
  ['character_reference', 'references'],
]);

const BYTES_PER_MEGABYTE = 1024 * 1024;

export interface UploadedImageFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

export interface UploadedMediaView {
  avatarSource: 's3_storage';
  objectPath: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
}

@Injectable()
export class MediaService {
  private readonly maxUploadMb: number;
  private readonly maxUploadBytes: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly storageService: StorageService,
    private readonly aiService: AiService,
    private readonly aiCredentialRepository: AiCredentialRepository,
  ) {
    this.maxUploadMb = this.configService.get<number>('MEDIA_MAX_UPLOAD_MB', 5);
    this.maxUploadBytes = this.maxUploadMb * BYTES_PER_MEGABYTE;
  }

  async uploadImage(
    userId: string,
    purpose: MediaUploadPurpose,
    file: UploadedImageFile | undefined,
  ): Promise<UploadedMediaView> {
    this.storageService.assertEnabled();
    const validatedFile = this.validateUploadedFile(file);
    const fileExtension = MIME_TYPE_TO_EXTENSION.get(
      validatedFile.mimetype,
    ) as string;
    const folderPrefix = PURPOSE_TO_FOLDER.get(purpose) ?? 'avatars';
    const objectPath = `${folderPrefix}/${userId}/${randomUUID()}.${fileExtension}`;

    await this.storageService.putObject(
      objectPath,
      validatedFile.buffer,
      validatedFile.mimetype,
    );

    return {
      avatarSource: 's3_storage',
      objectPath,
      url: resolveAvatarUrl('s3_storage', objectPath),
      mimeType: validatedFile.mimetype,
      sizeBytes: validatedFile.size,
    };
  }

  async generateImage(
    userId: string,
    dto: GenerateImageDto,
  ): Promise<never> {
    this.storageService.assertEnabled();
    this.assertCostAcknowledged(dto.costAcknowledged);

    const modelEntry = this.aiService.resolveActiveModel(
      dto.provider,
      dto.modelKey,
    );
    await this.assertProviderCredentialIfRequired(
      userId,
      dto.provider as AiProvider,
      modelEntry.requiresApiKey,
    );

    throw new ImageGenerationUnsupportedException();
  }

  getObject(rawPath: string): Promise<StoredObjectPayload> {
    this.storageService.assertEnabled();
    return this.storageService.getObject(rawPath);
  }

  private validateUploadedFile(
    file: UploadedImageFile | undefined,
  ): UploadedImageFile {
    if (!file) {
      throw new UnsupportedMediaTypeException();
    }
    if (!MIME_TYPE_TO_EXTENSION.has(file.mimetype)) {
      throw new UnsupportedMediaTypeException();
    }
    if (file.size > this.maxUploadBytes) {
      throw new FileTooLargeException(this.maxUploadMb);
    }
    return file;
  }

  private assertCostAcknowledged(isAcknowledged: boolean): void {
    if (!isAcknowledged) {
      throw new CostAcknowledgementRequiredException();
    }
  }

  private async assertProviderCredentialIfRequired(
    userId: string,
    provider: AiProvider,
    requiresApiKey: boolean,
  ): Promise<void> {
    if (!requiresApiKey) {
      return;
    }

    const credential =
      await this.aiCredentialRepository.findByUserAndProviderWithSecret(
        userId,
        provider,
      );
    if (!credential || !credential.isActive || !credential.encryptedApiKey) {
      throw new MissingApiKeyException();
    }
  }
}
