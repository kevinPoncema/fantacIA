import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from './ai/ai.module';
import { CharacterChatModule } from './character-chat/character-chat.module';
import { validateEnvironment } from './config/env.validation';
import { McpModule } from './mcp/mcp.module';
import { RoleplayModule } from './roleplay/roleplay.module';
import { SharedModule } from './shared/shared.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env', '.env'],
      validate: validateEnvironment,
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const nodeEnvironment = configService.get<string>('NODE_ENV', 'development');
        const shouldSynchronize =
          configService.get<boolean>('DB_SYNC', false) &&
          nodeEnvironment !== 'production';

        return {
          type: 'postgres' as const,
          host: configService.getOrThrow<string>('DB_HOST'),
          port: configService.getOrThrow<number>('DB_PORT'),
          username: configService.getOrThrow<string>('POSTGRES_USER'),
          password: configService.getOrThrow<string>('POSTGRES_PASSWORD'),
          database: configService.getOrThrow<string>('POSTGRES_DB'),
          uuidExtension: 'pgcrypto' as const,
          entities: [__dirname + '/**/*.entity{.ts,.js}'],
          migrations: [__dirname + '/database/migrations/*{.ts,.js}'],
          synchronize: shouldSynchronize,
          logging: nodeEnvironment === 'development' ? ['error', 'warn'] : ['error'],
        };
      },
    }),
    AiModule,
    SharedModule,
    CharacterChatModule,
    RoleplayModule,
    McpModule,
  ],
})
export class AppModule {}
