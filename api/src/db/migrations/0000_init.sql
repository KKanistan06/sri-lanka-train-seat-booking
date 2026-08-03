-- 0000_init.sql
-- Initial schema for the segment-based seat booking system.
--
-- The centerpiece is the `bookings` table's EXCLUDE constraint (§6 of
-- README.md, "Concurrency model"): it guarantees, at the storage engine level, that no two
-- CONFIRMED bookings for the same trip+seat can have overlapping `leg`
-- ranges -- even under concurrent transactions -- without any
-- application-level locking.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "btree_gist"; -- allows = operator in a GiST exclusion constraint

CREATE TABLE IF NOT EXISTS routes (
    id   serial PRIMARY KEY,
    name text NOT NULL
);

CREATE TABLE IF NOT EXISTS stations (
    id             serial PRIMARY KEY,
    route_id       int NOT NULL REFERENCES routes(id),
    name           text NOT NULL,
    sequence_index int NOT NULL,
    distance_km    int NOT NULL,
    UNIQUE (route_id, sequence_index)
);

CREATE TABLE IF NOT EXISTS coaches (
    id           serial PRIMARY KEY,
    route_id     int NOT NULL REFERENCES routes(id),
    coach_number text NOT NULL,
    type         text NOT NULL CHECK (type IN ('reserved', 'unreserved')),
    UNIQUE (route_id, coach_number)
);

CREATE TABLE IF NOT EXISTS seats (
    id          serial PRIMARY KEY,
    coach_id    int NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
    seat_number text NOT NULL,
    UNIQUE (coach_id, seat_number)
);

CREATE TABLE IF NOT EXISTS trips (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    route_id        int NOT NULL REFERENCES routes(id),
    departure_date  date NOT NULL,
    status          text NOT NULL DEFAULT 'scheduled'
                      CHECK (status IN ('scheduled', 'departed', 'cancelled')),
    UNIQUE (route_id, departure_date)
);

CREATE TABLE IF NOT EXISTS users (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email         text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    role          text NOT NULL DEFAULT 'passenger' CHECK (role IN ('passenger', 'admin')),
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS segment_fares (
    id                   serial PRIMARY KEY,
    route_id             int NOT NULL REFERENCES routes(id),
    from_sequence_index  int NOT NULL,
    rate                 numeric(10,2) NOT NULL,
    UNIQUE (route_id, from_sequence_index)
);

CREATE TABLE IF NOT EXISTS bookings (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id          uuid NOT NULL REFERENCES trips(id),
    seat_id          int  NOT NULL REFERENCES seats(id),
    passenger_id     uuid NOT NULL REFERENCES users(id),
    leg              int4range NOT NULL,          -- half-open: [origin_seq_idx, dest_seq_idx)
    fare             numeric(10,2) NOT NULL,
    status           text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
    idempotency_key  text NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    cancelled_at     timestamptz,

    CONSTRAINT bookings_leg_nonempty CHECK (NOT isempty(leg)),
    CONSTRAINT bookings_idempotency_key_unique UNIQUE (idempotency_key),

    -- THE CORE CORRECTNESS GUARANTEE -- see README.md, "Concurrency model".
    CONSTRAINT bookings_no_overlapping_confirmed_legs
        EXCLUDE USING gist (
            trip_id WITH =,
            seat_id WITH =,
            leg     WITH &&
        ) WHERE (status = 'confirmed')
);

CREATE INDEX IF NOT EXISTS idx_bookings_trip_seat_confirmed
    ON bookings (trip_id, seat_id) WHERE status = 'confirmed';

CREATE INDEX IF NOT EXISTS idx_bookings_passenger
    ON bookings (passenger_id);

CREATE INDEX IF NOT EXISTS idx_bookings_trip_leg_gist
    ON bookings USING gist (trip_id, leg) WHERE status = 'confirmed';
