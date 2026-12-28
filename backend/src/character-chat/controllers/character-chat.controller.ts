import {
  Body,
  Controller,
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
  CreateStandardChatDto,
  EditLastUserMessageDto,
  SendMessageDto,
} from '../dto/character-chat.dto';
import { CharacterChatTurnService } from '../services/character-chat-turn.service';

@Controller('character-chat/chats')
export class CharacterChatController {
  constructor(
    private readonly characterChatTurnService: CharacterChatTurnService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createChat(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CreateStandardChatDto,
  ) {
    return this.characterChatTurnService.createChat(currentUser.userId, dto);
  }

  @Post(':chatId/continue')
  @HttpCode(HttpStatus.CREATED)
  continueInNewChat(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: ContinueInNewChatDto,
  ) {
    return this.characterChatTurnService.continueInNewChat(
      currentUser.userId,
      chatId,
      dto,
    );
  }

  @Post(':chatId/messages/stream')
  streamMessage(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: SendMessageDto,
    @Res() response: Response,
  ): Promise<void> {
    return this.characterChatTurnService.streamNewMessageTurn(
      currentUser.userId,
      chatId,
      dto.content,
      () => openSseStreamSession(response),
    );
  }

  @Post(':chatId/messages/retry/stream')
  retryMessageStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res() response: Response,
  ): Promise<void> {
    return this.characterChatTurnService.streamRetryTurn(
      currentUser.userId,
      chatId,
      () => openSseStreamSession(response),
    );
  }

  @Post(':chatId/messages/regenerate/stream')
  regenerateMessageStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res() response: Response,
  ): Promise<void> {
    return this.characterChatTurnService.streamRegenerateTurn(
      currentUser.userId,
      chatId,
      () => openSseStreamSession(response),
    );
  }

  @Post(':chatId/messages/continue/stream')
  continueMessageStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res() response: Response,
  ): Promise<void> {
    return this.characterChatTurnService.streamContinueTurn(
      currentUser.userId,
      chatId,
      () => openSseStreamSession(response),
    );
  }

  @Patch(':chatId/messages/last-user')
  editLastUserMessage(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: EditLastUserMessageDto,
  ) {
    return this.characterChatTurnService.editLastUserTurn(
      currentUser.userId,
      chatId,
      dto,
    );
  }
}
