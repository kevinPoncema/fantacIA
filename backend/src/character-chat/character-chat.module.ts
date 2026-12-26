import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { SharedModule } from '../shared/shared.module';

@Module({
  imports: [SharedModule, AiModule],
})
export class CharacterChatModule {}
