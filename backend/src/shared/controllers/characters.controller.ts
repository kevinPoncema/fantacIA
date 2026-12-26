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
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.types';
import { CreateCharacterDto, UpdateCharacterDto } from '../dto/character.dto';
import type { CharacterStatus, ChatMode } from '../entities/domain.types';
import type { CharacterListScope } from '../repositories/character.repository';
import {
  CharacterService,
  type CharacterStatusView,
  type CharacterView,
  type PaginatedCharactersView,
} from '../services/character.service';

@Controller('characters')
export class CharactersController {
  constructor(private readonly characterService: CharacterService) {}

  @Get()
  listCharacters(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query('scope') scope?: CharacterListScope,
    @Query('status') status?: CharacterStatus,
    @Query('suggestedMode') suggestedMode?: ChatMode,
    @Query('tag') rawTag?: string | string[],
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<PaginatedCharactersView> {
    return this.characterService.listCharacters({
      userId: currentUser.userId,
      scope,
      status,
      suggestedMode,
      tagSlugs: this.parseTagSlugs(rawTag),
      search,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CreateCharacterDto,
  ): Promise<CharacterView> {
    return this.characterService.createCharacter(currentUser.userId, dto);
  }

  @Get(':characterId')
  getCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
  ): Promise<CharacterView> {
    return this.characterService.getCharacter(currentUser.userId, characterId);
  }

  @Patch(':characterId')
  updateCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
    @Body() dto: UpdateCharacterDto,
  ): Promise<CharacterView> {
    return this.characterService.updateCharacter(
      currentUser.userId,
      characterId,
      dto,
    );
  }

  @Delete(':characterId')
  archiveCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
  ): Promise<CharacterStatusView> {
    return this.characterService.archiveCharacter(
      currentUser.userId,
      characterId,
    );
  }

  @Post(':characterId/restore')
  @HttpCode(HttpStatus.OK)
  restoreCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
  ): Promise<CharacterStatusView> {
    return this.characterService.restoreCharacter(
      currentUser.userId,
      characterId,
    );
  }

  private parseTagSlugs(rawTag: string | string[] | undefined): string[] {
    if (!rawTag) {
      return [];
    }
    const rawValues = Array.isArray(rawTag) ? rawTag : [rawTag];
    return rawValues
      .flatMap((value) => value.split(','))
      .map((slug) => slug.trim())
      .filter((slug) => slug.length > 0);
  }
}
