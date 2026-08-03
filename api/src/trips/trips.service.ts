import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { DB, Database, PG_POOL } from '../db/db.module';
import { trips, stations, routes } from '../db/schema';
import { FareService } from '../fare/fare.service';

export interface SeatAvailability {
  seatId: number;
  coachNumber: string;
  seatNumber: string;
  available: boolean;
}

@Injectable()
export class TripsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly fareService: FareService,
  ) {}

  async listTrips(routeId?: number) {
    if (routeId !== undefined && (!Number.isInteger(routeId) || routeId <= 0)) {
      throw new BadRequestException('routeId must be a positive integer');
    }
    if (routeId !== undefined) {
      return this.db
        .select()
        .from(trips)
        .where(eq(trips.routeId, routeId))
        .orderBy(asc(trips.departureDate));
    }
    return this.db.select().from(trips).orderBy(asc(trips.departureDate));
  }

  async getTripOrThrow(tripId: string) {
    const [trip] = await this.db.select().from(trips).where(eq(trips.id, tripId));
    if (!trip) {
      throw new NotFoundException(`Trip ${tripId} not found`);
    }
    return trip;
  }

  async createTrip(routeId: number, departureDate: string) {
    const today = new Date().toISOString().slice(0, 10);
    if (departureDate < today) {
      throw new BadRequestException('departureDate cannot be in the past');
    }
    const [route] = await this.db.select({ id: routes.id }).from(routes).where(eq(routes.id, routeId));
    if (!route) throw new NotFoundException(`Route ${routeId} not found`);

    try {
      const [trip] = await this.db
        .insert(trips)
        .values({ routeId, departureDate })
        .returning();
      return trip;
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new ConflictException('A trip already exists for this route and departure date');
      }
      throw error;
    }
  }

  /**
   * Validates that origin/destination are real, ordered stations on this
   * trip's route, then returns every reserved seat with an `available` flag
   * for that specific leg -- a seat already booked for a non-overlapping
   * leg (e.g. Kandy -> Badulla) still shows as available for a request
   * covering Colombo Fort -> Kandy. This is the segment-booking behavior
   * the whole system exists to provide.
   *
   * The overlap check itself is delegated to Postgres's `&&` range operator
   * (NOT EXISTS ... leg && int4range(...)) rather than reimplemented in
   * application code, for the same reason the booking write path uses the
   * exclusion constraint: the database is authoritative on range overlap.
   */
  async getAvailability(
    tripId: string,
    originIdx: number,
    destIdx: number,
  ): Promise<{ seats: SeatAvailability[]; fare: number }> {
    const trip = await this.getTripOrThrow(tripId);

    if (trip.status !== 'scheduled') {
      throw new BadRequestException(`Trip is ${trip.status}, not open for booking`);
    }
    if (trip.departureDate < new Date().toISOString().slice(0, 10)) {
      throw new BadRequestException('Trip has already departed and is not open for booking');
    }

    if (destIdx <= originIdx) {
      throw new BadRequestException('destination must come after origin along the route');
    }

    const routeStations = await this.db
      .select()
      .from(stations)
      .where(eq(stations.routeId, trip.routeId));

    const indices = new Set(routeStations.map((s) => s.sequenceIndex));
    if (!indices.has(originIdx) || !indices.has(destIdx)) {
      throw new BadRequestException('origin/destination do not correspond to stations on this route');
    }

    const { rows } = await this.pool.query<{
      seat_id: number;
      coach_number: string;
      seat_number: string;
      available: boolean;
    }>(
      `
      SELECT
        s.id AS seat_id,
        c.coach_number,
        s.seat_number,
        NOT EXISTS (
          SELECT 1 FROM bookings b
          WHERE b.trip_id = $1
            AND b.seat_id = s.id
            AND b.status = 'confirmed'
            AND b.leg && int4range($2, $3)
        ) AS available
      FROM seats s
      JOIN coaches c ON c.id = s.coach_id
      WHERE c.route_id = $4 AND c.type = 'reserved'
      ORDER BY c.coach_number ASC, s.id ASC
      `,
      [tripId, originIdx, destIdx, trip.routeId],
    );

    const fare = await this.fareService.calculateFare(trip.routeId, originIdx, destIdx);

    return {
      fare,
      seats: rows.map((r) => ({
        seatId: r.seat_id,
        coachNumber: r.coach_number,
        seatNumber: r.seat_number,
        available: r.available,
      })),
    };
  }
}
