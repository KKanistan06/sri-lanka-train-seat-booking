import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';

/**
 * This is the single most important test file in the project.
 *
 * It doesn't mock anything -- it runs real concurrent HTTP requests against
 * a real Postgres instance (see DATABASE_URL / CI workflow) to prove the
 * actual correctness claim the whole design rests on (DESIGN_DOC.md §6):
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

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    await pool.end();
    await app.close();
  });

  async function createFixture() {
    const routeRes = await pool.query<{ id: number }>(
      `INSERT INTO routes (name) VALUES ($1) RETURNING id`,
      [`Test Route ${randomUUID()}`],
    );
    const routeId = routeRes.rows[0].id;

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
      `INSERT INTO coaches (route_id, coach_number, type) VALUES ($1,'R1','reserved') RETURNING id`,
      [routeId],
    );
    const coachId = coachRes.rows[0].id;

    const seatRes = await pool.query<{ id: number }>(
      `INSERT INTO seats (coach_id, seat_number) VALUES ($1,'1') RETURNING id`,
      [coachId],
    );
    const seatId = seatRes.rows[0].id;

    const tripRes = await pool.query<{ id: string }>(
      `INSERT INTO trips (route_id, departure_date, status)
       VALUES ($1, CURRENT_DATE + ($2 || ' days')::interval, 'scheduled') RETURNING id`,
      [routeId, Math.floor(Math.random() * 10000)],
    );
    const tripId = tripRes.rows[0].id;

    return { seatId, tripId };
  }

  async function registerUser(): Promise<string> {
    const email = `user-${randomUUID()}@test.local`;
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'TestPass123!' })
      .expect(201);
    return res.body.accessToken;
  }

  it('allows exactly one of two concurrent overlapping bookings on the same seat', async () => {
    const { seatId, tripId } = await createFixture();
    const [tokenA, tokenB] = await Promise.all([registerUser(), registerUser()]);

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
    const [tokenA, tokenB] = await Promise.all([registerUser(), registerUser()]);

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
    const token = await registerUser();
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
    const token = await registerUser();

    await request(app.getHttpServer())
      .post(`/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${token}`)
      .send({ seatId, origin: 2, destination: 0, idempotencyKey: randomUUID() })
      .expect(400);
  });

  it('frees a segment for rebooking once the original booking is cancelled', async () => {
    const { seatId, tripId } = await createFixture();
    const token = await registerUser();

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
});
