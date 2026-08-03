import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../db/db.module';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Records security-relevant administrative actions without raw IP,
   * user-agent, tokens, email addresses, or other unnecessary PII.
   */
  async record(input: {
    actorId: string | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    metadata?: Record<string, string | number | boolean | null>;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        input.actorId,
        input.action,
        input.entityType,
        input.entityId == null ? null : String(input.entityId),
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    this.logger.debug(`${input.action} ${input.entityType} ${input.entityId ?? ''}`.trim());
  }
}
