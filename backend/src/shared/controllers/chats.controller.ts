import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.types';
import { UpdateChatDto } from '../dto/chat.dto';
import type { ChatMode } from '../entities/domain.types';
import {
  ChatBaseService,
  type ChatDetailView,
  type ChatUsageView,
  type MemorySummaryView,
} from '../services/chat-base.service';
import {
  MemoryCompactionService,
  type MemoryDigestView,
} from '../services/memory-compaction.service';

@Controller('chats')
export class ChatsController {
  constructor(
    private readonly chatBaseService: ChatBaseService,
    private readonly memoryCompactionService: MemoryCompactionService,
  ) {}

  @Get()
  listChats(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query('mode') mode?: ChatMode,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.chatBaseService.listChats({
      userId: currentUser.userId,
      mode,
      search,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get(':chatId')
  getChat(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
  ): Promise<ChatDetailView> {
    return this.chatBaseService.getChat(currentUser.userId, chatId);
  }

  @Patch(':chatId')
  updateChat(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: UpdateChatDto,
  ): Promise<ChatDetailView> {
    return this.chatBaseService.updateChat(currentUser.userId, chatId, dto);
  }

  @Delete(':chatId')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteChat(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
  ): Promise<void> {
    return this.chatBaseService.deleteChat(currentUser.userId, chatId);
  }

  @Get(':chatId/messages')
  listMessages(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Query('includeInvalidated') includeInvalidated?: string,
    @Query('includeFailed') includeFailed?: string,
    @Query('afterSequence') afterSequence?: string,
    @Query('beforeSequence') beforeSequence?: string,
    @Query('limit') limit?: string,
  ) {
    return this.chatBaseService.listMessages({
      userId: currentUser.userId,
      chatId,
      includeInvalidated: includeInvalidated === 'true',
      includeFailed: includeFailed === 'true',
      afterSequence: this.parseOptionalPositiveInt(afterSequence),
      beforeSequence: this.parseOptionalPositiveInt(beforeSequence),
      limit: this.parseOptionalPositiveInt(limit),
    });
  }

  @Get(':chatId/summaries')
  listSummaries(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
  ): Promise<{ items: MemorySummaryView[] }> {
    return this.chatBaseService.listMemorySummaries(
      currentUser.userId,
      chatId,
    );
  }

  @Post(':chatId/summaries/compact')
  async compactMemory(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MemorySummaryView | undefined> {
    const createdSummary = await this.memoryCompactionService.compactMemory(
      currentUser.userId,
      chatId,
    );
    if (!createdSummary) {
      response.status(HttpStatus.NO_CONTENT);
      return undefined;
    }
    response.status(HttpStatus.CREATED);
    return createdSummary;
  }

  @Post(':chatId/summaries/digest')
  @HttpCode(HttpStatus.OK)
  generateMemoryDigest(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
  ): Promise<MemoryDigestView> {
    return this.memoryCompactionService.generateMemoryDigest(
      currentUser.userId,
      chatId,
    );
  }

  @Get(':chatId/usage')
  getChatUsage(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
  ): Promise<ChatUsageView> {
    return this.chatBaseService.getChatUsage(currentUser.userId, chatId);
  }

  private parseOptionalPositiveInt(
    rawValue: string | undefined,
  ): number | undefined {
    if (!rawValue) {
      return undefined;
    }
    const parsedNumber = Number(rawValue);
    return Number.isInteger(parsedNumber) && parsedNumber > 0
      ? parsedNumber
      : undefined;
  }
}
