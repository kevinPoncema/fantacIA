import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Put,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.types';
import {
  UpdateCredentialPreferencesDto,
  UpsertCredentialDto,
} from '../dto/settings.dto';
import {
  SettingsService,
  type MaskedAiCredentialView,
  type SettingsOverviewView,
} from '../services/settings.service';

@Controller('settings')
@UseGuards(JwtAuthGuard)
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  getSettings(
    @CurrentUser() currentUser: AuthenticatedUser,
  ): Promise<SettingsOverviewView> {
    return this.settingsService.getSettings(currentUser.userId);
  }

  @Put('credentials/:provider')
  upsertCredential(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('provider') provider: string,
    @Body() dto: UpsertCredentialDto,
  ): Promise<MaskedAiCredentialView> {
    return this.settingsService.upsertCredential(
      currentUser.userId,
      provider,
      dto,
    );
  }

  @Patch('credentials/:provider')
  updateCredentialPreferences(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('provider') provider: string,
    @Body() dto: UpdateCredentialPreferencesDto,
  ): Promise<MaskedAiCredentialView> {
    return this.settingsService.updateCredentialPreferences(
      currentUser.userId,
      provider,
      dto,
    );
  }

  @Delete('credentials/:provider')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteCredential(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('provider') provider: string,
  ): Promise<void> {
    return this.settingsService.deleteCredential(currentUser.userId, provider);
  }
}
