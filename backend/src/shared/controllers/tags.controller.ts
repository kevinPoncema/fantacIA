import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.types';
import { CreateTagDto } from '../dto/tag.dto';
import { TagService, type TagView } from '../services/tag.service';

@Controller('tags')
export class TagsController {
  constructor(private readonly tagService: TagService) {}

  @Get()
  listTags(@Query('search') search?: string): Promise<{ items: TagView[] }> {
    return this.tagService.listTags(search);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createTag(@Body() dto: CreateTagDto): Promise<TagView> {
    return this.tagService.createTag(dto);
  }

  @Delete(':tagId')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteTag(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('tagId', new ParseUUIDPipe({ version: '4' })) tagId: string,
  ): Promise<void> {
    return this.tagService.deleteTag(currentUser.userId, tagId);
  }
}
