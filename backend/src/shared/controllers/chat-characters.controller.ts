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
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.types';
import {
  AddChatCharacterDto,
  UpdateChatCharacterDto,
} from '../dto/chat.dto';
import {
  ChatBaseService,
  type ChatCharacterDetailView,
} from '../services/chat-base.service';

@Controller('chats/:chatId/characters')
export class ChatCharactersController {
  constructor(private readonly chatBaseService: ChatBaseService) {}

  @Get()
  listChatCharacters(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
  ): Promise<{ items: ChatCharacterDetailView[] }> {
    return this.chatBaseService.listChatCharacters(currentUser.userId, chatId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  addChatCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Body() dto: AddChatCharacterDto,
  ): Promise<ChatCharacterDetailView> {
    return this.chatBaseService.addChatCharacter(
      currentUser.userId,
      chatId,
      dto,
    );
  }

  @Patch(':chatCharacterId')
  updateChatCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Param('chatCharacterId', new ParseUUIDPipe({ version: '4' }))
    chatCharacterId: string,
    @Body() dto: UpdateChatCharacterDto,
  ): Promise<ChatCharacterDetailView> {
    return this.chatBaseService.updateChatCharacter(
      currentUser.userId,
      chatId,
      chatCharacterId,
      dto,
    );
  }

  @Delete(':chatCharacterId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeChatCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Param('chatCharacterId', new ParseUUIDPipe({ version: '4' }))
    chatCharacterId: string,
  ): Promise<void> {
    return this.chatBaseService.removeChatCharacter(
      currentUser.userId,
      chatId,
      chatCharacterId,
    );
  }
}
