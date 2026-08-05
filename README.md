# Sri Lanka Railways — Segment-Based Seat Booking Platform

![CI](https://github.com/KKanistan06/sri-lanka-train-seat-booking/actions/workflows/ci.yml/badge.svg)
![Node](https://img.shields.io/badge/node-20.x-339933?logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/postgres-16-336791?logo=postgresql&logoColor=white)
![License](https://img.shields.io/badge/license-Proprietary-lightgrey)

A segment-based railway seat reservation system: a physical seat can be sold more than once on
the same trip as long as the booked route segments do not overlap, with that guarantee enforced
by the database itself rather than by application code. Built for Sri Lankan passenger rail
routes as a technical assessment submission.

The seeded schedules, train names, consists, and fares are reference data for development and
assessment. They are not live Sri Lanka Railways inventory and must be replaced by approved
operational feeds before any real ticket sale — see [Production Launch Gates](#production-launch-gates).

## Quick Start

```bash
git clone <this-repo>
cd train-seat-booking
cp .env.example .env
docker compose up --build
```

| Service | URL |
| --- | --- |
| Web app | `http://localhost:5173` |
| API | `http://localhost:3000` |
| API docs (non-production only) | `http://localhost:3000/api/docs` |
| Mailpit capture inbox | `http://localhost:8025` |

Full setup detail, prerequisites, and platform-specific commands: [Local Setup](#local-setup).

## Contents

- [Design Decisions & Alternatives Considered](#design-decisions--alternatives-considered)
- [System Status](#system-status)
- [Technology Stack](#technology-stack)
- [Architecture](#architecture)
- [Domain Model](#domain-model)
- [Reservation Correctness](#reservation-correctness)
- [Passenger Flow](#passenger-flow)
- [Administrator Flow](#administrator-flow)
- [Email Delivery](#email-delivery)
- [Local Setup](#local-setup)
- [Configuration](#configuration)
- [Database and Reference Data](#database-and-reference-data)
- [API Surface](#api-surface)
- [Security and Privacy](#security-and-privacy)
- [Testing](#testing)
- [Operations](#operations)
- [Production Launch Gates](#production-launch-gates)
- [Challenges Faced](#challenges-faced)
- [Extra Credit Features](#extra-credit-features)
- [Project Structure](#project-structure)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Design Decisions & Alternatives Considered

The full reasoning behind the core segment-overlap guarantee is in
[Reservation Correctness](#reservation-correctness); this section covers the other decisions
that shaped the system, and what was rejected along the way.

**Segment overlap enforced by a PostgreSQL exclusion constraint, not application locks.**
Considered: a Redis-backed distributed lock per seat, and optimistic locking with a retry loop.
Rejected both — a lock (distributed or row-level) either has to be scoped correctly to avoid
serializing bookings that don't actually conflict (adjacent, non-overlapping legs on the same
seat should book concurrently), or it has to be re-implemented and re-tested for the exact
overlap semantics Postgres's `int4range` and GiST exclusion constraint already provide natively.
Pushing correctness into the database means the guarantee holds regardless of how many
application instances are running, with no distributed-locking failure modes to reason about.

**Email confirmation via a durable outbox, not a synchronous send inside the booking
transaction.** Considered: calling the SMTP provider directly inside the same transaction that
commits the reservation. Rejected — an SMTP call is network-latency-bound and would hold
database locks and a connection open for the duration of that call; a slow or unreachable mail
provider would then directly threaten booking availability, which has nothing to do with
whether a booking should succeed. Also considered: fire-and-forget send after commit with no
persistence. Rejected — a crash or restart between commit and send would silently lose the
confirmation with no record and no retry path. The outbox row is written in the same transaction
as the reservation (so it's exactly as durable as the booking itself) and delivery is attempted
afterward, with retry state tracked separately from booking state.

**Refresh token rotation with reuse detection, not a single long-lived refresh token.**
Considered: a simple long-lived refresh token, reissued unchanged on each use. Rejected — it
gives no signal if a token is stolen; a rotated token that gets *reused* after rotation is a
reliable signal of theft, so a detected reuse revokes the entire session family rather than
silently reissuing.

**Email OTP verification before account activation, not immediate account use.** Considered:
letting a newly registered account book immediately and verify email later, or never. Rejected —
booking confirmations depend on a deliverable address, and unverified signups make passenger
records unreliable (typos, throwaway addresses) in a system that eventually needs to be an
authoritative registry of who holds which seat.

**Redis is provisioned but not yet wired into rate limiting.** Considered: building the
distributed limiter now rather than deferring it. Rejected for this pass — the current
process-local throttler is adequate at present deployment scale (single API instance), and
standing up a Redis-backed limiter before there's a second instance to coordinate across adds
operational surface without a corresponding need. This is tracked explicitly as a
[launch gate](#production-launch-gates) rather than silently left undone.

**Modular monolith, not microservices.** One deployable API service with clearly separated
NestJS modules (auth, bookings, admin, email, profile, etc.), one PostgreSQL primary. Considered
splitting booking and admin concerns into separate services. Rejected — nothing here has an
independent scaling or team-ownership boundary that would justify the operational cost of
network calls and distributed tracing between what are currently a handful of cohesive modules
sharing one transactional boundary (the reservation commit itself spans booking rows, the
outbox row, and audit logging — splitting that across a network boundary would directly
complicate the correctness guarantee the whole system rests on).

## System Status

| Area | Status | Notes |
| --- | --- | --- |
| Passenger authentication | Implemented | Email OTP, login, JWT access token, rotating HttpOnly refresh token |
| Passenger authorization | Implemented | Passenger-only booking/profile APIs and admin-only management APIs |
| Train search | Implemented | Search by date, origin, destination, passenger count, optional return date |
| Multi-seat reservation | Implemented | One to five seats per reservation |
| Segment inventory | Implemented | PostgreSQL range and GiST exclusion constraint |
| Non-overlapping resale | Implemented | Same seat can be sold on adjacent non-overlapping segments |
| Cancellation release | Implemented | Cancelled reservation releases the exact occupied segment range |
| Return booking | Implemented | Outbound and return journeys commit together or roll back together |
| Email confirmation | Implemented | Durable outbox written in the reservation transaction and sent after commit |
| Admin dashboard APIs | Implemented | Summary, occupancy, revenue, audit log endpoints |
| Reference schedules | Implemented | Nationwide assessment seed, not an authoritative live feed |
| Payment and refunds | Not implemented | Required before real-money sales |
| Official live feeds | Not implemented | Required before production sales |
| Distributed rate limiting | Partially implemented | Endpoint throttles exist; process-local limiter must be replaced for horizontal scale |
| Observability and DR | Partially implemented | Health and audit exist; metrics, tracing, and backup/restore runbooks remain launch gates |

## Technology Stack

| Layer | Technology | Reason |
| --- | --- | --- |
| Web | React, TypeScript, Vite | Small typed client, simple deployment, fast local feedback |
| API | NestJS, TypeScript | Structured controllers, guards, validation, dependency injection, testability |
| Database | PostgreSQL 16 | Required for `int4range`, GiST exclusion constraints, transactions, and relational integrity |
| Cache / limiter dependency | Redis 7 | Provisioned for future distributed throttling and operational coordination |
| Email | Nodemailer SMTP | Provider-neutral SMTP integration with startup verification and recipient acceptance checks |
| Local email testing | Mailpit | Local capture inbox that doesn't pretend to send real external mail |
| Deployment | Docker Compose | Repeatable local runtime for API, web, database, migrations, seed, Redis, and Mailpit |

The load-bearing decision is PostgreSQL. The core booking invariant should not depend only on
application-level locks or in-memory state — the range type and exclusion constraint let the
database reject overlapping active bookings even when concurrent API transactions race, with no
distributed-locking failure mode to reason about. See
[Design Decisions](#design-decisions--alternatives-considered) for what else was considered.

## Architecture

```mermaid
flowchart TB
    Web["React Web App"] --> API["NestJS REST API"]
    API --> Auth["Auth and Role Guards"]
    API --> Booking["Booking Service"]
    API --> Admin["Admin Service"]
    Booking --> PG["PostgreSQL"]
    Admin --> PG
    Booking --> Outbox["Notification Outbox"]
    Outbox --> SMTP["SMTP or Mailpit"]
    API -. "future distributed limiter" .-> Redis["Redis"]
```

The web application displays search results and seat availability, but it does not decide final
inventory. Final correctness is decided during the reservation transaction in PostgreSQL.

### Runtime Components

| Component | Responsibility |
| --- | --- |
| `web` | Passenger search, seat selection, profile, booking history, admin dashboard screens |
| `api` | REST API, validation, auth, role checks, reservation transactions, email orchestration |
| `postgres` | Persistent source of truth for users, schedules, seats, bookings, reservations, outbox, audit |
| `migrate` | One-shot migration runner |
| `seed` | One-shot reference data loader |
| `redis` | Provisioned infrastructure for future distributed throttling |
| `mailpit` | Local-only SMTP capture and web inbox |

## Domain Model

```mermaid
erDiagram
    ROUTE ||--o{ STATION : has
    ROUTE ||--o{ TRIP : schedules
    ROUTE ||--o{ COACH : configures
    COACH ||--o{ SEAT : contains
    TRIP ||--o{ TRIP_STOP_TIME : stops_at
    USER ||--o{ RESERVATION : owns
    RESERVATION ||--|{ BOOKING : contains
    TRIP ||--o{ BOOKING : allocates
    SEAT ||--o{ BOOKING : occupied_by
    RESERVATION ||--o| NOTIFICATION_OUTBOX : confirms
```

| Table | Purpose |
| --- | --- |
| `routes` | Railway corridor reference |
| `stations` | Ordered stations per corridor |
| `trips` | Scheduled train service for a route and date |
| `trip_stop_times` | Directional arrival/departure times per trip and station |
| `coaches` and `seats` | Seat inventory and travel class |
| `segment_fares` | Reference fare per route segment |
| `users` | Passenger and administrator accounts |
| `refresh_sessions` | Hashed rotating refresh token sessions |
| `email_verification_challenges` | Registration OTP challenge state |
| `reservations` | Passenger reservation aggregate: passenger count, idempotency key, status, fare |
| `bookings` | Individual seat allocations with segment range |
| `notification_outbox` | Durable booking confirmation delivery state |
| `audit_logs` | Redacted security and administrator activity |

## Reservation Correctness

### Segment Rule

A journey occupies the half-open station range:

```text
[min(origin_index, destination_index), max(origin_index, destination_index))
```

| Existing booking | Range | New booking | Result |
| --- | --- | --- | --- |
| A to C | `[0, 2)` | C to D `[2, 3)` | Allowed |
| A to C | `[0, 2)` | B to D `[1, 3)` | Rejected |
| C to A | `[0, 2)` | B to C `[1, 2)` | Rejected |

### Database Guarantee

The `bookings` table stores the occupied segment as a PostgreSQL `int4range`. Active bookings are
protected by a GiST exclusion constraint equivalent to:

```sql
EXCLUDE USING gist (
  trip_id WITH =,
  seat_id WITH =,
  leg WITH &&
) WHERE (status = 'confirmed');
```

This means:

- overlapping active bookings for the same trip and seat cannot both commit;
- adjacent non-overlapping bookings commit independently and concurrently;
- one to five selected seats commit in a single transaction;
- outbound and return legs commit together or roll back together;
- cancelled bookings are excluded from the active conflict set;
- concurrent conflicts, deadlocks, and serialization failures return a controlled `409 Conflict`
  instead of a partial commit.

### Idempotency

Every reservation request carries a client-generated UUID idempotency key. A retry with the same
passenger and key returns the original reservation instead of duplicating seats.

## Passenger Flow

```mermaid
flowchart TD
    Register["Register"] --> OTP["Receive OTP email"]
    OTP --> Verify["Verify email"]
    Verify --> Search["Search trains"]
    Search --> Select["Select class and seats"]
    Select --> Commit{"Commit reservation"}
    Commit -- conflict --> Retry["Refresh availability"]
    Commit -- success --> Outbox["Queue confirmation email"]
    Outbox --> Profile["View profile and bookings"]
    Profile --> Cancel["Cancel reservation"]
```

- Register with first name, last name, email, phone, and password.
- Verify the six-digit email OTP.
- Log in and maintain a secure refresh session.
- Search by date, origin station, destination station, passenger count, and return date.
- View train name, departure/arrival time, class, availability, and price.
- Reserve one to five seats, optionally with an outbound and return leg in one atomic request.
- View profile, personal details, password reset/change, and booking history.
- Cancel a reservation and release the booked segments.

## Administrator Flow

Administrators use a separate protected role path. Passenger routes reject administrators, and
admin routes reject passengers.

- View system summary.
- View train occupancy.
- View paginated train-wise revenue.
- View redacted audit logs.
- Create scheduled trips through protected API/UI surfaces.

Administrator accounts should be provisioned through a controlled operational process. Demo
admin seeding is local-development only and must remain disabled in production.

## Email Delivery

Email delivery reports honest states — the API does not claim a message reached a real inbox
unless the configured SMTP path actually accepted the recipient.

### Registration OTP

```mermaid
sequenceDiagram
    participant Passenger
    participant API
    participant DB as PostgreSQL
    participant SMTP

    Passenger->>API: Submit registration
    API->>DB: Store hashed OTP challenge
    API->>SMTP: Send OTP
    alt SMTP accepts recipient
        SMTP-->>API: Accepted
        API-->>Passenger: 202 Accepted
    else SMTP rejects or fails
        SMTP-->>API: Failure
        API->>DB: Roll back challenge
        API-->>Passenger: 503 Service Unavailable
    end
```

### Booking Confirmation

```mermaid
sequenceDiagram
    participant Passenger
    participant API
    participant DB as PostgreSQL
    participant Worker as Outbox Worker
    participant SMTP

    Passenger->>API: Confirm reservation
    API->>DB: Begin transaction
    API->>DB: Insert reservation, bookings, outbox row
    DB-->>API: Commit
    API->>Worker: Trigger post-commit delivery
    Worker->>SMTP: Send confirmation
    SMTP-->>Worker: Accepted, retryable failure, or terminal failure
    API-->>Passenger: Reservation result and email status
```

| State | Meaning |
| --- | --- |
| `accepted` | SMTP accepted the recipient. In capture mode, the message is in Mailpit |
| `pending` | Outbox row exists and has not yet been attempted |
| `retrying` | A delivery attempt failed and a retry is scheduled |
| `failed` | Retry limit reached |
| `disabled` | Email delivery is disabled in this environment |
| `not_requested` | No confirmation outbox row exists — usually legacy/test data |

Local Mailpit capture does not deliver to Gmail, Outlook, or any external inbox. It only accepts
and displays messages at `http://localhost:8025`.

## Local Setup

### Prerequisites

- Docker Desktop
- Docker Compose v2
- Git
- Optional: Node.js 20, if running API or web commands outside Docker

### Start the System

<details>
<summary>Bash (macOS / Linux / WSL)</summary>

```bash
cp .env.example .env
docker compose up --build
```
</details>

<details>
<summary>PowerShell</summary>

```powershell
Copy-Item .env.example .env
docker compose up --build
```
</details>

<details>
<summary>Windows Command Prompt</summary>

```bat
copy .env.example .env
docker compose up --build
```
</details>

Demo accounts are controlled in `.env`:

| Role | Variable |
| --- | --- |
| Administrator email | `SEED_ADMIN_EMAIL` |
| Administrator password | `SEED_ADMIN_PASSWORD` |
| Passenger email | `SEED_PASSENGER_EMAIL` |
| Passenger password | `SEED_PASSENGER_PASSWORD` |

Do not use demo users or example secrets in production.

## Configuration

### Required Environment Groups

| Group | Variables |
| --- | --- |
| Database | `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DATABASE_URL`, `DB_POOL_MAX` |
| Redis | `REDIS_URL` |
| API | `NODE_ENV`, `API_PORT`, `CORS_ORIGIN`, `ENABLE_SWAGGER`, `TRUST_PROXY` |
| Auth | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES`, `JWT_REFRESH_EXPIRES`, `OTP_PEPPER` |
| Email | `EMAIL_DELIVERY_ENABLED`, `EMAIL_DELIVERY_MODE`, `SMTP_VERIFY_ON_STARTUP`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, `SMTP_FROM` |
| SMTP auth | `SMTP_USER`, `SMTP_PASSWORD`, when the provider requires credentials |
| Local seed | `SEED_DEMO_USERS`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_PASSENGER_EMAIL`, `SEED_PASSENGER_PASSWORD` |
| Web build | `VITE_API_URL` |

### Production Validation

The API fails startup in production when unsafe configuration is detected:

- placeholder JWT or OTP secrets;
- identical access and refresh secrets;
- wildcard or missing CORS origin;
- demo-user seeding enabled;
- email delivery disabled, or capture mode instead of SMTP mode;
- SMTP verification disabled;
- `.local` sender domain;
- SMTP without implicit TLS or required STARTTLS.

### Real SMTP Setup

```bash
cp .env.smtp.example .env
```

| Port | Settings |
| --- | --- |
| `587` | `SMTP_SECURE=false`, `SMTP_REQUIRE_TLS=true` |
| `465` | `SMTP_SECURE=true`, `SMTP_REQUIRE_TLS=true` |

Use a sender address verified by the provider. For real deployments, configure SPF, DKIM, DMARC,
bounce handling, complaint handling, and delivery monitoring.

## Database and Reference Data

Migrations run through the `migrate` service. Reference data runs through the `seed` service.

| Code | Corridor |
| --- | --- |
| `MAIN` | Colombo Fort – Badulla |
| `MATALE` | Peradeniya Junction – Matale |
| `PUTTALAM` | Colombo Fort – Puttalam |
| `NORTHERN` | Colombo Fort – Kankesanthurai |
| `BATTICALOA` | Colombo Fort – Batticaloa |
| `TRINCOMALEE` | Colombo Fort – Trincomalee |
| `COAST` | Colombo Fort – Beliatta |
| `KV` | Colombo Fort – Avissawella |
| `TALAIMANNAR` | Colombo Fort – Talaimannar |
| `MIHINTALE` | Anuradhapura – Mihintale |

The seed is idempotent and creates forward and reverse reference services for future dates. It
is suitable for development and assessment, not live sales.

Sri Lanka Railways' public network and station material shaped the route catalogue. Generated
service times, train names, consists, and fares are labelled reference data. Official schedule,
consist, fare, disruption, and availability feeds remain a [launch gate](#production-launch-gates).

### Fresh Local Reset

Local/demo use only. Removes passenger bookings and reference data, preserves administrator
accounts, then reseeds. Refuses to run in production and requires the exact confirmation value:

```bash
docker compose run --rm -e CONFIRM_REFERENCE_RESET=RESET_REFERENCE_DATA seed npm run seed:reset
```

## API Surface

### Public

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/auth/register` | Request passenger registration OTP |
| `POST` | `/auth/verify-email` | Verify OTP and create passenger session |
| `POST` | `/auth/resend-verification` | Resend OTP with cooldown |
| `POST` | `/auth/login` | Log in as passenger or administrator |
| `POST` | `/auth/refresh` | Rotate refresh session |
| `POST` | `/auth/logout` | Revoke refresh session |
| `GET` | `/stations` | List searchable stations |
| `GET` | `/trips/search` | Search outbound and return journeys |
| `GET` | `/trips/:tripId/availability` | Advisory seat availability |

### Authenticated Passenger

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/reservations` | Commit a one-way or return reservation |
| `GET` | `/auth/me` | Return authenticated identity |
| `GET` | `/reservations/me` | List owned reservations |
| `DELETE` | `/reservations/:reservationId` | Cancel an owned reservation |
| `GET` | `/bookings/me` | List owned booking rows |
| `DELETE` | `/bookings/:bookingId` | Cancel an owned legacy booking |
| `GET` | `/profile` | Read personal profile |
| `PATCH` | `/profile` | Update personal profile |
| `POST` | `/profile/password` | Change password and revoke sessions |

### Administrator

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/admin/summary` | System summary |
| `GET` | `/admin/trips/:tripId/occupancy` | Train occupancy by segment |
| `GET` | `/admin/revenue` | Paginated train-wise revenue |
| `GET` | `/admin/audit-logs` | Redacted audit logs |
| `POST` | `/trips` | Create a scheduled trip |

## Security and Privacy

**Implemented:**

- password hashing with bcrypt;
- DTO allow-list validation with unknown-field rejection;
- email OTP verification before passenger account creation;
- HMAC-stored OTP values rather than plaintext OTP persistence;
- access tokens with expiry, refresh token rotation, server-side hashing, and reuse detection;
- HttpOnly, SameSite refresh cookie;
- passenger/admin role separation with object-ownership checks on profile, booking, reservation,
  and cancellation APIs;
- endpoint throttling on authentication and booking operations;
- Helmet and explicit CORS configuration;
- production environment validation (see [Configuration](#configuration));
- an audit log table for security and admin events;
- notification-outbox PII redaction after accepted delivery.

**PII minimization:**

- OTPs, token hashes, password hashes, and SMTP credentials are never exposed through the API;
- audit APIs do not return passenger PII;
- outbox rows are redacted after accepted send;
- only operationally required passenger profile fields are stored.

Everything not yet done to harden this for real-money production traffic is tracked as a single
list in [Production Launch Gates](#production-launch-gates) rather than duplicated here.

## Testing

```bash
# Full Docker-backed API suite
docker compose --profile test run --rm --build api-test

# API typecheck in Docker
docker compose --profile test run --rm api-test npm run typecheck

# Local package checks (requires Node.js 20)
cd api && npm ci && npm run typecheck && npm test
cd web && npm ci && npm run build
```

| Test Area | What It Proves |
| --- | --- |
| Booking concurrency | Overlap rejection, adjacent segment resale, deadlock handling, idempotency |
| Multi-seat reservations | Maximum five passengers, atomic grouped seat booking |
| Return journeys | Outbound and return commit together or roll back together |
| Cancellation | Cancelled segments become available again |
| Authentication | OTP, login, refresh rotation, password-change session revocation |
| Authorization | Passenger/admin boundary checks |
| Email | OTP and booking-confirmation acceptance, retry, failure, and redaction behavior |
| Reference seed | Nationwide route/station/trip completeness |
| Environment validation | Production email/security configuration failures |

## Operations

### Health

```bash
curl http://localhost:3000/health
```

```json
{ "status": "ok", "timestamp": "2026-08-04T00:00:00.000Z" }
```

### Logs

```bash
docker compose logs -f api
docker compose logs -f postgres
docker compose logs -f mailpit
```

### Rebuild / Stop / Reset Volume

```bash
docker compose build --no-cache api web seed migrate && docker compose up -d   # rebuild
docker compose down                                                            # stop
docker compose down -v   # stop AND delete the local database volume — only when you mean it
```

### Backup and Restore

No automated backup system ships in this repository. Before production, implement:

- encrypted scheduled PostgreSQL backups and restore drills;
- point-in-time recovery, if required by the business;
- documented RPO and RTO;
- offsite backup retention;
- a disaster recovery runbook with a named owner.

## Production Launch Gates

This is a production-*aligned* core implementation, not a complete public railway ticketing
system. Before selling real tickets:

1. Official schedules, train consists, station metadata, disruption data, and fare feeds.
2. Feed freshness monitoring and reconciliation against local inventory.
3. Payment authorization, expiring holds, refunds, gateway webhooks, financial reconciliation.
4. A verified transactional email provider with bounce and complaint handling.
5. Distributed rate limiting (Redis-backed or gateway-level) and abuse monitoring.
6. Centralized metrics, traces, logs, dashboards, and alerting.
7. Backup, restore, failover, and disaster recovery validation.
8. Accessibility acceptance testing for the passenger UI.
9. Load and concurrency testing against production-like data volume.
10. Security testing, dependency scanning, secrets management, threat-model sign-off.
11. Privacy review, retention policy, operational audit controls.
12. Production administrator provisioning and a break-glass process.

## Challenges Faced

- **Enforcing segment-level booking correctness under concurrency.** I found that PostgreSQL's
  GiST exclusion constraint correctly rejected overlapping seat ranges, but concurrent requests
  could also produce deadlock (`40P01`) or serialization (`40001`) errors. I kept the database
  constraint as the source of truth, rolled back failed transactions, and mapped these expected
  concurrency outcomes to a controlled `409 Conflict` instead of exposing a `500` error or
  allowing a partial reservation.
- **Keeping multi-seat and return reservations atomic.** I needed several seat allocations and,
  where applicable, both journeys to commit together without blocking valid adjacent-segment
  reuse. I handled the reservation, seat bookings, fare snapshot, and notification-outbox record
  inside one transaction, while keeping separately scheduled outbound and return trains
  independently cancellable after booking.
- **Preventing tests and repeated seeds from polluting the persistent database.** During local and
  CI testing, authentication throttles produced `429` responses and test fixtures left additional
  users, routes, and schedules behind. I preserved the real production limits, disabled
  throttling only inside the concurrency test application, added targeted fixture cleanup, and
  made the seed prune only unexpected unbooked future reference schedules while preserving
  booked and administrator-created trips. This also allowed me to keep the default timetable at
  ten future trips without deleting protected passenger data.
- **Reporting email delivery and cancellation states honestly.** A simple synchronous email call
  could either delay the booking transaction or claim success when delivery had not actually
  completed. I used a durable outbox, separated booking success from notification status, added
  retry handling, and limited train-cancellation emails to passengers holding reserved seats on
  the affected schedule. I also removed SMTP-specific and localhost messages from the passenger
  interface in favour of clear success, warning, and error feedback.
- **Supporting real journey timing and ticket identification.** Overnight trains initially relied
  only on clock times, which made next-day arrivals ambiguous. I changed schedule creation to use
  explicit departure and arrival dates and times, including after-midnight passenger searches.
  I also added a signed QR ticket for each reserved seat and an administrator verification view,
  so the exact train, station pair, coach, seat, cancellation state, and refund eligibility can
  be identified without treating a QR code as proof that a payment refund was completed.
- **Presenting occupancy in a way that matches segment-based resale.** A whole-trip occupancy
  total did not explain when the same physical seat could be reused. I changed the administrator
  view to show only the origin-to-destination pairs that were actually booked, with coach and seat
  visuals for the selected pair, instead of generating every intermediate station segment.

## Extra Credit Features

Evidenced by this document; if any of these aren't actually implemented, remove them before
submitting rather than leaving an inaccurate claim in the README.

- **Return journey booking** — outbound and return legs commit atomically in one request or not
  at all, extending the core segment-booking guarantee rather than treating the return leg as a
  separate, unrelated booking.
- **Multi-seat group booking** — one to five seats reserved together per request.
- **Admin dashboard beyond the minimum** — system summary, per-trip occupancy, paginated
  train-wise revenue, and a redacted audit log, not just an occupancy view.
- **Honest email-delivery UX** — the API distinguishes `accepted`, `pending`, `retrying`,
  `failed`, and `disabled` rather than a boolean "email sent," which is what the brief's
  "clearer handling of booking conflicts in the UI" extra-credit item is really asking for,
  applied to notification delivery as well as booking conflicts.
- **Production-environment validation at startup** — refuses to boot with placeholder secrets,
  disabled email, or unsafe CORS in `NODE_ENV=production`, rather than silently running unsafely.

Not evidenced anywhere in this document, and worth adding a write-up for if you built them
separately: a seat map visualization, and waitlisting for fully booked segments (both listed as
extra-credit options in the original brief).

## Project Structure

```text
train-seat-booking/
├── api/
│   ├── scripts/
│   │   ├── migrate.ts
│   │   ├── seed.ts
│   │   └── reset-reference-data.ts
│   ├── src/
│   │   ├── admin/
│   │   ├── audit/
│   │   ├── auth/
│   │   ├── bookings/
│   │   ├── common/
│   │   ├── config/
│   │   ├── db/
│   │   ├── email/
│   │   ├── fare/
│   │   ├── health/
│   │   ├── profile/
│   │   ├── routes/
│   │   ├── trips/
│   │   └── users/
│   └── test/
├── web/
│   └── src/
├── docker-compose.yml
├── .env.example
├── .env.smtp.example
├── README.md
└── SUBMISSION_NOTES.md
```

## Troubleshooting

**`Missing script: seed:reset`** — confirm `api/package.json` contains:

```json
"seed:reset": "ts-node -r tsconfig-paths/register scripts/reset-reference-data.ts"
```

then `docker compose build --no-cache seed`.

**`429 Too Many Requests` in tests** — a throttled endpoint was hit more than its test budget
allows. Rebuild after code changes:

```bash
docker compose build --no-cache api-test api seed migrate
docker compose --profile test run --rm --build api-test
```

**`40P01 deadlock detected`** — expected under high-concurrency exclusion-constraint checks. The
service maps booking deadlocks and serialization failures to `409 Conflict`, preserving the
no-partial-booking guarantee — this is the system working as designed, not a bug.

**Email says accepted but isn't in Gmail or Outlook** — check `EMAIL_DELIVERY_MODE`:
`capture` mode only ever reaches Mailpit (`http://localhost:8025`); `smtp` mode requires
checking your provider's logs, sender verification, SPF/DKIM/DMARC, spam folder, and bounce logs.

**Production startup fails** — the environment validator is intentionally strict. Check secrets,
CORS, email mode, SMTP TLS, sender domain, and demo-user flags against
[Production Validation](#production-validation).

## License

Submitted as a technical assessment. Not licensed for reuse or redistribution. All rights
reserved unless otherwise agreed with the reviewing organization.
