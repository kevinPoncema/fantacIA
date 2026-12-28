import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { SharedModule } from '../shared/shared.module';
import { RoleplayController } from './controllers/roleplay.controller';
import { GameState } from './entities/game-state.entity';
import { GameStateRepository } from './repositories/game-state.repository';
import { DiceService } from './services/dice.service';
import { GameStateService } from './services/game-state.service';
import { RoleplayStatePatchService } from './services/roleplay-state-patch.service';
import { RoleplayTurnService } from './services/roleplay-turn.service';

@Module({
  imports: [SharedModule, AiModule, TypeOrmModule.forFeature([GameState])],
  controllers: [RoleplayController],
  providers: [
    GameStateRepository,
    GameStateService,
    RoleplayStatePatchService,
    DiceService,
    RoleplayTurnService,
  ],
  exports: [GameStateService, RoleplayTurnService],
})
export class RoleplayModule {}
