-- Durable claiming and truthful SMTP-acceptance status for notification delivery.

ALTER TABLE notification_outbox
    ADD COLUMN IF NOT EXISTS processing_token uuid,
    ADD COLUMN IF NOT EXISTS processing_started_at timestamptz,
    ADD COLUMN IF NOT EXISTS failed_at timestamptz,
    ADD COLUMN IF NOT EXISTS provider_message_id text;

DROP INDEX IF EXISTS notification_outbox_pending;

CREATE INDEX IF NOT EXISTS notification_outbox_pending
    ON notification_outbox (next_attempt_at, id)
    WHERE sent_at IS NULL AND failed_at IS NULL;
