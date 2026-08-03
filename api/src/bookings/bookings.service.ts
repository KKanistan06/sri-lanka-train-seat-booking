import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../db/db.module';
import { FareService } from '../fare/fare.service';
import { AuthenticatedUser } from '../auth/jwt.strategy';

// Postgres error codes we specifically branch on.
// https://www.postgresql.org/docs/current/errcodes-appendix.html
const PG_EXCLUSION_VIOLATION = '23P01';
const PG_UNIQUE_VIOLATION = '23505';
const PG_FOREIGN_KEY_VIOLATION = '23503';
const PG_CHECK_VIOLATION = '23514';

export interface BookingRecord {
  id: string;
  fare: string;
  status: 'confirmed' | 'cancelled';
  createdAt: Date;
  cancelledAt: Date | null;
  departureDate: string;
  seatNumber: string;
  coachNumber: string;
  originName: string;
  destinationName: string;
  originIdx: number;
  destinationIdx: number;
}

@Injectable()
export class BookingsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly fareService: FareService,
  ) {}

  /**
   * The core write path. See DESIGN_DOC.md section 6 for the full reasoning.
   *
   * Correctness does NOT depend on application-level locking here: the
   * `bookings_no_overlapping_confirmed_legs` GiST exclusion constraint is
   * the actual arbiter. This method's job is just to (a) validate the
   * request makes sense, (b) attempt the insert inside a transaction, and
   * (c) translate the two Postgres error codes that matter -- exclusion
   * violation and idempotency-key collision -- into the right HTTP
   * response. READ COMMITTED (Postgres's default) is sufficient; we do not
   * need SERIALIZABLE, because the constraint's guarantee is enforced by
   * the index itself at commit time, independent of isolation level.
   */
  async bookSeat(
    tripId: string,
    passenger: AuthenticatedUser,
    input: { seatId: number; origin: number; destination: number; idempotencyKey: string },
  ): Promise<BookingRecord> {
    if (input.destination <= input.origin) {
      throw new BadRequestException('destination must come after origin along the route');
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const trip = await this.getTripForUpdateContext(client, tripId);

      const stationCheck = await client.query<{ station_count: number }>(
        `SELECT COUNT(*)::int AS station_count
         FROM stations
         WHERE route_id = $1 AND sequence_index = ANY($2::int[])`,
        [trip.route_id, [input.origin, input.destination]],
      );
      if (stationCheck.rows[0].station_count !== 2) {
        throw new BadRequestException(
          'origin/destination do not correspond to stations on this route',
        );
      }

      const seatCheck = await client.query<{ id: number; type: string; route_id: number }>(
        `SELECT s.id, c.type, c.route_id
         FROM seats s JOIN coaches c ON c.id = s.coach_id
         WHERE s.id = $1`,
        [input.seatId],
      );
      const seat = seatCheck.rows[0];
      if (!seat) {
        throw new NotFoundException(`Seat ${input.seatId} not found`);
      }
      if (seat.route_id !== trip.route_id) {
        throw new BadRequestException('Seat does not belong to this trip\u2019s route');
      }
      if (seat.type !== 'reserved') {
        throw new BadRequestException(
          'Only seats in reserved coaches can be booked through this system',
        );
      }

      const fare = await this.fareService.calculateFare(
        trip.route_id,
        input.origin,
        input.destination,
        client,
      );

      const insertResult = await client.query<{ id: string }>(
        `INSERT INTO bookings (trip_id, seat_id, passenger_id, leg, fare, idempotency_key)
         VALUES ($1, $2, $3, int4range($4, $5), $6, $7)
         RETURNING id`,
        [tripId, input.seatId, passenger.id, input.origin, input.destination, fare, input.idempotencyKey],
      );

      await client.query('COMMIT');

      return this.getBookingByIdOrThrow(insertResult.rows[0].id);
    } catch (err: any) {
      await client.query('ROLLBACK');

      if (err?.code === PG_EXCLUSION_VIOLATION || err?.code === PG_UNIQUE_VIOLATION) {
        // A retried request can violate both the idempotency unique index and
        // the seat/leg exclusion constraint. PostgreSQL does not promise which
        // one is reported first, so check the key for either error code before
        // deciding this was a different passenger's seat conflict.
        const existing = await this.pool.query<{ id: string }>(
          `SELECT id FROM bookings WHERE idempotency_key = $1 AND passenger_id = $2`,
          [input.idempotencyKey, passenger.id],
        );
        if (existing.rows[0]) {
          return this.getBookingByIdOrThrow(existing.rows[0].id);
        }

        if (err?.code === PG_EXCLUSION_VIOLATION) {
          throw new ConflictException(
            'This seat is no longer available for the requested leg. Please refresh availability and try another seat or segment.',
          );
        }
        throw new ConflictException('Duplicate booking request');
      }

      if (err?.code === PG_FOREIGN_KEY_VIOLATION || err?.code === PG_CHECK_VIOLATION) {
        throw new BadRequestException('Invalid booking request');
      }

      throw err;
    } finally {
      client.release();
    }
  }

  async cancelBooking(bookingId: string, requester: AuthenticatedUser): Promise<BookingRecord> {
    const owner = await this.pool.query<{ passenger_id: string }>(
      `SELECT passenger_id FROM bookings WHERE id = $1`,
      [bookingId],
    );
    const booking = owner.rows[0];
    if (!booking) {
      throw new NotFoundException(`Booking ${bookingId} not found`);
    }
    if (booking.passenger_id !== requester.id) {
      throw new ForbiddenException('You can only cancel your own bookings');
    }

    // Idempotent: cancelling an already-cancelled booking is a no-op, not an error.
    // This also immediately frees the segment for other passengers since the
    // exclusion constraint only applies WHERE status = 'confirmed'.
    await this.pool.query(
      `UPDATE bookings SET status = 'cancelled', cancelled_at = now()
       WHERE id = $1 AND status = 'confirmed'`,
      [bookingId],
    );

    return this.getBookingByIdOrThrow(bookingId);
  }

  async listForPassenger(passengerId: string): Promise<BookingRecord[]> {
    const { rows } = await this.pool.query(
      `${this.selectBookingSql()} WHERE b.passenger_id = $1 ORDER BY b.created_at DESC`,
      [passengerId],
    );
    return rows.map((r: any) => this.mapRow(r));
  }

  private async getBookingByIdOrThrow(bookingId: string): Promise<BookingRecord> {
    const { rows } = await this.pool.query(
      `${this.selectBookingSql()} WHERE b.id = $1`,
      [bookingId],
    );
    if (!rows[0]) {
      throw new NotFoundException(`Booking ${bookingId} not found`);
    }
    return this.mapRow(rows[0]);
  }

  private async getTripForUpdateContext(
    client: PoolClient,
    tripId: string,
  ): Promise<{ id: string; route_id: number; status: string; departed: boolean }> {
    const { rows } = await client.query<{
      id: string;
      route_id: number;
      status: string;
      departed: boolean;
    }>(
      `SELECT id, route_id, status, departure_date < CURRENT_DATE AS departed
       FROM trips WHERE id = $1`,
      [tripId],
    );
    const trip = rows[0];
    if (!trip) {
      throw new NotFoundException(`Trip ${tripId} not found`);
    }
    if (trip.status !== 'scheduled') {
      throw new BadRequestException(`Trip is ${trip.status}, not open for booking`);
    }
    if (trip.departed) {
      throw new BadRequestException('Trip has already departed and is not open for booking');
    }
    return trip;
  }

  private selectBookingSql(): string {
    return `
      SELECT
        b.id, b.fare, b.status, b.created_at, b.cancelled_at, b.passenger_id,
        t.departure_date,
        s.seat_number, c.coach_number,
        os.name AS origin_name, ds.name AS destination_name,
        lower(b.leg) AS origin_idx, upper(b.leg) AS destination_idx
      FROM bookings b
      JOIN trips t ON t.id = b.trip_id
      JOIN seats s ON s.id = b.seat_id
      JOIN coaches c ON c.id = s.coach_id
      JOIN stations os ON os.route_id = t.route_id AND os.sequence_index = lower(b.leg)
      JOIN stations ds ON ds.route_id = t.route_id AND ds.sequence_index = upper(b.leg)
    `;
  }

  private mapRow(r: any): BookingRecord {
    return {
      id: r.id,
      fare: r.fare,
      status: r.status,
      createdAt: r.created_at,
      cancelledAt: r.cancelled_at,
      departureDate: r.departure_date,
      seatNumber: r.seat_number,
      coachNumber: r.coach_number,
      originName: r.origin_name,
      destinationName: r.destination_name,
      originIdx: r.origin_idx,
      destinationIdx: r.destination_idx,
    };
  }
}
