import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InvalidObjectPathException,
  MediaNotFoundException,
  MediaStorageUnavailableException,
  S3StorageDisabledException,
} from '../exceptions/media.exceptions';

const ALLOWED_PATH_PREFIXES = ['avatars/', 'references/'] as const;

export interface StoredObjectPayload {
  bodyBytes: Buffer;
  contentType: string;
}

@Injectable()
export class StorageService {
  private readonly isStorageEnabled: boolean;
  private readonly bucketName: string | null;
  private readonly s3Client: S3Client | null;

  constructor(private readonly configService: ConfigService) {
    this.isStorageEnabled = this.configService.get<boolean>('S3_ENABLED', false);

    if (!this.isStorageEnabled) {
      this.bucketName = null;
      this.s3Client = null;
      return;
    }

    this.bucketName = this.configService.getOrThrow<string>('S3_BUCKET');
    this.s3Client = new S3Client({
      endpoint: this.configService.getOrThrow<string>('S3_ENDPOINT'),
      region: this.configService.getOrThrow<string>('S3_REGION'),
      forcePathStyle: this.configService.get<boolean>('S3_FORCE_PATH_STYLE', true),
      credentials: {
        accessKeyId: this.configService.getOrThrow<string>('S3_ACCESS_KEY'),
        secretAccessKey: this.configService.getOrThrow<string>('S3_SECRET_KEY'),
      },
    });
  }

  isEnabled(): boolean {
    return this.isStorageEnabled;
  }

  assertEnabled(): void {
    if (!this.isStorageEnabled || !this.s3Client || !this.bucketName) {
      throw new S3StorageDisabledException();
    }
  }

  validateObjectPath(rawPath: string): string {
    const trimmedPath = rawPath.trim();
    this.assertNonEmptySafePath(trimmedPath);
    this.assertAllowedPathPrefix(trimmedPath);
    return trimmedPath;
  }

  async putObject(
    objectPath: string,
    bodyBytes: Buffer,
    contentType: string,
  ): Promise<void> {
    this.assertEnabled();
    const safeObjectPath = this.validateObjectPath(objectPath);

    try {
      await (this.s3Client as S3Client).send(
        new PutObjectCommand({
          Bucket: this.bucketName as string,
          Key: safeObjectPath,
          Body: bodyBytes,
          ContentType: contentType,
        }),
      );
    } catch {
      throw new MediaStorageUnavailableException('S3 putObject request failed');
    }
  }

  async getObject(rawObjectPath: string): Promise<StoredObjectPayload> {
    this.assertEnabled();
    const safeObjectPath = this.validateObjectPath(rawObjectPath);

    try {
      const response = await (this.s3Client as S3Client).send(
        new GetObjectCommand({
          Bucket: this.bucketName as string,
          Key: safeObjectPath,
        }),
      );

      if (!response.Body) {
        throw new MediaNotFoundException();
      }

      const byteArray = await response.Body.transformToByteArray();
      return {
        bodyBytes: Buffer.from(byteArray),
        contentType: response.ContentType ?? 'application/octet-stream',
      };
    } catch (caughtError: unknown) {
      if (caughtError instanceof MediaNotFoundException) {
        throw caughtError;
      }
      if (this.isNotFoundStorageError(caughtError)) {
        throw new MediaNotFoundException();
      }
      throw new MediaStorageUnavailableException('S3 getObject request failed');
    }
  }

  private isNotFoundStorageError(caughtError: unknown): boolean {
    if (typeof caughtError !== 'object' || caughtError === null) {
      return false;
    }

    const candidateError = caughtError as {
      name?: unknown;
      Code?: unknown;
      $metadata?: { httpStatusCode?: unknown };
    };
    const errorName =
      typeof candidateError.name === 'string' ? candidateError.name : '';
    const errorCode =
      typeof candidateError.Code === 'string' ? candidateError.Code : '';
    const httpStatusCode = candidateError.$metadata?.httpStatusCode;

    return (
      errorName === 'NoSuchKey' ||
      errorName === 'NotFound' ||
      errorCode === 'NoSuchKey' ||
      errorCode === 'NotFound' ||
      httpStatusCode === 404
    );
  }

  private assertNonEmptySafePath(candidatePath: string): void {
    const hasTraversal =
      candidatePath.includes('..') ||
      candidatePath.includes('\\') ||
      candidatePath.startsWith('/') ||
      candidatePath.includes('\0');

    if (candidatePath.length === 0 || hasTraversal) {
      throw new InvalidObjectPathException();
    }
  }

  private assertAllowedPathPrefix(candidatePath: string): void {
    const hasAllowedPrefix = ALLOWED_PATH_PREFIXES.some((prefix) =>
      candidatePath.startsWith(prefix),
    );
    if (!hasAllowedPrefix) {
      throw new InvalidObjectPathException();
    }
  }
}
