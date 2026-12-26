import { ConfigService } from '@nestjs/config';
import type { AiService } from '../../ai/services/ai.service';
import {
  CostAcknowledgementRequiredException,
  FileTooLargeException,
  InvalidObjectPathException,
  MediaNotFoundException,
  MediaStorageUnavailableException,
  S3StorageDisabledException,
  UnsupportedMediaTypeException,
} from '../exceptions/media.exceptions';
import type { CharacterRepository } from '../repositories/character.repository';
import type { UserRepository } from '../repositories/user.repository';
import type { AiCredentialResolverService } from './ai-credential-resolver.service';
import { MediaService } from './media.service';
import { StorageService } from './storage.service';

const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_JPEG_BUFFER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_WEBP_BUFFER = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

function createConfigService(values: Record<string, unknown>): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
    getOrThrow: jest.fn((key: string) => {
      if (!(key in values)) {
        throw new Error(`Missing config ${key}`);
      }
      return values[key];
    }),
  } as unknown as ConfigService;
}

describe('StorageService and MediaService', () => {
  describe('StorageService', () => {
    it('throws 403 s3_storage_disabled when S3_ENABLED=false', async () => {
      const storageService = new StorageService(
        createConfigService({ S3_ENABLED: false }),
      );

      expect(() => storageService.assertEnabled()).toThrow(
        S3StorageDisabledException,
      );
      await expect(
        storageService.getObject('avatars/user-1/pic.png'),
      ).rejects.toThrow(S3StorageDisabledException);
    });

    it('rejects path traversal and disallowed prefixes', () => {
      const storageService = new StorageService(
        createConfigService({ S3_ENABLED: false }),
      );

      expect(() => storageService.validateObjectPath('../secret.png')).toThrow(
        InvalidObjectPathException,
      );
      expect(() =>
        storageService.validateObjectPath('avatars/user-1/../../etc/passwd'),
      ).toThrow(InvalidObjectPathException);
      expect(() =>
        storageService.validateObjectPath('/avatars/user-1/pic.png'),
      ).toThrow(InvalidObjectPathException);
      expect(() =>
        storageService.validateObjectPath('private/user-1/pic.png'),
      ).toThrow(InvalidObjectPathException);
      expect(
        storageService.validateObjectPath('avatars/user-1/pic.png'),
      ).toBe('avatars/user-1/pic.png');
    });

    it('maps NoSuchKey to MediaNotFoundException and network failures to MediaStorageUnavailableException', async () => {
      const storageService = new StorageService(
        createConfigService({
          S3_ENABLED: true,
          S3_ENDPOINT: 'http://127.0.0.1:9000',
          S3_REGION: 'us-east-1',
          S3_BUCKET: 'fantacia',
          S3_ACCESS_KEY: 'minio',
          S3_SECRET_KEY: 'miniosecret',
          S3_FORCE_PATH_STYLE: true,
        }),
      );

      const mockSend = jest
        .fn()
        .mockRejectedValueOnce({ name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } })
        .mockRejectedValueOnce(new Error('ECONNREFUSED'));
      (storageService as unknown as { s3Client: { send: jest.Mock } }).s3Client = {
        send: mockSend,
      };

      await expect(
        storageService.getObject('avatars/user-1/missing.png'),
      ).rejects.toThrow(MediaNotFoundException);

      await expect(
        storageService.getObject('avatars/user-1/down.png'),
      ).rejects.toThrow(MediaStorageUnavailableException);
    });
  });

  describe('MediaService', () => {
    function buildMediaService(overrides?: {
      isS3Enabled?: boolean;
      maxUploadMb?: number;
      characterRepository?: Partial<CharacterRepository>;
      userRepository?: Partial<UserRepository>;
      aiService?: Partial<AiService>;
      storageService?: Partial<StorageService>;
    }) {
      const configService = createConfigService({
        MEDIA_MAX_UPLOAD_MB: overrides?.maxUploadMb ?? 1,
      });
      const storageService = {
        assertEnabled: jest.fn(() => {
          if (overrides?.isS3Enabled === false) {
            throw new S3StorageDisabledException();
          }
        }),
        validateObjectPath: jest.fn((raw: string) => {
          if (raw.includes('..') || !raw.startsWith('avatars/') && !raw.startsWith('references/')) {
            throw new InvalidObjectPathException();
          }
          return raw;
        }),
        putObject: jest.fn().mockResolvedValue(undefined),
        getObject: jest.fn().mockResolvedValue({
          bodyBytes: VALID_PNG_BUFFER,
          contentType: 'image/png',
        }),
        ...overrides?.storageService,
      } as unknown as StorageService;

      const aiService = {
        resolveActiveImageModel: jest.fn().mockReturnValue({
          modelKey: 'image-gen-default',
          providerModelId: 'black-forest-labs/flux.2-pro',
          modality: 'image',
          requiresApiKey: true,
        }),
        generateImage: jest.fn().mockResolvedValue({
          imageBytes: VALID_PNG_BUFFER,
          mimeType: 'image/png',
          providerModelId: 'black-forest-labs/flux.2-pro',
          estimatedCostUsd: '0.02000000',
        }),
        ...overrides?.aiService,
      } as unknown as AiService;

      const aiCredentialResolverService = {
        resolveDecryptedApiKey: jest.fn().mockResolvedValue('sk-or-test'),
      } as unknown as AiCredentialResolverService;

      const characterRepository = {
        existsPublicByAvatarReference: jest.fn().mockResolvedValue(false),
        ...overrides?.characterRepository,
      } as unknown as CharacterRepository;

      const userRepository = {
        existsByAvatarUrl: jest.fn().mockResolvedValue(false),
        ...overrides?.userRepository,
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

    it('validates magic bytes for PNG, JPEG, and WEBP and rejects spoofed MIME types', async () => {
      const { mediaService } = buildMediaService();

      await expect(
        mediaService.uploadImage('user-1', 'character_avatar', {
          buffer: VALID_PNG_BUFFER,
          mimetype: 'image/png',
          size: VALID_PNG_BUFFER.length,
        }),
      ).resolves.toMatchObject({ mimeType: 'image/png' });

      await expect(
        mediaService.uploadImage('user-1', 'character_avatar', {
          buffer: VALID_JPEG_BUFFER,
          mimetype: 'image/jpeg',
          size: VALID_JPEG_BUFFER.length,
        }),
      ).resolves.toMatchObject({ mimeType: 'image/jpeg' });

      await expect(
        mediaService.uploadImage('user-1', 'character_avatar', {
          buffer: VALID_WEBP_BUFFER,
          mimetype: 'image/webp',
          size: VALID_WEBP_BUFFER.length,
        }),
      ).resolves.toMatchObject({ mimeType: 'image/webp' });

      await expect(
        mediaService.uploadImage('user-1', 'character_avatar', {
          buffer: Buffer.from('<html>not a png</html>'),
          mimetype: 'image/png',
          size: 22,
        }),
      ).rejects.toThrow(UnsupportedMediaTypeException);

      await expect(
        mediaService.uploadImage('user-1', 'character_avatar', {
          buffer: VALID_PNG_BUFFER,
          mimetype: 'image/png',
          size: 2 * 1024 * 1024,
        }),
      ).rejects.toThrow(FileTooLargeException);
    });

    it('blocks IDOR on private objects and foreign reference images while allowing public character avatars', async () => {
      const { mediaService, characterRepository } = buildMediaService();

      await expect(
        mediaService.getObject('user-1', 'references/user-2/secret.png'),
      ).rejects.toThrow(InvalidObjectPathException);

      await expect(
        mediaService.getObject('user-1', 'avatars/user-2/private.png'),
      ).rejects.toThrow(InvalidObjectPathException);

      (
        characterRepository.existsPublicByAvatarReference as jest.Mock
      ).mockResolvedValueOnce(true);
      await expect(
        mediaService.getObject('user-1', 'avatars/user-2/public.png'),
      ).resolves.toMatchObject({ contentType: 'image/png' });

      await expect(
        mediaService.generateImage('user-1', {
          provider: 'openrouter',
          modelKey: 'image-gen-default',
          costAcknowledged: true,
          subjectPresentation: 'female',
          styleKey: 'flat_color_line_art',
          referenceImageReference: 'references/user-2/private-ref.png',
        }),
      ).rejects.toThrow(InvalidObjectPathException);
    });

    it('rejects image generation without costAcknowledged=true or when S3 is disabled', async () => {
      const { mediaService } = buildMediaService();

      await expect(
        mediaService.generateImage('user-1', {
          provider: 'openrouter',
          modelKey: 'image-gen-default',
          costAcknowledged: false,
          subjectPresentation: 'male',
          styleKey: 'classic_bw_manga',
        }),
      ).rejects.toThrow(CostAcknowledgementRequiredException);

      const disabled = buildMediaService({ isS3Enabled: false });
      await expect(
        disabled.mediaService.generateImage('user-1', {
          provider: 'openrouter',
          modelKey: 'image-gen-default',
          costAcknowledged: true,
          subjectPresentation: 'male',
          styleKey: 'classic_bw_manga',
        }),
      ).rejects.toThrow(S3StorageDisabledException);
    });
  });
});
