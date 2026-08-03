-- Multi-passenger reservations, directional timetables, verified email and profiles.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS first_name text,
    ADD COLUMN IF NOT EXISTS last_name text,
    ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS email_verified_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS auth_version int NOT NULL DEFAULT 0;

ALTER TABLE coaches
    ADD COLUMN IF NOT EXISTS travel_class text NOT NULL DEFAULT 'second';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'coaches_travel_class_check'
    ) THEN
        ALTER TABLE coaches ADD CONSTRAINT coaches_travel_class_check
            CHECK (travel_class IN ('first', 'second', 'third'));
    END IF;
END $$;

UPDATE coaches
SET travel_class = CASE coach_number
    WHEN 'R1' THEN 'first'
    WHEN 'R2' THEN 'second'
    WHEN 'R3' THEN 'third'
    ELSE travel_class
END
WHERE type = 'reserved';

ALTER TABLE trips
    ADD COLUMN IF NOT EXISTS train_name text NOT NULL DEFAULT 'Scheduled Service',
    ADD COLUMN IF NOT EXISTS service_code text;

ALTER TABLE trips DROP CONSTRAINT IF EXISTS trips_route_id_departure_date_key;

CREATE UNIQUE INDEX IF NOT EXISTS trips_route_date_service_unique
    ON trips (route_id, departure_date, service_code)
    WHERE service_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS trip_stop_times (
    id                    bigserial PRIMARY KEY,
    trip_id               uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    station_id            int NOT NULL REFERENCES stations(id),
    stop_order            int NOT NULL CHECK (stop_order >= 0),
    scheduled_arrival     timestamptz NOT NULL,
    scheduled_departure   timestamptz NOT NULL,
    UNIQUE (trip_id, station_id),
    UNIQUE (trip_id, stop_order),
    CHECK (scheduled_departure >= scheduled_arrival)
);

CREATE INDEX IF NOT EXISTS trip_stop_times_station_departure
    ON trip_stop_times (station_id, scheduled_departure);

-- Preserve old development trips as forward services with deterministic
-- reference stop times. Operational deployments replace these via schedule feeds.
INSERT INTO trip_stop_times (
    trip_id, station_id, stop_order, scheduled_arrival, scheduled_departure
)
SELECT
    t.id,
    s.id,
    s.sequence_index,
    ((t.departure_date + time '08:00' + s.sequence_index * interval '15 minutes')
        AT TIME ZONE 'Asia/Colombo'),
    ((t.departure_date + time '08:02' + s.sequence_index * interval '15 minutes')
        AT TIME ZONE 'Asia/Colombo')
FROM trips t
JOIN stations s ON s.route_id = t.route_id
ON CONFLICT (trip_id, station_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS email_verification_challenges (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email                text NOT NULL,
    first_name           text NOT NULL,
    last_name            text NOT NULL,
    phone                text,
    password_hash        text NOT NULL,
    otp_hash             text NOT NULL,
    attempts             int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at           timestamptz NOT NULL,
    resend_available_at  timestamptz NOT NULL,
    created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS email_verification_email_unique
    ON email_verification_challenges (lower(email));

CREATE TABLE IF NOT EXISTS reservations (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    passenger_id      uuid NOT NULL REFERENCES users(id),
    idempotency_key   uuid NOT NULL,
    passenger_count   int NOT NULL CHECK (passenger_count BETWEEN 1 AND 5),
    status            text NOT NULL DEFAULT 'confirmed'
                        CHECK (status IN ('confirmed', 'cancelled')),
    total_fare        numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_fare >= 0),
    created_at        timestamptz NOT NULL DEFAULT now(),
    cancelled_at      timestamptz,
    UNIQUE (passenger_id, idempotency_key)
);

ALTER TABLE bookings
    ADD COLUMN IF NOT EXISTS reservation_id uuid REFERENCES reservations(id),
    ADD COLUMN IF NOT EXISTS origin_sequence_index int,
    ADD COLUMN IF NOT EXISTS destination_sequence_index int;

UPDATE bookings
SET origin_sequence_index = lower(leg), destination_sequence_index = upper(leg)
WHERE origin_sequence_index IS NULL OR destination_sequence_index IS NULL;

CREATE INDEX IF NOT EXISTS bookings_reservation_id
    ON bookings (reservation_id);

CREATE TABLE IF NOT EXISTS notification_outbox (
    id                bigserial PRIMARY KEY,
    message_key       text NOT NULL UNIQUE,
    message_type      text NOT NULL CHECK (message_type IN ('booking_confirmation')),
    recipient_email   text NOT NULL,
    payload           jsonb NOT NULL,
    attempts          int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at   timestamptz NOT NULL DEFAULT now(),
    sent_at           timestamptz,
    last_error        text,
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notification_outbox_pending
    ON notification_outbox (next_attempt_at, id)
    WHERE sent_at IS NULL;
