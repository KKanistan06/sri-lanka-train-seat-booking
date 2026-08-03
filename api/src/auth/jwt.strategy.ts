import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersService } from '../users/users.service';

export interface JwtPayload {
  sub: string;
  email?: string;
  role?: 'passenger' | 'admin';
  type: 'access' | 'refresh';
  jti: string;
  authVersion?: number;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: 'passenger' | 'admin';
  firstName: string | null;
  lastName: string | null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService,
    private readonly usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  /**
   * Runs on every authenticated request. We re-check the user still exists
   * (rather than trusting the token payload blindly) so a deleted/disabled
   * account is rejected even with a still-valid, unexpired token.
   */
  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    if (payload.type !== 'access') {
      throw new UnauthorizedException('Wrong token type');
    }
    const user = await this.usersService.findById(payload.sub);
    if (!user || user.disabledAt || payload.authVersion !== user.authVersion) {
      throw new UnauthorizedException('User is unavailable');
    }
    return {
      id: user.id,
      email: user.email,
      role: user.role as 'passenger' | 'admin',
      firstName: user.firstName,
      lastName: user.lastName,
    };
  }
}
