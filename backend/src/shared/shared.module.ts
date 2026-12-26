import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { AesGcmService } from '../common/crypto/aes-gcm.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthController } from './controllers/auth.controller';
import { SettingsController } from './controllers/settings.controller';
import { AiCredential } from './entities/ai-credential.entity';
import { CharacterTag } from './entities/character-tag.entity';
import { Character } from './entities/character.entity';
import { ChatCharacter } from './entities/chat-character.entity';
import { Chat } from './entities/chat.entity';
import { LorebookEntry } from './entities/lorebook-entry.entity';
import { MemorySummary } from './entities/memory-summary.entity';
import { Message } from './entities/message.entity';
import { Persona } from './entities/persona.entity';
import { Session } from './entities/session.entity';
import { Tag } from './entities/tag.entity';
import { User } from './entities/user.entity';
import { AiCredentialRepository } from './repositories/ai-credential.repository';
import { SessionRepository } from './repositories/session.repository';
import { UserRepository } from './repositories/user.repository';
import { AuthService } from './services/auth.service';
import { SettingsService } from './services/settings.service';

const SHARED_ENTITIES = [
  User,
  Session,
  AiCredential,
  Persona,
  Tag,
  Character,
  CharacterTag,
  LorebookEntry,
  Chat,
  ChatCharacter,
  Message,
  MemorySummary,
];

@Module({
  imports: [
    AiModule,
    TypeOrmModule.forFeature(SHARED_ENTITIES),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        signOptions: {
          algorithm: 'HS256',
        },
      }),
    }),
  ],
  controllers: [AuthController, SettingsController],
  providers: [
    AesGcmService,
    JwtAuthGuard,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    UserRepository,
    SessionRepository,
    AiCredentialRepository,
    AuthService,
    SettingsService,
  ],
  exports: [
    AiModule,
    AesGcmService,
    JwtModule,
    JwtAuthGuard,
    SessionRepository,
    AiCredentialRepository,
  ],
})
export class SharedModule {}
