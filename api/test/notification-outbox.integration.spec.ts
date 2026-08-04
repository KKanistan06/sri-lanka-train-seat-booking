import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { EmailService } from '../src/email/email.service';
import { NotificationOutboxService } from '../src/email/notification-outbox.service';

const payload = (reservationId: string) => ({
  reservationId,
  passengerCount: 2,
  totalFare: '2400.00',
  journeys: [
    {
      trainName: 'Test Train',
      date: '2026-08-10',
      from: 'Colombo Fort',
      to: 'Badulla',
      travelClass: 'second',
      seats: [
        { bookingId: '11111111-1111-4111-8111-111111111111', ticketCode: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', coachNumber: 'R2', seatNumber: '1' },
        { bookingId: '22222222-2222-4222-8222-222222222222', ticketCode: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', coachNumber: 'R2', seatNumber: '2' },
      ],
    },
  ],
});

describe('Notification outbox delivery state', () => {
  let pool: Pool;
  const createdMessageKeys: string[] = [];

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    if (createdMessageKeys.length > 0) {
      await pool.query(
        'DELETE FROM notification_outbox WHERE message_key = ANY($1::text[])',
        [createdMessageKeys],
      );
    }
    await pool.end();
  });

  function createOutbox(sendBookingConfirmation: jest.Mock) {
    const email = { sendBookingConfirmation, sendTripCancellation: jest.fn() } as unknown as EmailService;
    const config = new ConfigService({
      EMAIL_DELIVERY_ENABLED: 'true',
      EMAIL_DELIVERY_MODE: 'smtp',
    });
    return new NotificationOutboxService(pool, email, config);
  }

  async function insertMessage(reservationId: string, recipient: string) {
    const messageKey = `booking:${reservationId}`;
    await pool.query(
      `INSERT INTO notification_outbox (
         message_key, message_type, recipient_email, payload
       ) VALUES ($1, 'booking_confirmation', $2, $3::jsonb)`,
      [messageKey, recipient, JSON.stringify(payload(reservationId))],
    );
    createdMessageKeys.push(messageKey);
  }

  it('marks accepted SMTP mail as accepted and immediately redacts its PII payload', async () => {
    const reservationId = randomUUID();
    const recipient = `outbox-success-${randomUUID()}@example.com`;
    await insertMessage(reservationId, recipient);
    const sender = jest.fn().mockResolvedValue({
      status: 'accepted',
      mode: 'smtp',
      providerMessageId: '<provider-id@example.test>',
    });
    const outbox = createOutbox(sender);

    await outbox.dispatchBookingConfirmationNow(reservationId);

    expect(sender).toHaveBeenCalledWith(recipient, payload(reservationId));
    const row = await pool.query(
      `SELECT recipient_email, payload, attempts, sent_at, failed_at, provider_message_id
       FROM notification_outbox WHERE message_key = $1`,
      [`booking:${reservationId}`],
    );
    expect(row.rows[0]).toMatchObject({
      recipient_email: '[redacted after SMTP acceptance]',
      payload: {},
      attempts: 1,
      failed_at: null,
      provider_message_id: '<provider-id@example.test>',
    });
    expect(row.rows[0].sent_at).not.toBeNull();
    await expect(outbox.getBookingConfirmationStatus(reservationId)).resolves.toMatchObject({
      status: 'accepted',
      mode: 'smtp',
      attempts: 1,
    });
  });

  it('records a sanitized failure and schedules a retry without losing the message', async () => {
    const reservationId = randomUUID();
    const recipient = `outbox-retry-${randomUUID()}@example.com`;
    await insertMessage(reservationId, recipient);
    const smtpError = Object.assign(new Error(`550 rejected ${recipient}`), {
      code: 'EENVELOPE',
      responseCode: 550,
      command: 'RCPT TO',
    });
    const sender = jest.fn().mockRejectedValue(smtpError);
    const outbox = createOutbox(sender);

    await outbox.dispatchBookingConfirmationNow(reservationId);

    const row = await pool.query(
      `SELECT recipient_email, payload, attempts, sent_at, failed_at,
              last_error, next_attempt_at, processing_token
       FROM notification_outbox WHERE message_key = $1`,
      [`booking:${reservationId}`],
    );
    expect(row.rows[0].recipient_email).toBe(recipient);
    expect(row.rows[0].payload).toEqual(payload(reservationId));
    expect(row.rows[0].attempts).toBe(1);
    expect(row.rows[0].sent_at).toBeNull();
    expect(row.rows[0].failed_at).toBeNull();
    expect(row.rows[0].processing_token).toBeNull();
    expect(row.rows[0].last_error).toBe('EENVELOPE:550:RCPTTO');
    expect(row.rows[0].last_error).not.toContain(recipient);
    expect(new Date(row.rows[0].next_attempt_at).getTime()).toBeGreaterThan(Date.now());
    await expect(outbox.getBookingConfirmationStatus(reservationId)).resolves.toMatchObject({
      status: 'retrying',
      attempts: 1,
    });
  });
});
