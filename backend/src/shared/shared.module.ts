import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { MulterModule } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { AesGcmService } from '../common/crypto/aes-gcm.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthController } from './controllers/auth.controller';
import { BackupController } from './controllers/backup.controller';
import { CharactersController } from './controllers/characters.controller';
import { ChatCharactersController } from './controllers/chat-characters.controller';
import { ChatsController } from './controllers/chats.controller';
import { LorebookController } from './controllers/lorebook.controller';
import { MediaController } from './controllers/media.controller';
import { PersonasController } from './controllers/personas.controller';
import { SettingsController } from './controllers/settings.controller';
import { TagsController } from './controllers/tags.controller';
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
import { BackupRepository } from './repositories/backup.repository';
import { CharacterRepository } from './repositories/character.repository';
import { ChatCharacterRepository } from './repositories/chat-character.repository';
import { ChatRepository } from './repositories/chat.repository';
import { LorebookEntryRepository } from './repositories/lorebook-entry.repository';
import { MemorySummaryRepository } from './repositories/memory-summary.repository';
import { MessageRepository } from './repositories/message.repository';
import { PersonaRepository } from './repositories/persona.repository';
import { SessionRepository } from './repositories/session.repository';
import { SystemSeedRepository } from './repositories/system-seed.repository';
import { TagRepository } from './repositories/tag.repository';
import { UserRepository } from './repositories/user.repository';
import { AiCredentialResolverService } from './services/ai-credential-resolver.service';
import { AuthService } from './services/auth.service';
import { BackupService } from './services/backup.service';
import { CharacterService } from './services/character.service';
import { ChatBaseService } from './services/chat-base.service';
import { ChatGenerationLockService } from './services/chat-generation-lock.service';
import { LorebookMatcherService } from './services/lorebook-matcher.service';
import { LorebookService } from './services/lorebook.service';
import { MediaService } from './services/media.service';
import { MemoryCompactionService } from './services/memory-compaction.service';
import { PersonaService } from './services/persona.service';
import { SettingsService } from './services/settings.service';
import { StorageService } from './services/storage.service';
import { SystemSeederService } from './services/system-seeder.service';
import { TagService } from './services/tag.service';
import { TurnStreamSupportService } from './services/turn-stream-support.service';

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
        verifyOptions: {
          algorithms: ['HS256'],
        },
      }),
    }),
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const maxUploadMb = configService.get<number>('MEDIA_MAX_UPLOAD_MB', 5);
        return {
          limits: {
            fileSize: maxUploadMb * 1024 * 1024,
            files: 1,
          },
        };
      },
    }),
  ],
  controllers: [
    AuthController,
    SettingsController,
    PersonasController,
    TagsController,
    CharactersController,
    LorebookController,
    MediaController,
    ChatsController,
    ChatCharactersController,
    BackupController,
  ],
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
    PersonaRepository,
    TagRepository,
    CharacterRepository,
    LorebookEntryRepository,
    ChatRepository,
    ChatCharacterRepository,
    MessageRepository,
    MemorySummaryRepository,
    BackupRepository,
    SystemSeedRepository,
    AiCredentialResolverService,
    AuthService,
    SettingsService,
    PersonaService,
    TagService,
    CharacterService,
    LorebookService,
    LorebookMatcherService,
    StorageService,
    MediaService,
    MemoryCompactionService,
    ChatBaseService,
    ChatGenerationLockService,
    TurnStreamSupportService,
    BackupService,
    SystemSeederService,
  ],
  exports: [
    AiModule,
    AesGcmService,
    JwtModule,
    JwtAuthGuard,
    SessionRepository,
    AiCredentialRepository,
    PersonaRepository,
    CharacterRepository,
    LorebookEntryRepository,
    ChatRepository,
    ChatCharacterRepository,
    MessageRepository,
    MemorySummaryRepository,
    AiCredentialResolverService,
    AuthService,
    PersonaService,
    TagService,
    CharacterService,
    LorebookService,
    LorebookMatcherService,
    StorageService,
    MediaService,
    ChatBaseService,
    MemoryCompactionService,
    ChatGenerationLockService,
    TurnStreamSupportService,
    BackupService,
  ],
})
export class SharedModule {}
