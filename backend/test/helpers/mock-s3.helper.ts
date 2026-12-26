import {
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import type { StorageService } from '../../src/shared/services/storage.service';

export interface MockStoredObject {
  body: Buffer;
  contentType: string;
}

export class InMemoryS3Client {
  private readonly objectsByKey = new Map<string, MockStoredObject>();
  public nextPutError: unknown = null;
  public nextGetError: unknown = null;

  async send(command: unknown): Promise<unknown> {
    if (command instanceof PutObjectCommand) {
      return this.handlePutObject(command);
    }
    if (command instanceof GetObjectCommand) {
      return this.handleGetObject(command);
    }
    throw new Error('Unsupported S3 command in InMemoryS3Client');
  }

  getStoredObject(objectKey: string): MockStoredObject | undefined {
    return this.objectsByKey.get(objectKey);
  }

  setStoredObject(
    objectKey: string,
    body: Buffer,
    contentType: string,
  ): void {
    this.objectsByKey.set(objectKey, { body, contentType });
  }

  clear(): void {
    this.objectsByKey.clear();
    this.nextPutError = null;
    this.nextGetError = null;
  }

  private handlePutObject(command: PutObjectCommand): Record<string, unknown> {
    if (this.nextPutError !== null) {
      const errorToThrow = this.nextPutError;
      this.nextPutError = null;
      throw errorToThrow;
    }

    const key = command.input.Key;
    const rawBody = command.input.Body;
    const contentType = command.input.ContentType ?? 'application/octet-stream';

    if (!key || !rawBody) {
      throw new Error('Invalid PutObjectCommand input');
    }

    const bodyBuffer = Buffer.isBuffer(rawBody)
      ? rawBody
      : Buffer.from(rawBody as Uint8Array);
    this.objectsByKey.set(key, { body: bodyBuffer, contentType });
    return {};
  }

  private handleGetObject(command: GetObjectCommand): Record<string, unknown> {
    if (this.nextGetError !== null) {
      const errorToThrow = this.nextGetError;
      this.nextGetError = null;
      throw errorToThrow;
    }

    const key = command.input.Key ?? '';
    const stored = this.objectsByKey.get(key);
    if (!stored) {
      throw {
        name: 'NoSuchKey',
        Code: 'NoSuchKey',
        $metadata: { httpStatusCode: 404 },
      };
    }

    return {
      ContentType: stored.contentType,
      Body: {
        transformToByteArray: async () => new Uint8Array(stored.body),
      },
    };
  }
}

export function attachMockS3Client(
  storageService: StorageService,
  mockClient: InMemoryS3Client,
): void {
  const internalStorage = storageService as unknown as {
    s3Client: S3Client | null;
  };
  internalStorage.s3Client = mockClient as unknown as S3Client;
}
