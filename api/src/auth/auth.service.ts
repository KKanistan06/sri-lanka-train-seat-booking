import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'crypto';
import { Pool, PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { PG_POOL } from '../db/db.module';
import { User } from '../db/schema';
import { UsersService } from '../users/users.service';
import { JwtPayload } from './jwt.strategy';

const BCRYPT_ROUNDS = 12;
const PG_UNIQUE_VIOLATION = '23505';

export interface PublicUser {
  id: string;
  email: string;
  role: 'passenger' | 'admin';
}

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  refreshJti: string;
  user: PublicUser;
}

type SessionUserRecord = Pick<User, 'id' | 'email' | 'role'>;

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async register(emailInput: string, password: string): Promise<SessionResult> {
    this.validatePasswordBytes(password);
    const email = this.normalizeEmail(emailInput);
    const existing = await this.usersService.findByEmail(email);
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    let user: User;
    try {
      user = await this.usersService.create({ email, passwordHash, role: 'passenger' });
    } catch (error: any) {
      if (error?.code === PG_UNIQUE_VIOLATION) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }

    return this.issueSession(user);
  }

  async login(emailInput: string, password: string): Promise<SessionResult> {
    this.validatePasswordBytes(password);
    const email = this.normalizeEmail(emailInput);
    const user = await this.usersService.findByEmail(email);

    // Keep the externally visible failure identical for missing accounts and
    // wrong passwords. bcrypt is still executed for existing accounts.
    if (!user || !(await bcrypt.compare(password, user.passwordHash)) || user.disabledAt) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const session = await this.issueSession(user);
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

  /**
   * Rotates a one-time refresh token. Only a SHA-256 token hash is stored.
   * Reuse of an already-rotated token revokes every active refresh session for
   * that account, limiting the value of a copied token.
   */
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
        disabled_at: Date | string | null;
      }>('SELECT id, email, role, disabled_at FROM users WHERE id = $1', [payload.sub]);
      const user = userResult.rows[0];
      if (!user || user.disabled_at) {
        throw new UnauthorizedException('User is unavailable');
      }

      const replacement = await this.issueSession(user, client);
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
      role: user.role as 'passenger' | 'admin',
    };
  }

  private async issueSession(user: SessionUserRecord, client?: PoolClient): Promise<SessionResult> {
    const publicUser = this.toPublicUser(user);
    const accessPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: publicUser.role,
      type: 'access',
      jti: randomUUID(),
    };
    const refreshJti = randomUUID();
    const refreshPayload: JwtPayload = {
      sub: user.id,
      type: 'refresh',
      jti: refreshJti,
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

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private validatePasswordBytes(password: string): void {
    if (Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException('Password must not exceed 72 UTF-8 bytes');
    }
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
