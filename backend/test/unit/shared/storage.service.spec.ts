import { ConfigService } from '@nestjs/config';
import {
  InvalidObjectPathException,
  MediaNotFoundException,
  MediaStorageUnavailableException,
  S3StorageDisabledException,
} from '../../../src/shared/exceptions/media.exceptions';
import { StorageService } from '../../../src/shared/services/storage.service';
import { VALID_PNG_BYTES } from '../../fixtures/sse-payloads.fixture';
import {
  attachMockS3Client,
  InMemoryS3Client,
} from '../../helpers/mock-s3.helper';

function createConfig(values: Record<string, unknown>): ConfigService {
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

function createEnabledStorageService() {
  const storageService = new StorageService(
    createConfig({
      S3_ENABLED: true,
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'fantacia-test',
      S3_ACCESS_KEY: 'test-key',
      S3_SECRET_KEY: 'test-secret',
      S3_FORCE_PATH_STYLE: true,
    }),
  );
  const mockS3 = new InMemoryS3Client();
  attachMockS3Client(storageService, mockS3);
  return { storageService, mockS3 };
}

describe('StorageService', () => {
  it('U-STR-01: accepts and trims valid relative paths under avatars/ and references/', () => {
    const { storageService } = createEnabledStorageService();

    expect(
      storageService.validateObjectPath('  avatars/user-1/pic.webp  '),
    ).toBe('avatars/user-1/pic.webp');
    expect(
      storageService.validateObjectPath('references/user-1/ref.png'),
    ).toBe('references/user-1/ref.png');
  });

  it('U-STR-02: throws S3StorageDisabledException on assertEnabled, putObject, and getObject when S3_ENABLED=false', async () => {
    const disabledService = new StorageService(
      createConfig({ S3_ENABLED: false }),
    );

    expect(disabledService.isEnabled()).toBe(false);
    expect(() => disabledService.assertEnabled()).toThrow(
      S3StorageDisabledException,
    );
    await expect(
      disabledService.putObject(
        'avatars/user-1/a.png',
        VALID_PNG_BYTES,
        'image/png',
      ),
    ).rejects.toThrow(S3StorageDisabledException);
    await expect(
      disabledService.getObject('avatars/user-1/a.png'),
    ).rejects.toThrow(S3StorageDisabledException);
  });

  it('U-STR-03: rejects path traversal, backslashes, absolute paths, null bytes, empty strings, and disallowed prefixes', () => {
    const { storageService } = createEnabledStorageService();
    const invalidPaths = [
      '../etc/passwd',
      'avatars/../secret.png',
      '/avatars/user-1/a.png',
      'avatars\\user-1\\a.png',
      'avatars/user-1/a\0b.png',
      'other/user-1/a.png',
      '',
      '   ',
    ];

    for (const badPath of invalidPaths) {
      expect(() => storageService.validateObjectPath(badPath)).toThrow(
        InvalidObjectPathException,
      );
    }
  });

  it('U-STR-04 [REG-LOG-11]: maps NoSuchKey to MediaNotFoundException (404) and other AWS SDK errors to MediaStorageUnavailableException (503)', async () => {
    const { storageService, mockS3 } = createEnabledStorageService();

    await storageService.putObject(
      'avatars/user-1/ok.png',
      VALID_PNG_BYTES,
      'image/png',
    );
    const loaded = await storageService.getObject('avatars/user-1/ok.png');
    expect(loaded.contentType).toBe('image/png');
    expect(loaded.bodyBytes.equals(VALID_PNG_BYTES)).toBe(true);

    await expect(
      storageService.getObject('avatars/user-1/missing.png'),
    ).rejects.toThrow(MediaNotFoundException);

    mockS3.nextGetError = {
      name: 'AccessDenied',
      $metadata: { httpStatusCode: 403 },
    };
    await expect(
      storageService.getObject('avatars/user-1/ok.png'),
    ).rejects.toThrow(MediaStorageUnavailableException);

    mockS3.nextPutError = new Error('ETIMEDOUT');
    await expect(
      storageService.putObject(
        'avatars/user-1/fail.png',
        VALID_PNG_BYTES,
        'image/png',
      ),
    ).rejects.toThrow(MediaStorageUnavailableException);
  });
});
