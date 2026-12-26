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
import { CreatePersonaDto, UpdatePersonaDto } from '../dto/persona.dto';
import { PersonaService, type PersonaView } from '../services/persona.service';

@Controller('personas')
export class PersonasController {
  constructor(private readonly personaService: PersonaService) {}

  @Get()
  listPersonas(
    @CurrentUser() currentUser: AuthenticatedUser,
  ): Promise<{ items: PersonaView[] }> {
    return this.personaService.listPersonas(currentUser.userId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createPersona(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CreatePersonaDto,
  ): Promise<PersonaView> {
    return this.personaService.createPersona(currentUser.userId, dto);
  }

  @Get(':personaId')
  getPersona(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('personaId', new ParseUUIDPipe({ version: '4' })) personaId: string,
  ): Promise<PersonaView> {
    return this.personaService.getPersona(currentUser.userId, personaId);
  }

  @Patch(':personaId')
  updatePersona(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('personaId', new ParseUUIDPipe({ version: '4' })) personaId: string,
    @Body() dto: UpdatePersonaDto,
  ): Promise<PersonaView> {
    return this.personaService.updatePersona(
      currentUser.userId,
      personaId,
      dto,
    );
  }

  @Delete(':personaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  deletePersona(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('personaId', new ParseUUIDPipe({ version: '4' })) personaId: string,
  ): Promise<void> {
    return this.personaService.deletePersona(currentUser.userId, personaId);
  }
}
