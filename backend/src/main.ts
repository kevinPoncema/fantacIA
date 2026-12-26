import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrapApplication(): Promise<void> {
  const application = await NestFactory.create(AppModule);
  const configService = application.get(ConfigService);
  const logger = new Logger('Bootstrap');

  const nodeEnvironment = configService.get<string>('NODE_ENV', 'development');
  const listenPort = Number(configService.get<string>('PORT', '3000'));

  application.setGlobalPrefix('api');
  application.use(cookieParser());
  application.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  application.useGlobalFilters(new HttpExceptionFilter());

  if (nodeEnvironment !== 'production') {
    application.enableCors({
      origin: ['http://localhost:5173', 'http://localhost:8080'],
      credentials: true,
    });
  }

  await application.listen(listenPort, '0.0.0.0');
  logger.log(`Backend listening on port ${listenPort} (${nodeEnvironment})`);
}

void bootstrapApplication();
