import {
  BadRequestException,
  Logger,
  ValidationPipe,
  type ValidationError,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import type { DomainErrorDetail } from './common/exceptions/domain.exception';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { requestIdMiddleware } from './common/middleware/request-id.middleware';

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

async function bootstrapApplication(): Promise<void> {
  const application = await NestFactory.create(AppModule, {
    bodyParser: false,
  });
  const configService = application.get(ConfigService);
  const logger = new Logger('Bootstrap');

  const nodeEnvironment = configService.get<string>('NODE_ENV', 'development');
  const listenPort = Number(configService.get<string>('PORT', '3000'));

  application.setGlobalPrefix('api');
  application.use(requestIdMiddleware);
  application.use(json({ limit: '10mb' }));
  application.use(urlencoded({ extended: true, limit: '10mb' }));
  application.use(cookieParser());
  application.useGlobalPipes(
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
  application.useGlobalFilters(new HttpExceptionFilter());

  if (nodeEnvironment !== 'production') {
    application.enableCors({
      origin: ['http://localhost:5173', 'http://localhost:8080'],
      credentials: true,
      allowedHeaders: [
        'Authorization',
        'Content-Type',
        'Accept',
        'X-Request-Id',
        'Mcp-Session-Id',
        'MCP-Protocol-Version',
      ],
      exposedHeaders: ['X-Request-Id', 'Mcp-Session-Id'],
    });
  }

  await application.listen(listenPort, '0.0.0.0');
  logger.log(`Backend listening on port ${listenPort} (${nodeEnvironment})`);
}

void bootstrapApplication();
