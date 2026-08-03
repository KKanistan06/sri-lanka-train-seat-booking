# Sri Lanka Segment-Based Train Seat Booking

A multi-corridor seat-booking implementation for the Sri Lanka Railways network. A physical seat can
be sold for multiple non-overlapping legs of one trip, while PostgreSQL prevents overlapping confirmed
bookings even when passengers submit requests concurrently.

The implementation keeps the selected stack: NestJS/TypeScript, Drizzle, PostgreSQL, Redis,
React/Vite, TanStack Query, and Tailwind CSS.

## Important data boundary

The seed covers ten passenger-line corridors published by Sri Lanka Railways:

1. Main Line
2. Matale Line
3. Puttalam Line
4. Northern Line
5. Batticaloa Line
6. Trincomalee Line
7. Coast Line
8. Kelani Valley Line
9. Talaimannar Line
10. Mihintale Line

The line catalogue and station order are source-grounded. Seeded departure dates, train consists,
seat inventory, and fares are explicitly `is_reference_data=true`; they are not represented as a live
Sri Lanka Railways timetable or tariff. A real deployment must replace those values through an
approved operational feed before sales are enabled.

Sources:

- [Sri Lanka Railways 2023 Administration Report](https://www.railway.gov.lk/web/images/pdf/admin%20report_2023.pdf)
- [Sri Lanka Railways station directory](https://www.railway.gov.lk/web/index.php?Itemid=191&id=165&lang=en&option=com_content&view=article)
- [Sri Lanka Railways published fare catalogue](https://railway.gov.lk/web/index.php?Itemid=200&catid=53%3Acommercial-notices&id=474%3A-2022&lang=en&option=com_content&view=article)

Industrial harbour/Kolonnawa spurs are not passenger reservation corridors and are not seeded.
Cross-line interchange through one ticket is not implemented; each booking belongs to one configured
corridor and trip.

## Run locally

Requirements: Docker Desktop with Docker Compose.

```bash
cp .env.example .env
docker compose up --build
```

- Web: http://localhost:5173
- API: http://localhost:3000
- Swagger in development: http://localhost:3000/api/docs

The included `.env` values are local-development placeholders. Set long random, distinct JWT secrets,
disable `SEED_DEMO_USERS`, disable Swagger, and use HTTPS before a production deployment. The API
rejects placeholder secrets and demo-user seeding when `NODE_ENV=production`.

Local demo accounts are controlled by `.env`:

- Passenger: `SEED_PASSENGER_EMAIL` / `SEED_PASSENGER_PASSWORD`
- Administrator: `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`

Do not use those accounts or passwords outside local development.

## Role separation and session security

- Public registration always creates a `passenger`; clients cannot submit a role.
- Passenger booking endpoints require the passenger role.
- Admin endpoints require the admin role.
- Admin users are redirected to an admin-only shell and cannot access Search or My Bookings.
- Access tokens are held in browser memory, not local storage.
- Refresh tokens are HttpOnly, Secure in production, SameSite cookies.
- Only refresh-token hashes are persisted; tokens rotate on every refresh.
- Reuse of an old refresh token revokes the account's active refresh sessions.
- Admin logins and configuration changes are recorded without raw tokens, IP addresses, or user agents.

## Validation

From a clean Docker environment:

```bash
docker compose run --rm api-test npm run typecheck
docker compose run --rm api-test
docker compose build web
```

The API tests include:

- two users racing for the same overlapping seat segment: exactly one succeeds;
- two users booking adjacent non-overlapping segments: both succeed;
- cancellation releasing only the cancelled segment;
- idempotent booking retries;
- passenger/admin API isolation;
- HttpOnly refresh-cookie behavior, rotation, and reuse detection.
- all ten configured passenger corridors having stations and future reference trips.

## Main implementation decisions

- PostgreSQL `int4range` plus a GiST exclusion constraint is the source of truth for concurrency.
- Cancellation is a status transition; confirmed-only exclusion immediately makes the segment reusable.
- Route selection is explicit in both passenger and admin interfaces; no code selects the first route
  silently.
- Unknown station distances remain `NULL` rather than being fabricated. Station sequence—not distance—is
  the booking-range invariant.
- The admin dashboard contains only operational functions: network summary, trip creation, occupancy,
  revenue, and audit events.

See [DESIGN_DOC.md](./DESIGN_DOC.md) for the core concurrency rationale and data model.

## Remaining production integrations

This repository provides the booking and authorization core. Real ticket sales still require controlled
integrations for current schedules, consists, approved fares, payment authorization/refunds/reconciliation,
notifications after commit, and the deployment platform's monitoring, backup, restore, and disaster-
recovery procedures.

The frontend currently uses React Router only in client-side declarative SPA mode. The npm advisory on
React Router 7.18.2 concerns server/RSC action processing, which this Vite SPA does not use; no server
action or RSC endpoint exists in this project.
