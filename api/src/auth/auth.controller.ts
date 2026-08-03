import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthenticatedUser } from './jwt.strategy';
import { AuthService, SessionResult } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ResendVerificationDto, VerifyEmailDto } from './dto/verify-email.dto';

const REFRESH_COOKIE = 'refresh_token';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  register(@Body() dto: RegisterDto) {
    return this.authService.requestRegistration(dto);
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyEmail(
    @Body() dto: VerifyEmailDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.completeSession(
      response,
      await this.authService.verifyEmail(dto.email, dto.otp),
    );
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  resendVerification(@Body() dto: ResendVerificationDto) {
    return this.authService.resendVerification(dto.email);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) response: Response) {
    return this.completeSession(response, await this.authService.login(dto.email, dto.password));
  }

  @Post('refresh')
  @ApiCookieAuth(REFRESH_COOKIE)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.assertAllowedBrowserOrigin(request);
    const token = this.readRefreshCookie(request);
    if (!token) return this.authService.refresh('');
    return this.completeSession(response, await this.authService.refresh(token));
  }

  @Post('logout')
  @ApiCookieAuth(REFRESH_COOKIE)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.assertAllowedBrowserOrigin(request);
    await this.authService.logout(this.readRefreshCookie(request));
    response.clearCookie(REFRESH_COOKIE, this.cookieBaseOptions());
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthenticatedUser) {
    return user;
  }

  private completeSession(response: Response, session: SessionResult) {
    response.cookie(REFRESH_COOKIE, session.refreshToken, {
      ...this.cookieBaseOptions(),
      expires: session.refreshExpiresAt,
    });
    return { accessToken: session.accessToken, user: session.user };
  }

  private cookieBaseOptions() {
    return {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'strict' as const,
      path: '/auth',
    };
  }

  private readRefreshCookie(request: Request): string | undefined {
    if (request.cookies?.[REFRESH_COOKIE]) return request.cookies[REFRESH_COOKIE];
    const raw = request.headers.cookie;
    if (!raw) return undefined;
    return raw
      .split(';')
      .map((part) => part.trim().split('='))
      .find(([name]) => name === REFRESH_COOKIE)
      ?.[1];
  }

  private assertAllowedBrowserOrigin(request: Request): void {
    const origin = request.get('origin');
    if (!origin) return;
    const allowed = this.config
      .getOrThrow<string>('CORS_ORIGIN')
      .split(',')
      .map((value) => value.trim());
    if (!allowed.includes(origin)) {
      throw new ForbiddenException('Origin is not allowed');
    }
  }
}
