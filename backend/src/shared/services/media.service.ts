import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { IMAGE_STYLES_CATALOG } from '../../ai/catalogs/image-styles.catalog';
import { AiService } from '../../ai/services/ai.service';
import type { GenerateImageDto, MediaUploadPurpose } from '../dto/media.dto';
import type {
  ImageGenerationMeta,
  SubjectPresentation,
} from '../entities/domain.types';
import {
  CostAcknowledgementRequiredException,
  FileTooLargeException,
  InvalidObjectPathException,
  UnsupportedMediaTypeException,
} from '../exceptions/media.exceptions';
import { CharacterRepository } from '../repositories/character.repository';
import { UserRepository } from '../repositories/user.repository';
import { AiCredentialResolverService } from './ai-credential-resolver.service';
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

const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC_BYTES = [0xff, 0xd8, 0xff] as const;
const WEBP_RIFF_BYTES = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_FORMAT_BYTES = [0x57, 0x45, 0x42, 0x50] as const;
const BYTES_PER_MEGABYTE = 1024 * 1024;

interface ParsedObjectPath {
  folder: 'avatars' | 'references';
  ownerUserId: string;
}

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
    private readonly aiService: AiService,
    private readonly aiCredentialResolverService: AiCredentialResolverService,
    private readonly characterRepository: CharacterRepository,
    private readonly userRepository: UserRepository,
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

    const modelEntry = this.aiService.resolveActiveImageModel(
      dto.provider,
      dto.modelKey,
    );
    const decryptedApiKey =
      await this.aiCredentialResolverService.resolveDecryptedApiKey(
        userId,
        dto.provider as AiProvider,
        modelEntry.requiresApiKey,
      );
    const referenceImageBase64 = await this.loadReferenceImageDataUrl(
      userId,
      dto.referenceImageReference,
    );
    const prompt = this.buildImagePrompt(dto);

    const generatedImage = await this.aiService.generateImage(dto.provider, {
      providerModelId: modelEntry.providerModelId,
      prompt,
      decryptedApiKey: decryptedApiKey ?? '',
      ...(referenceImageBase64 ? { referenceImageBase64 } : {}),
    });

    const extension = this.resolveAllowedMimeExtension(generatedImage.mimeType);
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
      referenceImageReference: dto.referenceImageReference?.trim() || null,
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

  async getObject(userId: string, rawPath: string): Promise<StoredObjectPayload> {
    this.storageService.assertEnabled();
    const safePath = this.storageService.validateObjectPath(rawPath);
    await this.assertObjectReadAllowed(userId, safePath);

    const storedObject = await this.storageService.getObject(safePath);
    return {
      bodyBytes: storedObject.bodyBytes,
      contentType: this.resolveSafeResponseContentType(storedObject.contentType),
    };
  }

  private validateUploadedFile(
    file: UploadedImageFile | undefined,
  ): UploadedImageFile {
    if (!file || !file.buffer || !MIME_TYPE_TO_EXTENSION.has(file.mimetype)) {
      throw new UnsupportedMediaTypeException();
    }
    if (file.size > this.maxUploadBytes || file.buffer.length > this.maxUploadBytes) {
      throw new FileTooLargeException(this.maxUploadMb);
    }

    const detectedMimeType = this.detectImageMimeFromMagicBytes(file.buffer);
    if (detectedMimeType !== file.mimetype) {
      throw new UnsupportedMediaTypeException();
    }

    return file;
  }

  private detectImageMimeFromMagicBytes(buffer: Buffer): string | null {
    if (this.matchesBytesAt(buffer, 0, PNG_MAGIC_BYTES)) {
      return 'image/png';
    }
    if (this.matchesBytesAt(buffer, 0, JPEG_MAGIC_BYTES)) {
      return 'image/jpeg';
    }
    if (
      buffer.length >= 12 &&
      this.matchesBytesAt(buffer, 0, WEBP_RIFF_BYTES) &&
      this.matchesBytesAt(buffer, 8, WEBP_FORMAT_BYTES)
    ) {
      return 'image/webp';
    }
    return null;
  }

  private matchesBytesAt(
    buffer: Buffer,
    offset: number,
    expectedBytes: readonly number[],
  ): boolean {
    if (buffer.length < offset + expectedBytes.length) {
      return false;
    }
    return expectedBytes.every((byteValue, index) => buffer[offset + index] === byteValue);
  }

  private resolveAllowedMimeExtension(mimeType: string): string {
    const extension = MIME_TYPE_TO_EXTENSION.get(mimeType);
    if (!extension) {
      throw new UnsupportedMediaTypeException();
    }
    return extension;
  }

  private resolveSafeResponseContentType(storedContentType: string): string {
    return MIME_TYPE_TO_EXTENSION.has(storedContentType)
      ? storedContentType
      : 'application/octet-stream';
  }

  private assertCostAcknowledged(isAcknowledged: boolean): void {
    if (!isAcknowledged) {
      throw new CostAcknowledgementRequiredException();
    }
  }

  private parseObjectPath(safePath: string): ParsedObjectPath {
    const segments = safePath.split('/');
    if (segments.length < 3) {
      throw new InvalidObjectPathException();
    }

    const [folder, ownerUserId, ...fileSegments] = segments;
    const isAllowedFolder = folder === 'avatars' || folder === 'references';
    const hasFileName = fileSegments.every((segment) => segment.length > 0);
    if (!isAllowedFolder || ownerUserId.length === 0 || !hasFileName) {
      throw new InvalidObjectPathException();
    }

    return { folder, ownerUserId };
  }

  private async assertObjectReadAllowed(
    requesterUserId: string,
    safePath: string,
  ): Promise<void> {
    const { folder, ownerUserId } = this.parseObjectPath(safePath);
    if (ownerUserId === requesterUserId) {
      return;
    }

    if (folder !== 'avatars') {
      throw new InvalidObjectPathException();
    }

    const isPublicCharacterAvatar =
      await this.characterRepository.existsPublicByAvatarReference(safePath);
    if (isPublicCharacterAvatar) {
      return;
    }

    const expectedAvatarUrl = resolveAvatarUrl('s3_storage', safePath);
    const isUserProfileAvatar =
      await this.userRepository.existsByAvatarUrl(expectedAvatarUrl);
    if (!isUserProfileAvatar) {
      throw new InvalidObjectPathException();
    }
  }

  private async loadReferenceImageDataUrl(
    userId: string,
    rawReferencePath: string | null | undefined,
  ): Promise<string | undefined> {
    const trimmedPath = rawReferencePath?.trim() ?? '';
    if (trimmedPath.length === 0) {
      return undefined;
    }

    const safePath = this.storageService.validateObjectPath(trimmedPath);
    const { ownerUserId } = this.parseObjectPath(safePath);
    if (ownerUserId !== userId) {
      throw new InvalidObjectPathException();
    }

    const referenceObject = await this.storageService.getObject(safePath);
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
