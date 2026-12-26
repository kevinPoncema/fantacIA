import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { SharedModule } from '../shared/shared.module';
import { GameState } from './entities/game-state.entity';

@Module({
  imports: [SharedModule, AiModule, TypeOrmModule.forFeature([GameState])],
})
export class RoleplayModule {}
