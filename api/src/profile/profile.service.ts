import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Pool } from 'pg';
import { AuditService } from '../audit/audit.service';
import { PG_POOL } from '../db/db.module';

@Injectable()
export class ProfileService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: AuditService,
  ) {}

  async getProfile(userId: string) {
    const result = await this.pool.query(
      `SELECT id, email, first_name, last_name, phone, email_verified_at
       FROM users WHERE id = $1 AND disabled_at IS NULL`,
      [userId],
    );
    const row = result.rows[0];
    if (!row) throw new UnauthorizedException('User is unavailable');
    return {
      id: row.id,
      email: row.email,
      firstName: row.first_name ?? '',
      lastName: row.last_name ?? '',
      phone: row.phone,
      emailVerified: Boolean(row.email_verified_at),
    };
  }

  async updateProfile(
    userId: string,
    input: { firstName: string; lastName: string; phone?: string },
  ) {
    await this.pool.query(
      `UPDATE users SET first_name = $2, last_name = $3, phone = $4 WHERE id = $1`,
      [userId, input.firstName.trim(), input.lastName.trim(), input.phone?.trim() || null],
    );
    await this.audit.record({
      actorId: userId,
      action: 'profile.update',
      entityType: 'user',
      entityId: userId,
    });
    return this.getProfile(userId);
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    if (Buffer.byteLength(newPassword, 'utf8') > 72) {
      throw new BadRequestException('Password must not exceed 72 UTF-8 bytes');
    }
    const result = await this.pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1 AND disabled_at IS NULL',
      [userId],
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    if (await bcrypt.compare(newPassword, user.password_hash)) {
      throw new BadRequestException('New password must be different from the current password');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE users SET password_hash = $2, auth_version = auth_version + 1 WHERE id = $1`,
        [userId, passwordHash],
      );
      await client.query(
        `UPDATE refresh_sessions SET revoked_at = COALESCE(revoked_at, now())
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    await this.audit.record({
      actorId: userId,
      action: 'profile.password_change',
      entityType: 'user',
      entityId: userId,
    });
  }
}
