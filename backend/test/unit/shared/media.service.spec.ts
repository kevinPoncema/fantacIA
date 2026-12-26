import { ConfigService } from '@nestjs/config';
import type { AiService } from '../../../src/ai/services/ai.service';
import {
  CostAcknowledgementRequiredException,
  FileTooLargeException,
  InvalidObjectPathException,
  S3StorageDisabledException,
  UnsupportedMediaTypeException,
} from '../../../src/shared/exceptions/media.exceptions';
import type { CharacterRepository } from '../../../src/shared/repositories/character.repository';
import type { UserRepository } from '../../../src/shared/repositories/user.repository';
import type { AiCredentialResolverService } from '../../../src/shared/services/ai-credential-resolver.service';
import { MediaService } from '../../../src/shared/services/media.service';
import type { StorageService } from '../../../src/shared/services/storage.service';
import {
  VALID_JPEG_BYTES,
  VALID_PNG_BYTES,
  VALID_WEBP_BYTES,
} from '../../fixtures/sse-payloads.fixture';
import { TEST_OTHER_USER_ID, TEST_USER_ID } from '../../fixtures/users.fixture';

describe('MediaService', () => {
  function buildService(options?: {
    isS3Enabled?: boolean;
    maxUploadMb?: number;
    storageService?: Partial<StorageService>;
    aiService?: Partial<AiService>;
    characterRepository?: Partial<CharacterRepository>;
    userRepository?: Partial<UserRepository>;
  }) {
    const configService = {
      get: jest.fn((key: string, fallback?: unknown) =>
        key === 'MEDIA_MAX_UPLOAD_MB' ? (options?.maxUploadMb ?? 5) : fallback,
      ),
    } as unknown as ConfigService;

    const storageService = {
      assertEnabled: jest.fn(() => {
        if (options?.isS3Enabled === false) {
          throw new S3StorageDisabledException();
        }
      }),
      validateObjectPath: jest.fn((raw: string) => {
        if (
          raw.includes('..') ||
          (!raw.startsWith('avatars/') && !raw.startsWith('references/'))
        ) {
          throw new InvalidObjectPathException();
        }
        return raw;
      }),
      putObject: jest.fn().mockResolvedValue(undefined),
      getObject: jest.fn().mockResolvedValue({
        bodyBytes: VALID_PNG_BYTES,
        contentType: 'image/png',
      }),
      ...options?.storageService,
    } as unknown as StorageService;

    const aiService = {
      resolveActiveImageModel: jest.fn().mockReturnValue({
        modelKey: 'image-gen-default',
        providerModelId: 'black-forest-labs/flux.2-pro',
        modality: 'image',
        requiresApiKey: true,
      }),
      generateImage: jest.fn().mockResolvedValue({
        imageBytes: VALID_PNG_BYTES,
        mimeType: 'image/png',
        providerModelId: 'black-forest-labs/flux.2-pro',
        estimatedCostUsd: '0.02000000',
      }),
      ...options?.aiService,
    } as unknown as AiService;

    const aiCredentialResolverService = {
      resolveDecryptedApiKey: jest.fn().mockResolvedValue('sk-or-test-key'),
    } as unknown as AiCredentialResolverService;

    const characterRepository = {
      existsPublicByAvatarReference: jest.fn().mockResolvedValue(false),
      ...options?.characterRepository,
    } as unknown as CharacterRepository;

    const userRepository = {
      existsByAvatarUrl: jest.fn().mockResolvedValue(false),
      ...options?.userRepository,
    } as unknown as UserRepository;

    const mediaService = new MediaService(
      configService,
      storageService,
      aiService,
      aiCredentialResolverService,
      characterRepository,
      userRepository,
    );

    return {
      mediaService,
      storageService,
      aiService,
      characterRepository,
      userRepository,
    };
  }

  it('U-MED-01: uploads valid PNG, JPEG, and WEBP files under folder/userId/uuid.ext and returns relative URL', async () => {
    const { mediaService, storageService } = buildService();

    const pngResult = await mediaService.uploadImage(
      TEST_USER_ID,
      'character_avatar',
      {
        buffer: VALID_PNG_BYTES,
        mimetype: 'image/png',
        size: VALID_PNG_BYTES.length,
      },
    );
    expect(pngResult.avatarSource).toBe('s3_storage');
    expect(pngResult.objectPath).toMatch(
      new RegExp(`^avatars/${TEST_USER_ID}/.+\\.png$`),
    );
    expect(pngResult.url).toBe(
      `/api/media/object?path=${encodeURIComponent(pngResult.objectPath)}`,
    );

    const refResult = await mediaService.uploadImage(
      TEST_USER_ID,
      'character_reference',
      {
        buffer: VALID_JPEG_BYTES,
        mimetype: 'image/jpeg',
        size: VALID_JPEG_BYTES.length,
      },
    );
    expect(refResult.objectPath).toMatch(
      new RegExp(`^references/${TEST_USER_ID}/.+\\.jpg$`),
    );

    const webpResult = await mediaService.uploadImage(
      TEST_USER_ID,
      'user_avatar',
      {
        buffer: VALID_WEBP_BYTES,
        mimetype: 'image/webp',
        size: VALID_WEBP_BYTES.length,
      },
    );
    expect(webpResult.objectPath).toMatch(/\.webp$/);
    expect(storageService.putObject).toHaveBeenCalledTimes(3);
  });

  it('U-MED-02: generates AI image with costAcknowledged=true, persists to S3, and returns metadata and cost', async () => {
    const { mediaService, aiService, storageService } = buildService();

    const result = await mediaService.generateImage(TEST_USER_ID, {
      provider: 'openrouter',
      modelKey: 'image-gen-default',
      costAcknowledged: true,
      subjectPresentation: 'female',
      styleKey: 'flat_color_line_art',
      description: 'Armadura ligera de cuero oscuro.',
      referenceImageReference: `references/${TEST_USER_ID}/ref.png`,
    });

    expect(aiService.generateImage).toHaveBeenCalledWith(
      'openrouter',
      expect.objectContaining({
        providerModelId: 'black-forest-labs/flux.2-pro',
        prompt: expect.stringContaining('Line Art with Flat Colors'),
        referenceImageBase64: expect.stringMatching(/^data:image\/png;base64,/),
      }),
    );
    expect(storageService.putObject).toHaveBeenCalledTimes(1);
    expect(result.avatarSource).toBe('ai_generated');
    expect(result.estimatedCostUsd).toBe('0.02000000');
    expect(result.imageGenerationMeta).toEqual({
      subjectPresentation: 'female',
      description: 'Armadura ligera de cuero oscuro.',
      styleKey: 'flat_color_line_art',
      referenceImageReference: `references/${TEST_USER_ID}/ref.png`,
    });
  });

  it('U-MED-03: rejects generateImage when costAcknowledged=false before calling AiService', async () => {
    const { mediaService, aiService } = buildService();

    await expect(
      mediaService.generateImage(TEST_USER_ID, {
        provider: 'openrouter',
        modelKey: 'image-gen-default',
        costAcknowledged: false,
        subjectPresentation: 'male',
        styleKey: 'classic_bw_manga',
      }),
    ).rejects.toThrow(CostAcknowledgementRequiredException);

    expect(aiService.generateImage).not.toHaveBeenCalled();
  });

  it('U-MED-04: rejects missing file, unsupported MIME type (svg), and oversized file', async () => {
    const { mediaService } = buildService({ maxUploadMb: 5 });

    await expect(
      mediaService.uploadImage(TEST_USER_ID, 'character_avatar', undefined),
    ).rejects.toThrow(UnsupportedMediaTypeException);

    await expect(
      mediaService.uploadImage(TEST_USER_ID, 'character_avatar', {
        buffer: Buffer.from('<svg></svg>'),
        mimetype: 'image/svg+xml',
        size: 11,
      }),
    ).rejects.toThrow(UnsupportedMediaTypeException);

    await expect(
      mediaService.uploadImage(TEST_USER_ID, 'character_avatar', {
        buffer: VALID_PNG_BYTES,
        mimetype: 'image/png',
        size: 6 * 1024 * 1024,
      }),
    ).rejects.toThrow(FileTooLargeException);
  });

  it('U-MED-05 [REG-SEC-01]: blocks IDOR on foreign references and private avatars while allowing public character avatars', async () => {
    const { mediaService, characterRepository } = buildService();

    await expect(
      mediaService.getObject(
        TEST_OTHER_USER_ID,
        `references/${TEST_USER_ID}/ref.png`,
      ),
    ).rejects.toThrow(InvalidObjectPathException);

    await expect(
      mediaService.getObject(
        TEST_OTHER_USER_ID,
        `avatars/${TEST_USER_ID}/private.png`,
      ),
    ).rejects.toThrow(InvalidObjectPathException);

    await expect(
      mediaService.generateImage(TEST_OTHER_USER_ID, {
        provider: 'openrouter',
        modelKey: 'image-gen-default',
        costAcknowledged: true,
        subjectPresentation: 'female',
        styleKey: 'vibrant_cartoon',
        referenceImageReference: `references/${TEST_USER_ID}/ref.png`,
      }),
    ).rejects.toThrow(InvalidObjectPathException);

    (
      characterRepository.existsPublicByAvatarReference as jest.Mock
    ).mockResolvedValueOnce(true);
    await expect(
      mediaService.getObject(
        TEST_OTHER_USER_ID,
        `avatars/${TEST_USER_ID}/public.png`,
      ),
    ).resolves.toMatchObject({ contentType: 'image/png' });
  });

  it('U-MED-06 [REG-SEC-04]: rejects spoofed MIME types whose magic bytes do not match declared mimetype', async () => {
    const { mediaService } = buildService();

    await expect(
      mediaService.uploadImage(TEST_USER_ID, 'character_avatar', {
        buffer: Buffer.from('<html><script>alert(1)</script></html>'),
        mimetype: 'image/png',
        size: 38,
      }),
    ).rejects.toThrow(UnsupportedMediaTypeException);
  });
});
