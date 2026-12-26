import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { GenerateImageDto, UploadMediaDto } from '../dto/media.dto';
import {
  MediaService,
  type GeneratedMediaView,
  type UploadedImageFile,
  type UploadedMediaView,
} from '../services/media.service';

@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post('upload')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file'))
  uploadImage(
    @CurrentUser() currentUser: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadMediaDto,
  ): Promise<UploadedMediaView> {
    const uploadedFile: UploadedImageFile | undefined = file
      ? { buffer: file.buffer, mimetype: file.mimetype, size: file.size }
      : undefined;
    return this.mediaService.uploadImage(
      currentUser.userId,
      dto.purpose,
      uploadedFile,
    );
  }

  @Post('generate-image')
  @HttpCode(HttpStatus.CREATED)
  generateImage(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: GenerateImageDto,
  ): Promise<GeneratedMediaView> {
    return this.mediaService.generateImage(currentUser.userId, dto);
  }

  @Get('object')
  async getObject(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query('path') rawPath: string,
    @Res() response: Response,
  ): Promise<void> {
    const storedObject = await this.mediaService.getObject(
      currentUser.userId,
      rawPath ?? '',
    );
    response.setHeader('Content-Type', storedObject.contentType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, max-age=3600');
    response.status(HttpStatus.OK).send(storedObject.bodyBytes);
  }
}
