import {
  BadRequestException,
  ValidationPipe,
  type INestApplication,
  type ValidationError,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import type { AddressInfo } from 'node:net';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { validateEnvironment } from '../../src/config/env.validation';
import type { DomainErrorDetail } from '../../src/common/exceptions/domain.exception';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';
import { requestIdMiddleware } from '../../src/common/middleware/request-id.middleware';
import { StorageService } from '../../src/shared/services/storage.service';
import {
  ensureTestMigrationsApplied,
  truncateAllTestTables,
} from './database-reset.helper';
import { loadTestEnvFile } from './env-loader.helper';
import { MockAiServer } from './mock-ai-server.helper';
import { attachMockS3Client, InMemoryS3Client } from './mock-s3.helper';

function flattenValidationErrors(
  validationErrors: ValidationError[],
  parentPath = '',
): DomainErrorDetail[] {
  const details: DomainErrorDetail[] = [];

  for (const error of validationErrors) {
    const fieldPath = parentPath
      ? `${parentPath}.${error.property}`
      : error.property;

    if (error.constraints) {
      for (const reason of Object.values(error.constraints)) {
        details.push({ field: fieldPath, reason });
      }
    }

    if (error.children && error.children.length > 0) {
      details.push(...flattenValidationErrors(error.children, fieldPath));
    }
  }

  return details;
}

export interface CreateTestAppOptions {
  envOverrides?: Record<string, string>;
  withMockAiServer?: boolean;
  withMockS3?: boolean;
  runMigrations?: boolean;
}

export interface TestAppContext {
  app: INestApplication;
  baseUrl: string;
  dataSource: DataSource;
  mockAiServer: MockAiServer | null;
  mockS3Client: InMemoryS3Client | null;
  resetDatabase: () => Promise<void>;
  close: () => Promise<void>;
}

export async function createIntegrationTestApp(
  options: CreateTestAppOptions = {},
): Promise<TestAppContext> {
  const previousEnvSnapshot: Record<string, string | undefined> = {};
  const loadedDefaults = loadTestEnvFile(true);

  let mockAiServer: MockAiServer | null = null;
  if (options.withMockAiServer) {
    mockAiServer = new MockAiServer();
    await mockAiServer.start();
    mockAiServer.installOpenRouterFetchProxy();
  }

  const effectiveOverrides: Record<string, string> = {
    ...(mockAiServer
      ? { OLLAMA_BASE_URL: mockAiServer.getOllamaV1BaseUrl() }
      : {}),
    ...(options.envOverrides ?? {}),
  };

  for (const [key, value] of Object.entries(effectiveOverrides)) {
    previousEnvSnapshot[key] = process.env[key];
    process.env[key] = value;
  }

  const validatedEnv = validateEnvironment(process.env);
  const validatedRecord = validatedEnv as unknown as Record<string, unknown>;
  const validatedConfigService = {
    get: <T>(key: string, defaultValue?: T): T => {
      const value = validatedRecord[key];
      return (value === undefined ? defaultValue : value) as T;
    },
    getOrThrow: <T>(key: string): T => {
      const value = validatedRecord[key];
      if (value === undefined) {
        throw new Error(`Missing validated config key: ${key}`);
      }
      return value as T;
    },
  } as unknown as ConfigService;

  const testingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(ConfigService)
    .useValue(validatedConfigService)
    .compile();

  const app = testingModule.createNestApplication({
    logger: ['error'],
  });

  app.setGlobalPrefix('api');
  app.use(requestIdMiddleware);
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (validationErrors: ValidationError[]) =>
        new BadRequestException({
          code: 'validation_error',
          message: 'Los datos enviados no son válidos.',
          details: flattenValidationErrors(validationErrors),
        }),
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  let mockS3Client: InMemoryS3Client | null = null;
  if (options.withMockS3) {
    const storageService = app.get(StorageService);
    if (storageService.isEnabled()) {
      mockS3Client = new InMemoryS3Client();
      attachMockS3Client(storageService, mockS3Client);
    }
  }

  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const dataSource = app.get(DataSource);

  if (options.runMigrations !== false) {
    await ensureTestMigrationsApplied(dataSource);
  }

  const close = async (): Promise<void> => {
    await app.close();
    if (mockAiServer) {
      await mockAiServer.close();
    }
    for (const key of Object.keys(effectiveOverrides)) {
      const priorValue = previousEnvSnapshot[key];
      if (priorValue === undefined) {
        if (loadedDefaults[key] !== undefined) {
          process.env[key] = loadedDefaults[key];
        } else {
          delete process.env[key];
        }
      } else {
        process.env[key] = priorValue;
      }
    }
  };

  return {
    app,
    baseUrl,
    dataSource,
    mockAiServer,
    mockS3Client,
    resetDatabase: () => truncateAllTestTables(dataSource),
    close,
  };
}
