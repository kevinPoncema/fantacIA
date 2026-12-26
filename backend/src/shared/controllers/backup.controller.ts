import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.types';
import {
  BackupService,
  type BackupImportResultView,
} from '../services/backup.service';

@Controller('backup')
export class BackupController {
  constructor(private readonly backupService: BackupService) {}

  @Get('export/character/:characterId')
  async exportCharacter(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('characterId', new ParseUUIDPipe({ version: '4' }))
    characterId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const exported = await this.backupService.exportCharacter(
      currentUser.userId,
      characterId,
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${exported.filename}"`,
    );
    return exported.payload;
  }

  @Get('export/chat/:chatId')
  async exportChat(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('chatId', new ParseUUIDPipe({ version: '4' })) chatId: string,
    @Query('includeInvalidated') includeInvalidated: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const exported = await this.backupService.exportChat(
      currentUser.userId,
      chatId,
      includeInvalidated === 'true',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${exported.filename}"`,
    );
    return exported.payload;
  }

  @Get('export/full')
  async exportFull(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query('includeInvalidated') includeInvalidated: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const exported = await this.backupService.exportFullBackup(
      currentUser.userId,
      includeInvalidated === 'true',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${exported.filename}"`,
    );
    return exported.payload;
  }

  @Post('import')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file'))
  importBackup(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() rawPayload: unknown,
    @UploadedFile() uploadedFile?: Express.Multer.File,
  ): Promise<BackupImportResultView> {
    return this.backupService.importBackup(
      currentUser.userId,
      rawPayload,
      uploadedFile?.buffer,
    );
  }
}
