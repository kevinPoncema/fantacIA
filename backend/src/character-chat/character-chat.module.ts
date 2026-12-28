import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { SharedModule } from '../shared/shared.module';
import { CharacterChatController } from './controllers/character-chat.controller';
import { CharacterChatTurnService } from './services/character-chat-turn.service';

@Module({
  imports: [SharedModule, AiModule],
  controllers: [CharacterChatController],
  providers: [CharacterChatTurnService],
  exports: [CharacterChatTurnService],
})
export class CharacterChatModule {}
