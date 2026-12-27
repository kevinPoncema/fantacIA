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
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.types';
import { LoginDto, RegisterDto, UpdateProfileDto } from '../dto/auth.dto';
import { parseDeviceLabelFromUserAgent } from '../helpers/device-label.helper';
import {
  AuthService,
  type PublicUserView,
  type SessionView,
} from '../services/auth.service';

const REFRESH_COOKIE_NAME = 'rp_refresh_token';
const REFRESH_COOKIE_PATH = '/api/auth';

interface AuthHttpResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  user: PublicUserView;
}

interface RefreshHttpResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
}

@Controller('auth')
export class AuthController {
  private readonly isProductionEnvironment: boolean;

  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {
    this.isProductionEnvironment =
      this.configService.get<string>('NODE_ENV', 'development') === 'production';
  }

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthHttpResponse> {
    const deviceLabel = parseDeviceLabelFromUserAgent(
      request.headers['user-agent'],
    );
    const authResult = await this.authService.registerUser(dto, deviceLabel);
    this.attachRefreshCookie(
      response,
      authResult.refreshToken,
      authResult.refreshTokenMaxAgeMs,
    );

    return {
      accessToken: authResult.accessToken,
      tokenType: authResult.tokenType,
      expiresInSeconds: authResult.expiresInSeconds,
      user: authResult.user,
    };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthHttpResponse> {
    const deviceLabel = parseDeviceLabelFromUserAgent(
      request.headers['user-agent'],
    );
    const authResult = await this.authService.loginUser(dto, deviceLabel);
    this.attachRefreshCookie(
      response,
      authResult.refreshToken,
      authResult.refreshTokenMaxAgeMs,
    );

    return {
      accessToken: authResult.accessToken,
      tokenType: authResult.tokenType,
      expiresInSeconds: authResult.expiresInSeconds,
      user: authResult.user,
    };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RefreshHttpResponse> {
    const rawCookies = request.cookies as Record<string, string | undefined>;
    const rawRefreshToken = rawCookies?.[REFRESH_COOKIE_NAME];
    const refreshResult =
      await this.authService.refreshAccessToken(rawRefreshToken);

    this.attachRefreshCookie(
      response,
      refreshResult.refreshToken,
      refreshResult.refreshTokenMaxAgeMs,
    );

    return {
      accessToken: refreshResult.accessToken,
      tokenType: refreshResult.tokenType,
      expiresInSeconds: refreshResult.expiresInSeconds,
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.logoutSession(currentUser);
    this.clearRefreshCookie(response);
  }

  @Get('me')
  getProfile(@CurrentUser() currentUser: AuthenticatedUser): Promise<PublicUserView> {
    return this.authService.getCurrentUser(currentUser.userId);
  }

  @Patch('me')
  updateProfile(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<PublicUserView> {
    return this.authService.updateCurrentUser(currentUser.userId, dto);
  }

  @Get('sessions')
  listSessions(
    @CurrentUser() currentUser: AuthenticatedUser,
  ): Promise<{ items: SessionView[] }> {
    return this.authService.listActiveSessions(currentUser);
  }

  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeSession(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('sessionId', new ParseUUIDPipe({ version: '4' })) sessionId: string,
  ): Promise<void> {
    return this.authService.revokeUserSession(currentUser, sessionId);
  }

  private attachRefreshCookie(
    response: Response,
    rawRefreshToken: string,
    maxAgeMs: number,
  ): void {
    response.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
      secure: this.isProductionEnvironment,
      maxAge: maxAgeMs,
    });
  }

  private clearRefreshCookie(response: Response): void {
    response.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
      secure: this.isProductionEnvironment,
    });
  }
}
