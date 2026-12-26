import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { IMAGE_STYLES_CATALOG } from '../../ai/catalogs/image-styles.catalog';
import { AiService } from '../../ai/services/ai.service';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import type { GenerateImageDto, MediaUploadPurpose } from '../dto/media.dto';
import type {
  ImageGenerationMeta,
  SubjectPresentation,
} from '../entities/domain.types';
import { MissingApiKeyException } from '../exceptions/ai-credential.exceptions';
import {
  CostAcknowledgementRequiredException,
  FileTooLargeException,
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

const PRESENTATION_LABELS: ReadonlyMap<SubjectPresentation, string> = new Map([
  ['male', 'male fantasy character portrait'],
  ['female', 'female fantasy character portrait'],
  ['non_binary', 'androgynous non-binary fantasy character portrait'],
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

export interface GeneratedMediaView {
  avatarSource: 'ai_generated';
  objectPath: string;
  url: string;
  providerModelId: string;
  estimatedCostUsd: string | null;
  imageGenerationMeta: ImageGenerationMeta;
}

@Injectable()
export class MediaService {
  private readonly maxUploadMb: number;
  private readonly maxUploadBytes: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly storageService: StorageService,
    private readonly aesGcmService: AesGcmService,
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
  ): Promise<GeneratedMediaView> {
    this.storageService.assertEnabled();
    this.assertCostAcknowledged(dto.costAcknowledged);

    const modelEntry = this.aiService.resolveActiveModel(
      dto.provider,
      dto.modelKey,
    );
    const decryptedApiKey = await this.resolveDecryptedApiKey(
      userId,
      dto.provider as AiProvider,
      modelEntry.requiresApiKey,
    );
    const referenceImageBase64 = await this.loadReferenceImageDataUrl(
      dto.referenceImageReference,
    );
    const prompt = this.buildImagePrompt(dto);

    const generatedImage = await this.aiService.generateImage(dto.provider, {
      providerModelId: modelEntry.providerModelId,
      prompt,
      decryptedApiKey: decryptedApiKey ?? '',
      ...(referenceImageBase64 ? { referenceImageBase64 } : {}),
    });

    const extension =
      MIME_TYPE_TO_EXTENSION.get(generatedImage.mimeType) ?? 'png';
    const objectPath = `avatars/${userId}/gen-${randomUUID()}.${extension}`;

    await this.storageService.putObject(
      objectPath,
      generatedImage.imageBytes,
      generatedImage.mimeType,
    );

    const imageGenerationMeta: ImageGenerationMeta = {
      subjectPresentation: dto.subjectPresentation,
      description: dto.description?.trim() ?? null,
      styleKey: dto.styleKey,
      referenceImageReference: dto.referenceImageReference ?? null,
    };

    return {
      avatarSource: 'ai_generated',
      objectPath,
      url: resolveAvatarUrl('ai_generated', objectPath),
      providerModelId: generatedImage.providerModelId,
      estimatedCostUsd: generatedImage.estimatedCostUsd,
      imageGenerationMeta,
    };
  }

  getObject(rawPath: string): Promise<StoredObjectPayload> {
    this.storageService.assertEnabled();
    return this.storageService.getObject(rawPath);
  }

  private validateUploadedFile(
    file: UploadedImageFile | undefined,
  ): UploadedImageFile {
    if (!file || !MIME_TYPE_TO_EXTENSION.has(file.mimetype)) {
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

  private async resolveDecryptedApiKey(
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

  private async loadReferenceImageDataUrl(
    rawReferencePath: string | null | undefined,
  ): Promise<string | undefined> {
    const trimmedPath = rawReferencePath?.trim() ?? '';
    if (trimmedPath.length === 0) {
      return undefined;
    }

    const referenceObject = await this.storageService.getObject(trimmedPath);
    const encodedBase64 = referenceObject.bodyBytes.toString('base64');
    return `data:${referenceObject.contentType};base64,${encodedBase64}`;
  }

  private buildImagePrompt(dto: GenerateImageDto): string {
    const styleEntry = IMAGE_STYLES_CATALOG.find(
      (entry) => entry.styleKey === dto.styleKey,
    );
    const presentationPhrase =
      PRESENTATION_LABELS.get(dto.subjectPresentation) ??
      'fantasy character portrait';
    const stylePhrase = styleEntry ? `Style: ${styleEntry.displayName}.` : '';
    const detailPhrase = dto.description?.trim() ?? '';

    return [presentationPhrase, stylePhrase, detailPhrase]
      .filter((segment) => segment.length > 0)
      .join(' ');
  }
}
