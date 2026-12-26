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
import {
  CreateStandardChatDto,
  EditLastUserMessageDto,
  SendMessageDto,
} from '../dto/character-chat.dto';
import {
  CharacterChatTurnService,
  type PreparedStandardTurnContext,
} from '../services/character-chat-turn.service';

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

  @Post(':chatId/messages/stream')
  async streamMessage(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: SendMessageDto,
    @Res() response: Response,
  ): Promise<void> {
    const preparedContext =
      await this.characterChatTurnService.prepareNewMessageTurn(
        currentUser.userId,
        chatId,
        dto.content,
      );
    await this.pipeTurnStream(preparedContext, response);
  }

  @Post(':chatId/messages/retry/stream')
  async retryMessageStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res() response: Response,
  ): Promise<void> {
    const preparedContext =
      await this.characterChatTurnService.prepareRetryTurn(
        currentUser.userId,
        chatId,
      );
    await this.pipeTurnStream(preparedContext, response);
  }

  @Post(':chatId/messages/regenerate/stream')
  async regenerateMessageStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res() response: Response,
  ): Promise<void> {
    const preparedContext =
      await this.characterChatTurnService.prepareRegenerateTurn(
        currentUser.userId,
        chatId,
      );
    await this.pipeTurnStream(preparedContext, response);
  }

  @Post(':chatId/messages/continue/stream')
  async continueMessageStream(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res() response: Response,
  ): Promise<void> {
    const preparedContext =
      await this.characterChatTurnService.prepareContinueTurn(
        currentUser.userId,
        chatId,
      );
    await this.pipeTurnStream(preparedContext, response);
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

  private async pipeTurnStream(
    preparedContext: PreparedStandardTurnContext,
    response: Response,
  ): Promise<void> {
    const sseSession = openSseStreamSession(response);
    try {
      await this.characterChatTurnService.executePreparedTurn(
        preparedContext,
        sseSession.sendEvent,
        sseSession.abortSignal,
      );
    } finally {
      sseSession.close();
    }
  }
}
