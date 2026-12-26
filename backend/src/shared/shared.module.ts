import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { AesGcmService } from '../common/crypto/aes-gcm.service';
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
  imports: [AiModule, TypeOrmModule.forFeature(SHARED_ENTITIES)],
  providers: [AesGcmService],
  exports: [AiModule, AesGcmService],
})
export class SharedModule {}
