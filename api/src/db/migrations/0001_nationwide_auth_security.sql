-- Nationwide route metadata and server-side refresh sessions.
--
-- Route topology can be loaded from an authoritative source while schedules,
-- consists, and fares remain explicitly marked as reference data until an
-- operational feed has been connected.

ALTER TABLE routes
    ADD COLUMN IF NOT EXISTS code text,
    ADD COLUMN IF NOT EXISTS data_source text,
    ADD COLUMN IF NOT EXISTS is_reference_data boolean NOT NULL DEFAULT true;

CREATE UNIQUE INDEX IF NOT EXISTS routes_code_unique
    ON routes (code) WHERE code IS NOT NULL;

-- Some official station pages do not publish a distance for every station.
-- Sequence index is the booking invariant; an unknown distance must stay NULL
-- rather than being invented.
ALTER TABLE stations ALTER COLUMN distance_km DROP NOT NULL;

ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_case_insensitive_unique
    ON users (lower(email));

CREATE TABLE IF NOT EXISTS refresh_sessions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    jti         uuid NOT NULL UNIQUE,
    token_hash  text NOT NULL UNIQUE,
    expires_at  timestamptz NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    revoked_at  timestamptz,
    replaced_by_jti uuid
);

CREATE INDEX IF NOT EXISTS refresh_sessions_active_user
    ON refresh_sessions (user_id, expires_at)
    WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS audit_logs (
    id          bigserial PRIMARY KEY,
    actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
    action      text NOT NULL,
    entity_type text NOT NULL,
    entity_id   text,
    metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_created_at
    ON audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_actor_id
    ON audit_logs (actor_id, created_at DESC);
