-- Per-seat ticket identifiers, partial reservation cancellation, and
-- durable schedule-cancellation notifications.

ALTER TABLE bookings
    ADD COLUMN IF NOT EXISTS ticket_code uuid DEFAULT gen_random_uuid(),
    ADD COLUMN IF NOT EXISTS cancellation_source text;

UPDATE bookings SET ticket_code = gen_random_uuid() WHERE ticket_code IS NULL;
ALTER TABLE bookings ALTER COLUMN ticket_code SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS bookings_ticket_code_unique
    ON bookings (ticket_code);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'bookings_cancellation_source_check'
    ) THEN
        ALTER TABLE bookings ADD CONSTRAINT bookings_cancellation_source_check
            CHECK (cancellation_source IS NULL OR cancellation_source IN ('passenger', 'trip'));
    END IF;
END $$;

ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_status_check;
ALTER TABLE reservations ADD CONSTRAINT reservations_status_check
    CHECK (status IN ('confirmed', 'partially_cancelled', 'cancelled'));

ALTER TABLE notification_outbox
    DROP CONSTRAINT IF EXISTS notification_outbox_message_type_check;
ALTER TABLE notification_outbox
    ADD CONSTRAINT notification_outbox_message_type_check
        CHECK (message_type IN ('booking_confirmation', 'trip_cancellation'));
