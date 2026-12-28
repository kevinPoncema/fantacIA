import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.types';
import { openSseStreamSession } from '../../common/types/sse-writer.helper';
import { ContinueInNewChatDto } from '../../shared/dto/chat.dto';
import {
  CreateDiceRollDto,
  CreateRoleplayChatDto,
  EditLastRoleplayUserMessageDto,
  ExecuteRoleplayTurnDto,
  RetryRoleplayTurnDto,
  UpdateGameStateDto,
} from '../dto/roleplay.dto';
import { type SignedDiceRollResult } from '../services/dice.service';
import {
  GameStateService,
  type GameStateView,
} from '../services/game-state.service';
import { RoleplayTurnService } from '../services/roleplay-turn.service';

@Controller('roleplay/chats')
export class RoleplayController {
  constructor(
    private readonly roleplayTurnService: RoleplayTurnService,
    private readonly gameStateService: GameStateService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createChat(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CreateRoleplayChatDto,
  ) {
    return this.roleplayTurnService.createChat(currentUser.userId, dto);
  }

  @Post(':chatId/continue')
  @HttpCode(HttpStatus.CREATED)
  continueInNewChat(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: ContinueInNewChatDto,
  ) {
    return this.roleplayTurnService.continueInNewChat(
      currentUser.userId,
      chatId,
      dto,
    );
  }

  @Get(':chatId/game-state')
  getGameState(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
  ): Promise<GameStateView> {
    return this.gameStateService.getGameState(currentUser.userId, chatId);
  }

  @Patch(':chatId/game-state')
  updateGameState(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: UpdateGameStateDto,
  ): Promise<GameStateView> {
    return this.gameStateService.updateGameStateManually(
      currentUser.userId,
      chatId,
      dto,
    );
  }

  @Post(':chatId/dice-rolls')
  @HttpCode(HttpStatus.CREATED)
  rollDice(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: CreateDiceRollDto,
  ): Promise<SignedDiceRollResult> {
    return this.roleplayTurnService.rollDice(currentUser.userId, chatId, dto);
  }

  @Post(':chatId/turns/stream')
  streamTurn(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: ExecuteRoleplayTurnDto,
    @Res() response: Response,
  ): Promise<void> {
    return this.roleplayTurnService.streamNewTurn(
      currentUser.userId,
      chatId,
      dto.content,
      dto.rollToken,
      () => openSseStreamSession(response),
    );
  }

  @Post(':chatId/turns/retry/stream')
  retryTurnStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: RetryRoleplayTurnDto,
    @Res() response: Response,
  ): Promise<void> {
    return this.roleplayTurnService.streamRetryTurn(
      currentUser.userId,
      chatId,
      dto?.rollToken,
      () => openSseStreamSession(response),
    );
  }

  @Post(':chatId/turns/regenerate/stream')
  regenerateTurnStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res() response: Response,
  ): Promise<void> {
    return this.roleplayTurnService.streamRegenerateTurn(
      currentUser.userId,
      chatId,
      () => openSseStreamSession(response),
    );
  }

  @Post(':chatId/turns/continue/stream')
  continueTurnStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res() response: Response,
  ): Promise<void> {
    return this.roleplayTurnService.streamContinueTurn(
      currentUser.userId,
      chatId,
      () => openSseStreamSession(response),
    );
  }

  @Patch(':chatId/turns/last-user')
  editLastUserTurn(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: EditLastRoleplayUserMessageDto,
  ) {
    return this.roleplayTurnService.editLastUserTurn(
      currentUser.userId,
      chatId,
      dto,
    );
  }
}
