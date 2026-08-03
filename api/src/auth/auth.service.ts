import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import { Pool, PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { PG_POOL } from '../db/db.module';
import { EmailDeliveryMode, EmailService } from '../email/email.service';
import { UsersService } from '../users/users.service';
import { JwtPayload } from './jwt.strategy';

const BCRYPT_ROUNDS = 12;
const PG_UNIQUE_VIOLATION = '23505';
const OTP_EXPIRY_MINUTES = 10;
const OTP_RESEND_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;

export interface PublicUser {
  id: string;
  email: string;
  role: 'passenger' | 'admin';
  firstName: string | null;
  lastName: string | null;
}

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  refreshJti: string;
  user: PublicUser;
}

interface SessionUserRecord {
  id: string;
  email: string;
  role: 'passenger' | 'admin';
  firstName: string | null;
  lastName: string | null;
  authVersion: number;
}

interface ChallengeRecord {
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  password_hash: string;
  otp_hash: string;
  attempts: number;
  expires_at: Date | string;
  resend_available_at: Date | string;
}

interface VerificationDispatchResult {
  email?: string;
  expiresInSeconds: number;
  delivery: {
    status: 'accepted';
    mode: EmailDeliveryMode;
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly emailService: EmailService,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async requestRegistration(input: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    phone?: string;
  }): Promise<VerificationDispatchResult & { email: string }> {
    this.validatePasswordBytes(input.password);
    const email = this.normalizeEmail(input.email);
    if (await this.usersService.findByEmail(email)) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const otp = this.generateOtp();
    const client = await this.pool.connect();
    let committed = false;
    try {
      await client.query('BEGIN');
      // Pending registrations contain PII and a password hash. Retain them only
      // briefly after expiry instead of allowing abandoned challenges to grow.
      await client.query(
        `DELETE FROM email_verification_challenges
         WHERE expires_at < now() - interval '1 day'`,
      );

      const stored = await client.query<{ email: string }>(
        `INSERT INTO email_verification_challenges (
           email, first_name, last_name, phone, password_hash, otp_hash,
           expires_at, resend_available_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           now() + interval '10 minutes', now() + interval '60 seconds'
         )
         ON CONFLICT ((lower(email))) DO UPDATE SET
           email = EXCLUDED.email,
           first_name = EXCLUDED.first_name,
           last_name = EXCLUDED.last_name,
           phone = EXCLUDED.phone,
           password_hash = EXCLUDED.password_hash,
           otp_hash = EXCLUDED.otp_hash,
           attempts = 0,
           expires_at = EXCLUDED.expires_at,
           resend_available_at = EXCLUDED.resend_available_at,
           created_at = now()
         WHERE email_verification_challenges.resend_available_at <= now()
         RETURNING email`,
        [
          email,
          input.firstName.trim(),
          input.lastName.trim(),
          input.phone?.trim() || null,
          passwordHash,
          this.hashOtp(email, otp),
        ],
      );
      if (!stored.rows[0]) {
        throw new HttpException(
          'Please wait before requesting another code',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      // SMTP acceptance happens before commit. A rejected or unavailable SMTP
      // server throws and rolls the challenge back, so the API cannot claim a
      // usable code exists when no email was accepted for delivery.
      const delivery = await this.emailService.sendVerificationOtp(email, otp);
      await client.query('COMMIT');
      committed = true;
      return {
        email,
        expiresInSeconds: OTP_EXPIRY_MINUTES * 60,
        delivery: { status: delivery.status, mode: delivery.mode },
      };
    } catch (error) {
      if (!committed) await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async verifyEmail(emailInput: string, otp: string): Promise<SessionResult> {
    const email = this.normalizeEmail(emailInput);
    const client = await this.pool.connect();
    let committed = false;
    try {
      await client.query('BEGIN');
      const result = await client.query<ChallengeRecord>(
        `SELECT email, first_name, last_name, phone, password_hash, otp_hash,
                attempts, expires_at, resend_available_at
         FROM email_verification_challenges
         WHERE lower(email) = lower($1)
         FOR UPDATE`,
        [email],
      );
      const challenge = result.rows[0];
      if (!challenge) {
        throw new UnauthorizedException('Invalid or expired verification code');
      }
      if (new Date(challenge.expires_at).getTime() <= Date.now()) {
        await client.query('DELETE FROM email_verification_challenges WHERE lower(email) = lower($1)', [
          email,
        ]);
        await client.query('COMMIT');
        committed = true;
        throw new UnauthorizedException('Invalid or expired verification code');
      }

      if (!this.otpMatches(challenge.otp_hash, this.hashOtp(email, otp))) {
        if (challenge.attempts + 1 >= OTP_MAX_ATTEMPTS) {
          await client.query(
            'DELETE FROM email_verification_challenges WHERE lower(email) = lower($1)',
            [email],
          );
        } else {
          await client.query(
            `UPDATE email_verification_challenges SET attempts = attempts + 1
             WHERE lower(email) = lower($1)`,
            [email],
          );
        }
        await client.query('COMMIT');
        committed = true;
        throw new UnauthorizedException('Invalid or expired verification code');
      }

      const inserted = await client.query<{
        id: string;
        email: string;
        role: 'passenger';
        first_name: string;
        last_name: string;
        auth_version: number;
      }>(
        `INSERT INTO users (
           email, password_hash, role, first_name, last_name, phone, email_verified_at
         ) VALUES ($1, $2, 'passenger', $3, $4, $5, now())
         RETURNING id, email, role, first_name, last_name, auth_version`,
        [
          challenge.email,
          challenge.password_hash,
          challenge.first_name,
          challenge.last_name,
          challenge.phone,
        ],
      );
      await client.query('DELETE FROM email_verification_challenges WHERE lower(email) = lower($1)', [
        email,
      ]);
      const row = inserted.rows[0];
      const session = await this.issueSession(
        {
          id: row.id,
          email: row.email,
          role: row.role,
          firstName: row.first_name,
          lastName: row.last_name,
          authVersion: row.auth_version,
        },
        client,
      );
      await client.query('COMMIT');
      committed = true;
      return session;
    } catch (error: any) {
      if (!committed) await client.query('ROLLBACK');
      if (error?.code === PG_UNIQUE_VIOLATION) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async resendVerification(emailInput: string): Promise<VerificationDispatchResult> {
    const email = this.normalizeEmail(emailInput);
    const otp = this.generateOtp();
    const client = await this.pool.connect();
    let committed = false;
    try {
      await client.query('BEGIN');
      const challenge = await client.query<{ resend_available_at: Date | string }>(
        `SELECT resend_available_at
         FROM email_verification_challenges
         WHERE lower(email) = lower($1)
         FOR UPDATE`,
        [email],
      );
      if (!challenge.rows[0]) {
        throw new BadRequestException('Start registration before requesting another code');
      }
      if (new Date(challenge.rows[0].resend_available_at).getTime() > Date.now()) {
        throw new HttpException(
          'Please wait before requesting another code',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      await client.query(
        `UPDATE email_verification_challenges SET
           otp_hash = $2,
           attempts = 0,
           expires_at = now() + interval '10 minutes',
           resend_available_at = now() + interval '60 seconds'
         WHERE lower(email) = lower($1)`,
        [email, this.hashOtp(email, otp)],
      );
      const delivery = await this.emailService.sendVerificationOtp(email, otp);
      await client.query('COMMIT');
      committed = true;
      return {
        expiresInSeconds: OTP_EXPIRY_MINUTES * 60,
        delivery: { status: delivery.status, mode: delivery.mode },
      };
    } catch (error) {
      if (!committed) await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async login(emailInput: string, password: string): Promise<SessionResult> {
    this.validatePasswordBytes(password);
    const email = this.normalizeEmail(emailInput);
    const user = await this.usersService.findByEmail(email);

    if (
      !user ||
      !(await bcrypt.compare(password, user.passwordHash)) ||
      user.disabledAt ||
      !user.emailVerifiedAt
    ) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const session = await this.issueSession(this.mapUser(user));
    if (user.role === 'admin') {
      await this.audit.record({
        actorId: user.id,
        action: 'admin.login',
        entityType: 'auth_session',
        entityId: session.refreshJti,
      });
    }
    return session;
  }

  async refresh(refreshToken: string): Promise<SessionResult> {
    const payload = await this.verifyRefreshToken(refreshToken);
    const tokenHash = this.hashToken(refreshToken);
    const client = await this.pool.connect();
    let committed = false;

    try {
      await client.query('BEGIN');
      const result = await client.query<{
        user_id: string;
        token_hash: string;
        expires_at: Date | string;
        revoked_at: Date | null;
      }>(
        `SELECT user_id, token_hash, expires_at, revoked_at
         FROM refresh_sessions
         WHERE jti = $1
         FOR UPDATE`,
        [payload.jti],
      );
      const stored = result.rows[0];

      if (!stored || stored.user_id !== payload.sub || stored.token_hash !== tokenHash) {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }
      if (stored.revoked_at) {
        await client.query(
          `UPDATE refresh_sessions SET revoked_at = COALESCE(revoked_at, now())
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [payload.sub],
        );
        await client.query('COMMIT');
        committed = true;
        throw new UnauthorizedException('Refresh token reuse detected; sessions were revoked');
      }
      if (new Date(stored.expires_at).getTime() <= Date.now()) {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }

      const userResult = await client.query<{
        id: string;
        email: string;
        role: 'passenger' | 'admin';
        first_name: string | null;
        last_name: string | null;
        auth_version: number;
        disabled_at: Date | string | null;
        email_verified_at: Date | string | null;
      }>(
        `SELECT id, email, role, first_name, last_name, auth_version,
                disabled_at, email_verified_at
         FROM users WHERE id = $1`,
        [payload.sub],
      );
      const user = userResult.rows[0];
      if (!user || user.disabled_at || !user.email_verified_at) {
        throw new UnauthorizedException('User is unavailable');
      }

      const replacement = await this.issueSession(
        {
          id: user.id,
          email: user.email,
          role: user.role,
          firstName: user.first_name,
          lastName: user.last_name,
          authVersion: user.auth_version,
        },
        client,
      );
      await client.query(
        `UPDATE refresh_sessions
         SET revoked_at = now(), replaced_by_jti = $2
         WHERE jti = $1`,
        [payload.jti, replacement.refreshJti],
      );
      await client.query('COMMIT');
      committed = true;
      return replacement;
    } catch (error) {
      if (!committed) await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async logout(refreshToken?: string): Promise<void> {
    if (!refreshToken) return;
    try {
      const payload = await this.verifyRefreshToken(refreshToken);
      await this.pool.query(
        `UPDATE refresh_sessions
         SET revoked_at = COALESCE(revoked_at, now())
         WHERE jti = $1 AND user_id = $2 AND token_hash = $3`,
        [payload.jti, payload.sub, this.hashToken(refreshToken)],
      );
    } catch {
      // Logout is idempotent and intentionally does not reveal token state.
    }
  }

  toPublicUser(user: SessionUserRecord): PublicUser {
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      firstName: user.firstName,
      lastName: user.lastName,
    };
  }

  private async issueSession(user: SessionUserRecord, client?: PoolClient): Promise<SessionResult> {
    const publicUser = this.toPublicUser(user);
    const accessPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      type: 'access',
      jti: randomUUID(),
      authVersion: user.authVersion,
    };
    const refreshJti = randomUUID();
    const refreshPayload: JwtPayload = {
      sub: user.id,
      type: 'refresh',
      jti: refreshJti,
      authVersion: user.authVersion,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: this.config.get<string>('JWT_ACCESS_EXPIRES', '15m') as JwtSignOptions['expiresIn'],
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: this.config.get<string>('JWT_REFRESH_EXPIRES', '7d') as JwtSignOptions['expiresIn'],
      }),
    ]);

    const decoded = this.jwtService.decode(refreshToken) as { exp?: number };
    if (!decoded.exp) throw new Error('Refresh token is missing an expiry');
    const refreshExpiresAt = new Date(decoded.exp * 1000);
    const executor = client ?? this.pool;
    await executor.query(
      `INSERT INTO refresh_sessions (user_id, jti, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [user.id, refreshJti, this.hashToken(refreshToken), refreshExpiresAt],
    );

    return {
      accessToken,
      refreshToken,
      refreshExpiresAt,
      refreshJti,
      user: publicUser,
    };
  }

  private async verifyRefreshToken(refreshToken: string): Promise<JwtPayload> {
    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
      if (payload.type !== 'refresh' || !payload.jti || !payload.sub) throw new Error('wrong token');
      return payload;
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  private mapUser(user: {
    id: string;
    email: string;
    role: string;
    firstName: string | null;
    lastName: string | null;
    authVersion: number;
  }): SessionUserRecord {
    return {
      id: user.id,
      email: user.email,
      role: user.role as 'passenger' | 'admin',
      firstName: user.firstName,
      lastName: user.lastName,
      authVersion: user.authVersion,
    };
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private validatePasswordBytes(password: string): void {
    if (Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException('Password must not exceed 72 UTF-8 bytes');
    }
  }

  private generateOtp(): string {
    return randomInt(100_000, 1_000_000).toString();
  }

  private hashOtp(email: string, otp: string): string {
    return createHmac('sha256', this.config.getOrThrow<string>('OTP_PEPPER'))
      .update(`${email}:${otp}`)
      .digest('hex');
  }

  private otpMatches(expected: string, actual: string): boolean {
    const expectedBuffer = Buffer.from(expected, 'hex');
    const actualBuffer = Buffer.from(actual, 'hex');
    return expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer);
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
