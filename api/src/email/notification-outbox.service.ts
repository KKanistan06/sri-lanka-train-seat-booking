import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../db/db.module';
import {
  BookingEmailPayload,
  EmailDeliveryMode,
  EmailService,
  TripCancellationEmailPayload,
} from './email.service';

const DISPATCH_INTERVAL_MS = 5_000;
const MAX_ATTEMPTS = 8;
const STALE_CLAIM_MINUTES = 2;

export type BookingEmailDeliveryStatus =
  | 'not_requested'
  | 'disabled'
  | 'pending'
  | 'retrying'
  | 'accepted'
  | 'failed';

export interface BookingEmailDelivery {
  status: BookingEmailDeliveryStatus;
  mode: EmailDeliveryMode;
  attempts: number;
  acceptedAt: Date | string | null;
}

type OutboxMessageType = 'booking_confirmation' | 'trip_cancellation';

interface ClaimedMessage {
  id: string;
  message_type: OutboxMessageType;
  recipient_email: string;
  payload: BookingEmailPayload | TripCancellationEmailPayload;
  attempts: number;
}

@Injectable()
export class NotificationOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationOutboxService.name);
  private readonly enabled: boolean;
  private readonly mode: EmailDeliveryMode;
  private timer?: NodeJS.Timeout;
  private running = false;
  private nextRetentionCleanupAt = 0;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {
    this.enabled = this.config.get<string>('EMAIL_DELIVERY_ENABLED', 'false') === 'true';
    this.mode = this.config.get<EmailDeliveryMode>('EMAIL_DELIVERY_MODE', 'capture');
  }

  onModuleInit(): void {
    if (!this.enabled) return;
    this.timer = setInterval(() => this.kick(), DISPATCH_INTERVAL_MS);
    this.timer.unref();
    this.kick();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async queueBookingConfirmation(
    client: PoolClient,
    recipientEmail: string,
    payload: BookingEmailPayload,
  ): Promise<void> {
    await this.queue(client, {
      messageKey: `booking:${payload.reservationId}`,
      messageType: 'booking_confirmation',
      recipientEmail,
      payload,
    });
  }

  async queueTripCancellation(
    client: PoolClient,
    recipientEmail: string,
    notificationKey: string,
    payload: TripCancellationEmailPayload,
  ): Promise<void> {
    await this.queue(client, {
      messageKey: `trip-cancel:${payload.tripId}:${notificationKey}`,
      messageType: 'trip_cancellation',
      recipientEmail,
      payload,
    });
  }

  /**
   * Attempts this reservation's email after the booking transaction commits.
   * SMTP failure never rolls back a confirmed booking; the claimed outbox row
   * is scheduled for retry and the response exposes that truthful state.
   */
  async dispatchBookingConfirmationNow(reservationId: string): Promise<void> {
    if (!this.enabled) return;
    await this.dispatchOne(`booking:${reservationId}`);
  }

  kick(): void {
    if (!this.enabled) return;
    void this.dispatchPending().catch(() => {
      this.logger.error('Notification outbox dispatch failed; the next worker pass will retry');
    });
  }

  async getBookingConfirmationStatus(reservationId: string): Promise<BookingEmailDelivery> {
    if (!this.enabled) {
      return { status: 'disabled', mode: this.mode, attempts: 0, acceptedAt: null };
    }

    const result = await this.pool.query<{
      attempts: number;
      sent_at: Date | string | null;
      failed_at: Date | string | null;
    }>(
      `SELECT attempts, sent_at, failed_at
       FROM notification_outbox
       WHERE message_key = $1`,
      [`booking:${reservationId}`],
    );
    const row = result.rows[0];
    if (!row) {
      return { status: 'not_requested', mode: this.mode, attempts: 0, acceptedAt: null };
    }
    if (row.sent_at) {
      return {
        status: 'accepted',
        mode: this.mode,
        attempts: Number(row.attempts),
        acceptedAt: row.sent_at,
      };
    }
    if (row.failed_at) {
      return {
        status: 'failed',
        mode: this.mode,
        attempts: Number(row.attempts),
        acceptedAt: null,
      };
    }
    return {
      status: Number(row.attempts) > 0 ? 'retrying' : 'pending',
      mode: this.mode,
      attempts: Number(row.attempts),
      acceptedAt: null,
    };
  }

  private async queue(
    client: PoolClient,
    input: {
      messageKey: string;
      messageType: OutboxMessageType;
      recipientEmail: string;
      payload: BookingEmailPayload | TripCancellationEmailPayload;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO notification_outbox (
         message_key, message_type, recipient_email, payload
       ) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (message_key) DO NOTHING`,
      [input.messageKey, input.messageType, input.recipientEmail, JSON.stringify(input.payload)],
    );
  }

  private async dispatchPending(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.cleanupExpiredSensitiveData();
      for (let count = 0; count < 10; count++) {
        const claimed = await this.dispatchOne();
        if (!claimed) break;
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Claims in one short statement, sends outside a transaction, then records
   * the outcome with a unique token. This prevents duplicate work across API
   * replicas without keeping a database lock open during network I/O.
   */
  private async dispatchOne(messageKey?: string): Promise<boolean> {
    const claimToken = randomUUID();
    const claim = await this.pool.query<ClaimedMessage>(
      `WITH candidate AS (
         SELECT id
         FROM notification_outbox
         WHERE sent_at IS NULL
           AND failed_at IS NULL
           AND next_attempt_at <= now()
           AND (
             processing_started_at IS NULL
             OR processing_started_at < now() - ($3::int * interval '1 minute')
           )
           AND ($2::text IS NULL OR message_key = $2)
         ORDER BY id
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE notification_outbox AS outbox
       SET processing_token = $1,
           processing_started_at = now(),
           attempts = outbox.attempts + 1
       FROM candidate
       WHERE outbox.id = candidate.id
       RETURNING outbox.id, outbox.message_type, outbox.recipient_email,
                 outbox.payload, outbox.attempts`,
      [claimToken, messageKey ?? null, STALE_CLAIM_MINUTES],
    );
    const message = claim.rows[0];
    if (!message) return false;

    try {
      const acceptance = message.message_type === 'booking_confirmation'
        ? await this.email.sendBookingConfirmation(
            message.recipient_email,
            message.payload as BookingEmailPayload,
          )
        : await this.email.sendTripCancellation(
            message.recipient_email,
            message.payload as TripCancellationEmailPayload,
          );
      await this.pool.query(
        `UPDATE notification_outbox
         SET sent_at = now(), failed_at = NULL, last_error = NULL,
             provider_message_id = $3,
             processing_token = NULL, processing_started_at = NULL,
             recipient_email = '[redacted after SMTP acceptance]',
             payload = '{}'::jsonb
         WHERE id = $1 AND processing_token = $2`,
        [message.id, claimToken, acceptance.providerMessageId],
      );
    } catch (error) {
      const exhausted = Number(message.attempts) >= MAX_ATTEMPTS;
      const delaySeconds = Math.min(3_600, 30 * 2 ** Math.max(0, Number(message.attempts) - 1));
      await this.pool.query(
        `UPDATE notification_outbox
         SET processing_token = NULL,
             processing_started_at = NULL,
             failed_at = CASE WHEN $3 THEN now() ELSE NULL END,
             next_attempt_at = CASE
               WHEN $3 THEN next_attempt_at
               ELSE now() + ($4::int * interval '1 second')
             END,
             last_error = $5
         WHERE id = $1 AND processing_token = $2`,
        [message.id, claimToken, exhausted, delaySeconds, this.safeFailure(error)],
      );
      if (exhausted) {
        this.logger.error(`${message.message_type} email ${message.id} reached the retry limit`);
      } else {
        this.logger.warn(`${message.message_type} email ${message.id} will be retried`);
      }
    }
    return true;
  }

  private safeFailure(error: unknown): string {
    if (!error || typeof error !== 'object') return 'SMTP_DELIVERY_FAILED';
    const details = error as { code?: unknown; responseCode?: unknown; command?: unknown };
    const code = String(details.code ?? 'SMTP_DELIVERY_FAILED').replace(/[^A-Z0-9_-]/gi, '').slice(0, 60);
    const responseCode = Number(details.responseCode);
    const command = String(details.command ?? '').replace(/[^A-Z0-9_-]/gi, '').slice(0, 30);
    return [code || 'SMTP_DELIVERY_FAILED', Number.isFinite(responseCode) ? responseCode : '', command]
      .filter((part) => part !== '')
      .join(':');
  }

  private async cleanupExpiredSensitiveData(): Promise<void> {
    if (Date.now() < this.nextRetentionCleanupAt) return;
    await this.pool.query(
      `DELETE FROM email_verification_challenges
       WHERE expires_at < now() - interval '1 day'`,
    );
    await this.pool.query(
      `DELETE FROM refresh_sessions
       WHERE expires_at < now() - interval '30 days'
          OR revoked_at < now() - interval '30 days'`,
    );
    await this.pool.query(
      `DELETE FROM notification_outbox
       WHERE COALESCE(sent_at, failed_at) < now() - interval '30 days'`,
    );
    this.nextRetentionCleanupAt = Date.now() + 60 * 60 * 1_000;
  }
}
