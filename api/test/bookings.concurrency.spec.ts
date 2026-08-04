import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '../src/app.module';

/**
 * This is the single most important test file in the project.
 *
 * It doesn't mock anything -- it runs real concurrent HTTP requests against
 * a real Postgres instance (see DATABASE_URL / CI workflow) to prove the
 * actual correctness claim described in README.md ("Concurrency model"):
 *
 *   1. Two overlapping booking attempts on the same seat -> exactly one
 *      succeeds, the other gets a clean 409, no double-booking.
 *   2. Two genuinely non-overlapping (adjacent) legs on the same seat ->
 *      BOTH succeed concurrently -- proving the design doesn't over-serialize
 *      bookings that don't actually conflict (the whole point of
 *      segment-based booking).
 *   3. A retried request with the same idempotency key returns the original
 *      booking rather than erroring or duplicating.
 */
describe('Bookings concurrency (GiST exclusion constraint)', () => {
  let app: INestApplication;
  let pool: Pool;
  let tokenA: string;
  let tokenB: string;
  let adminToken: string;
  const createdRouteIds: number[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    pool = new Pool({ connectionString: process.env.DATABASE_URL });

    // Two reusable authenticated users are created once and shared across
    // every test below. This suite overrides only the test application's
    // throttler because it intentionally sends concurrent bursts to prove the
    // database exclusion constraint; production throttling remains unchanged.
    // Reusing the users also keeps fixture creation and cleanup small. This is
    // safe because the exclusion constraint under test is scoped to
    // (trip_id, seat_id, leg), not to
    // which passenger is making the request -- two concurrent attempts
    // conflict identically whether they come from the same token or two
    // different ones, so two fixed passenger tokens exercise the exact
    // same concurrency behavior without hammering an unrelated endpoint.
    // A third administrator token is used only for schedule-cancellation coverage.
    [tokenA, tokenB, adminToken] = await Promise.all([
      registerUser(),
      registerUser(),
      registerUser('admin'),
    ]);
  });

  afterAll(async () => {
    await cleanupFixtures();
    await pool.end();
    await app.close();
  });

  async function cleanupFixtures() {
    if (createdRouteIds.length === 0 && createdUserIds.length === 0) return;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (createdUserIds.length > 0) {
        await client.query(
          `DELETE FROM notification_outbox outbox
           WHERE outbox.message_key IN (
             SELECT 'booking:' || id::text
             FROM reservations
             WHERE passenger_id = ANY($1::uuid[])
           )
              OR EXISTS (
                SELECT 1 FROM trips t
                WHERE t.route_id = ANY($2::int[])
                  AND outbox.message_key LIKE 'trip-cancel:' || t.id::text || ':%'
              )`,
          [createdUserIds, createdRouteIds],
        );
        await client.query(
          `DELETE FROM bookings
           WHERE passenger_id = ANY($1::uuid[])
              OR trip_id IN (
                SELECT id FROM trips WHERE route_id = ANY($2::int[])
              )`,
          [createdUserIds, createdRouteIds],
        );
        await client.query(
          'DELETE FROM reservations WHERE passenger_id = ANY($1::uuid[])',
          [createdUserIds],
        );
        await client.query(
          'DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])',
          [createdUserIds],
        );
        await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
      }

      if (createdRouteIds.length > 0) {
        await client.query('DELETE FROM trips WHERE route_id = ANY($1::int[])', [
          createdRouteIds,
        ]);
        await client.query('DELETE FROM coaches WHERE route_id = ANY($1::int[])', [
          createdRouteIds,
        ]);
        await client.query(
          'DELETE FROM segment_fares WHERE route_id = ANY($1::int[])',
          [createdRouteIds],
        );
        await client.query('DELETE FROM stations WHERE route_id = ANY($1::int[])', [
          createdRouteIds,
        ]);
        await client.query('DELETE FROM routes WHERE id = ANY($1::int[])', [createdRouteIds]);
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function createFixture(seatCount = 6) {
    const routeRes = await pool.query<{ id: number }>(
      `INSERT INTO routes (name, is_reference_data) VALUES ($1, false) RETURNING id`,
      [`Test Route ${randomUUID()}`],
    );
    const routeId = routeRes.rows[0].id;
    createdRouteIds.push(routeId);

    const stationNames = ['A', 'B', 'C', 'D'];
    for (let i = 0; i < stationNames.length; i++) {
      await pool.query(
        `INSERT INTO stations (route_id, name, sequence_index, distance_km) VALUES ($1,$2,$3,$4)`,
        [routeId, stationNames[i], i, i * 50],
      );
    }
    for (let i = 0; i < stationNames.length - 1; i++) {
      await pool.query(
        `INSERT INTO segment_fares (route_id, from_sequence_index, rate) VALUES ($1,$2,$3)`,
        [routeId, i, 100],
      );
    }

    const coachRes = await pool.query<{ id: number }>(
      `INSERT INTO coaches (route_id, coach_number, type, travel_class)
       VALUES ($1,'R1','reserved','third') RETURNING id`,
      [routeId],
    );
    const coachId = coachRes.rows[0].id;

    const seatIds: number[] = [];
    for (let seatNumber = 1; seatNumber <= seatCount; seatNumber++) {
      const seatRes = await pool.query<{ id: number }>(
        `INSERT INTO seats (coach_id, seat_number) VALUES ($1,$2) RETURNING id`,
        [coachId, String(seatNumber)],
      );
      seatIds.push(seatRes.rows[0].id);
    }

    const tripRes = await pool.query<{ id: string }>(
      `INSERT INTO trips (route_id, departure_date, status)
       VALUES ($1, CURRENT_DATE + ($2 || ' days')::interval, 'scheduled') RETURNING id`,
      [routeId, Math.floor(Math.random() * 10000)],
    );
    const tripId = tripRes.rows[0].id;

    await pool.query(
      `INSERT INTO trip_stop_times (
         trip_id, station_id, stop_order, scheduled_arrival, scheduled_departure
       )
       SELECT
         $1, id, sequence_index,
         ((CURRENT_DATE + interval '10001 days' + time '08:00') AT TIME ZONE 'Asia/Colombo')
           + sequence_index * interval '15 minutes',
         ((CURRENT_DATE + interval '10001 days' + time '08:02') AT TIME ZONE 'Asia/Colombo')
           + sequence_index * interval '15 minutes'
       FROM stations WHERE route_id = $2`,
      [tripId, routeId],
    );

    return { seatId: seatIds[0], seatIds, tripId, routeId };
  }

  async function createReverseTrip(routeId: number) {
    const trip = await pool.query<{ id: string }>(
      `INSERT INTO trips (route_id, departure_date, status, train_name, service_code)
       VALUES ($1, CURRENT_DATE + interval '10001 days', 'scheduled', 'Return Test', $2)
       RETURNING id`,
      [routeId, `RETURN-${randomUUID()}`],
    );
    await pool.query(
      `INSERT INTO trip_stop_times (
         trip_id, station_id, stop_order, scheduled_arrival, scheduled_departure
       )
       SELECT
         $1, id, 3 - sequence_index,
         ((CURRENT_DATE + interval '10001 days' + time '12:00') AT TIME ZONE 'Asia/Colombo')
           + (3 - sequence_index) * interval '15 minutes',
         ((CURRENT_DATE + interval '10001 days' + time '12:02') AT TIME ZONE 'Asia/Colombo')
           + (3 - sequence_index) * interval '15 minutes'
       FROM stations WHERE route_id = $2`,
      [trip.rows[0].id, routeId],
    );
    return trip.rows[0].id;
  }

  async function registerUser(role: 'passenger' | 'admin' = 'passenger'): Promise<string> {
    const email = `user-${randomUUID()}@test.local`;
    const password = 'TestPass123!';
    const user = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, role, first_name, last_name)
       VALUES ($1, $2, $3, 'Concurrency', 'Tester')
       RETURNING id`,
      [email, await bcrypt.hash(password, 4), role],
    );
    createdUserIds.push(user.rows[0].id);
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    return res.body.accessToken;
  }

  it('allows exactly one of two concurrent overlapping bookings on the same seat', async () => {
    const { seatId, tripId } = await createFixture();

    const attempt = (token: string) =>
      request(app.getHttpServer())
        .post(`/trips/${tripId}/bookings`)
        .set('Authorization', `Bearer ${token}`)
        .send({ seatId, origin: 0, destination: 2, idempotencyKey: randomUUID() });

    const [resA, resB] = await Promise.all([attempt(tokenA), attempt(tokenB)]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
  });

  it('allows two concurrent bookings on the same seat for non-overlapping adjacent legs', async () => {
    const { seatId, tripId } = await createFixture();

    const legA = request(app.getHttpServer())
      .post(`/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ seatId, origin: 0, destination: 1, idempotencyKey: randomUUID() });

    const legB = request(app.getHttpServer())
      .post(`/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ seatId, origin: 1, destination: 2, idempotencyKey: randomUUID() });

    const [resA, resB] = await Promise.all([legA, legB]);

    expect(resA.status).toBe(201);
    expect(resB.status).toBe(201);
  });

  it('a retried request with the same idempotency key returns the original booking', async () => {
    const { seatId, tripId } = await createFixture();
    const token = tokenA;
    const idempotencyKey = randomUUID();

    const first = await request(app.getHttpServer())
      .post(`/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${token}`)
      .send({ seatId, origin: 0, destination: 1, idempotencyKey })
      .expect(201);

    const retry = await request(app.getHttpServer())
      .post(`/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${token}`)
      .send({ seatId, origin: 0, destination: 1, idempotencyKey })
      .expect(201);

    expect(retry.body.id).toBe(first.body.id);
  });

  it('rejects a leg where destination does not come after origin', async () => {
    const { seatId, tripId } = await createFixture();

    await request(app.getHttpServer())
      .post(`/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ seatId, origin: 2, destination: 0, idempotencyKey: randomUUID() })
      .expect(400);
  });

  it('frees a segment for rebooking once the original booking is cancelled', async () => {
    const { seatId, tripId } = await createFixture();
    const token = tokenA;

    const booked = await request(app.getHttpServer())
      .post(`/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${token}`)
      .send({ seatId, origin: 0, destination: 2, idempotencyKey: randomUUID() })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/bookings/${booked.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${token}`)
      .send({ seatId, origin: 0, destination: 2, idempotencyKey: randomUUID() })
      .expect(201);
  });

  it('atomically allows only one overlapping two-seat reservation', async () => {
    const { seatIds, tripId } = await createFixture();
    const attempt = (token: string) =>
      request(app.getHttpServer())
        .post('/reservations')
        .set('Authorization', `Bearer ${token}`)
        .send({
          passengerCount: 2,
          idempotencyKey: randomUUID(),
          journeys: [{ tripId, origin: 0, destination: 2, seatIds: seatIds.slice(0, 2) }],
        });

    const [responseA, responseB] = await Promise.all([attempt(tokenA), attempt(tokenB)]);
    expect([responseA.status, responseB.status].sort((a, b) => a - b)).toEqual([201, 409]);

    const confirmed = await pool.query(
      `SELECT COUNT(*)::int AS count FROM bookings
       WHERE trip_id = $1 AND seat_id = ANY($2::int[]) AND status = 'confirmed'`,
      [tripId, seatIds.slice(0, 2)],
    );
    expect(confirmed.rows[0].count).toBe(2);
  });

  it('allows concurrent multi-seat reservations on adjacent non-overlapping segments', async () => {
    const { seatIds, tripId } = await createFixture();
    const reserve = (token: string, origin: number, destination: number) =>
      request(app.getHttpServer())
        .post('/reservations')
        .set('Authorization', `Bearer ${token}`)
        .send({
          passengerCount: 2,
          idempotencyKey: randomUUID(),
          journeys: [{ tripId, origin, destination, seatIds: seatIds.slice(0, 2) }],
        });

    const [responseA, responseB] = await Promise.all([
      reserve(tokenA, 0, 1),
      reserve(tokenB, 1, 2),
    ]);
    expect(responseA.status).toBe(201);
    expect(responseB.status).toBe(201);
  });

  it('accepts at most five seats in one reservation', async () => {
    const { seatIds, tripId } = await createFixture();
    const token = tokenA;
    const accepted = await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        passengerCount: 5,
        idempotencyKey: randomUUID(),
        journeys: [{ tripId, origin: 0, destination: 1, seatIds: seatIds.slice(0, 5) }],
      })
      .expect(201);

    const outbox = await pool.query<{ payload: { passengerCount: number; journeys: Array<{ seats: string[] }> } }>(
      `SELECT payload FROM notification_outbox WHERE message_key = $1`,
      [`booking:${accepted.body.id}`],
    );
    expect(outbox.rows[0].payload.passengerCount).toBe(5);
    expect(outbox.rows[0].payload.journeys[0].seats).toHaveLength(5);

    await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        passengerCount: 6,
        idempotencyKey: randomUUID(),
        journeys: [{ tripId, origin: 2, destination: 3, seatIds }],
      })
      .expect(400);
  });

  it('releases every cancelled multi-seat segment while preserving adjacent bookings', async () => {
    const { seatIds, tripId } = await createFixture();
    const selectedSeats = seatIds.slice(0, 2);

    const original = await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        passengerCount: 2,
        idempotencyKey: randomUUID(),
        journeys: [{ tripId, origin: 0, destination: 2, seatIds: selectedSeats }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        passengerCount: 2,
        idempotencyKey: randomUUID(),
        journeys: [{ tripId, origin: 2, destination: 3, seatIds: selectedSeats }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/reservations/${original.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        passengerCount: 2,
        idempotencyKey: randomUUID(),
        journeys: [{ tripId, origin: 0, destination: 2, seatIds: selectedSeats }],
      })
      .expect(201);
  });


  it('cancels only the selected scheduled train and leaves the return schedule active', async () => {
    const { seatId, tripId: outboundTripId, routeId } = await createFixture();
    const returnTripId = await createReverseTrip(routeId);
    const reservation = await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        passengerCount: 1,
        idempotencyKey: randomUUID(),
        journeys: [
          { tripId: outboundTripId, origin: 0, destination: 2, seatIds: [seatId] },
          { tripId: returnTripId, origin: 2, destination: 0, seatIds: [seatId] },
        ],
      })
      .expect(201);

    const cancelled = await request(app.getHttpServer())
      .patch(`/trips/${outboundTripId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(cancelled.body).toMatchObject({
      id: outboundTripId,
      status: 'cancelled',
      cancelledReservations: 1,
      fullyCancelledReservations: 0,
      partiallyCancelledReservations: 1,
      cancelledBookings: 1,
      cancellationEmailsQueued: 1,
    });

    const databaseState = await pool.query(
      `SELECT t.id AS trip_id, t.status AS trip_status,
              r.status AS reservation_status, b.status AS booking_status,
              b.cancellation_source
       FROM bookings b
       JOIN trips t ON t.id = b.trip_id
       JOIN reservations r ON r.id = b.reservation_id
       WHERE r.id = $1
       ORDER BY t.id`,
      [reservation.body.id],
    );
    const outbound = databaseState.rows.find((row) => row.trip_id === outboundTripId);
    const returning = databaseState.rows.find((row) => row.trip_id === returnTripId);
    expect(outbound).toMatchObject({
      trip_status: 'cancelled',
      reservation_status: 'partially_cancelled',
      booking_status: 'cancelled',
      cancellation_source: 'trip',
    });
    expect(returning).toMatchObject({
      trip_status: 'scheduled',
      reservation_status: 'partially_cancelled',
      booking_status: 'confirmed',
      cancellation_source: null,
    });

    const cancellationEmail = await pool.query(
      `SELECT message_type, payload FROM notification_outbox
       WHERE message_key = $1`,
      [`trip-cancel:${outboundTripId}:${reservation.body.id}`],
    );
    expect(cancellationEmail.rows[0]).toMatchObject({
      message_type: 'trip_cancellation',
      payload: expect.objectContaining({ tripId: outboundTripId, reservationId: reservation.body.id }),
    });

    await request(app.getHttpServer())
      .post(`/trips/${outboundTripId}/bookings`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ seatId, origin: 0, destination: 2, idempotencyKey: randomUUID() })
      .expect(400);
  });

  it('lets a passenger cancel one journey without cancelling the separate return schedule', async () => {
    const { seatId, tripId: outboundTripId, routeId } = await createFixture();
    const returnTripId = await createReverseTrip(routeId);
    const reservation = await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        passengerCount: 1,
        idempotencyKey: randomUUID(),
        journeys: [
          { tripId: outboundTripId, origin: 0, destination: 2, seatIds: [seatId] },
          { tripId: returnTripId, origin: 2, destination: 0, seatIds: [seatId] },
        ],
      })
      .expect(201);

    const cancelled = await request(app.getHttpServer())
      .delete(`/reservations/${reservation.body.id}/trips/${outboundTripId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(cancelled.body.status).toBe('partially_cancelled');
    expect(cancelled.body.journeys.find((journey: any) => journey.tripId === outboundTripId))
      .toMatchObject({ status: 'cancelled', cancellationSource: 'passenger' });
    expect(cancelled.body.journeys.find((journey: any) => journey.tripId === returnTripId))
      .toMatchObject({ status: 'confirmed', tripStatus: 'scheduled' });
  });

  it('commits outbound and return seats together or rolls back the complete reservation', async () => {
    const { seatIds, tripId: outboundTripId, routeId } = await createFixture();
    const returnTripId = await createReverseTrip(routeId);

    await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        passengerCount: 1,
        idempotencyKey: randomUUID(),
        journeys: [{ tripId: returnTripId, origin: 2, destination: 0, seatIds: [seatIds[0]] }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        passengerCount: 2,
        idempotencyKey: randomUUID(),
        journeys: [
          { tripId: outboundTripId, origin: 0, destination: 2, seatIds: seatIds.slice(0, 2) },
          { tripId: returnTripId, origin: 2, destination: 0, seatIds: seatIds.slice(0, 2) },
        ],
      })
      .expect(409);

    const rolledBackOutbound = await pool.query(
      `SELECT COUNT(*)::int AS count FROM bookings
       WHERE trip_id = $1 AND seat_id = ANY($2::int[]) AND status = 'confirmed'`,
      [outboundTripId, seatIds.slice(0, 2)],
    );
    expect(rolledBackOutbound.rows[0].count).toBe(0);

    const successful = await request(app.getHttpServer())
      .post('/reservations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        passengerCount: 2,
        idempotencyKey: randomUUID(),
        journeys: [
          { tripId: outboundTripId, origin: 0, destination: 2, seatIds: seatIds.slice(0, 2) },
          { tripId: returnTripId, origin: 2, destination: 0, seatIds: seatIds.slice(2, 4) },
        ],
      })
      .expect(201);
    expect(successful.body.journeys).toHaveLength(2);
    expect(successful.body.journeys.map((journey: { seats: unknown[] }) => journey.seats.length))
      .toEqual([2, 2]);
  });
});
