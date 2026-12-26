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
  CreateLorebookEntryDto,
  UpdateLorebookEntryDto,
} from '../dto/lorebook.dto';
import {
  LorebookService,
  type LorebookEntryView,
} from '../services/lorebook.service';

@Controller('characters/:characterId/lorebook')
export class LorebookController {
  constructor(private readonly lorebookService: LorebookService) {}

  @Get()
  listEntries(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
  ): Promise<{ items: LorebookEntryView[] }> {
    return this.lorebookService.listEntries(currentUser.userId, characterId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createEntry(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
    @Body() dto: CreateLorebookEntryDto,
  ): Promise<LorebookEntryView> {
    return this.lorebookService.createEntry(
      currentUser.userId,
      characterId,
      dto,
    );
  }

  @Patch(':entryId')
  updateEntry(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
    @Param('entryId', new ParseUUIDPipe({ version: '4' })) entryId: string,
    @Body() dto: UpdateLorebookEntryDto,
  ): Promise<LorebookEntryView> {
    return this.lorebookService.updateEntry(
      currentUser.userId,
      characterId,
      entryId,
      dto,
    );
  }

  @Delete(':entryId')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteEntry(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
    @Param('entryId', new ParseUUIDPipe({ version: '4' })) entryId: string,
  ): Promise<void> {
    return this.lorebookService.deleteEntry(
      currentUser.userId,
      characterId,
      entryId,
    );
  }
}
