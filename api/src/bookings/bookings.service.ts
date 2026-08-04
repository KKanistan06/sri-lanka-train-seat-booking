import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { PG_POOL } from '../db/db.module';
import { BookingEmailJourney } from '../email/email.service';
import { NotificationOutboxService } from '../email/notification-outbox.service';
import { FareService, TravelClass } from '../fare/fare.service';
import { CreateReservationDto, ReservationJourneyDto } from './dto/create-reservation.dto';

const PG_EXCLUSION_VIOLATION = '23P01';
const PG_UNIQUE_VIOLATION = '23505';
const PG_FOREIGN_KEY_VIOLATION = '23503';
const PG_CHECK_VIOLATION = '23514';
const PG_SERIALIZATION_FAILURE = '40001';
const PG_DEADLOCK_DETECTED = '40P01';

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
  ticketCode: string;
}

interface TripContext {
  id: string;
  routeId: number;
  trainName: string;
  departureDate: string;
  from: string;
  to: string;
  departs: Date | string;
  arrives: Date | string;
}

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly fareService: FareService,
    private readonly outbox: NotificationOutboxService,
  ) {}

  /** Compatibility endpoint for a one-seat, one-way reservation. */
  async bookSeat(
    tripId: string,
    passenger: AuthenticatedUser,
    input: { seatId: number; origin: number; destination: number; idempotencyKey: string },
  ): Promise<BookingRecord> {
    const reservation = await this.createReservation(passenger, {
      passengerCount: 1,
      idempotencyKey: input.idempotencyKey,
      journeys: [
        {
          tripId,
          origin: input.origin,
          destination: input.destination,
          seatIds: [input.seatId],
        },
      ],
    });
    return this.getBookingByIdOrThrow(reservation.journeys[0].seats[0].bookingId);
  }

  async createReservation(passenger: AuthenticatedUser, input: CreateReservationDto): Promise<any> {
    this.validateReservationShape(input);
    const existing = await this.findReservationByIdempotency(passenger.id, input.idempotencyKey);
    if (existing) {
      await this.tryImmediateEmailDispatch(existing);
      return this.getReservationByIdOrThrow(existing);
    }

    const client = await this.pool.connect();
    let committed = false;
    try {
      await client.query('BEGIN');
      const insertedReservation = await client.query<{ id: string }>(
        `INSERT INTO reservations (passenger_id, idempotency_key, passenger_count)
         VALUES ($1, $2, $3) RETURNING id`,
        [passenger.id, input.idempotencyKey, input.passengerCount],
      );
      const reservationId = insertedReservation.rows[0].id;
      const emailJourneys: BookingEmailJourney[] = [];
      const contexts: TripContext[] = [];
      let totalFare = 0;

      for (let journeyIndex = 0; journeyIndex < input.journeys.length; journeyIndex++) {
        const journey = input.journeys[journeyIndex];
        const context = await this.getTripContext(client, journey);
        contexts.push(context);
        const selectedSeats = await this.getSelectedSeats(
          client,
          context.routeId,
          journey.seatIds,
        );
        const classes = new Set(selectedSeats.map((seat) => seat.travel_class));
        if (classes.size !== 1) {
          throw new BadRequestException('All seats in one journey must use the same class');
        }
        const travelClass = selectedSeats[0].travel_class;
        if (journey.travelClass && journey.travelClass !== travelClass) {
          throw new BadRequestException('Selected seats do not match the requested class');
        }
        const farePerSeat = await this.fareService.calculateFare(
          context.routeId,
          journey.origin,
          journey.destination,
          client,
          travelClass,
        );
        const lowerIndex = Math.min(journey.origin, journey.destination);
        const upperIndex = Math.max(journey.origin, journey.destination);

        const emailSeats: BookingEmailJourney['seats'] = [];
        for (let seatIndex = 0; seatIndex < selectedSeats.length; seatIndex++) {
          const seat = selectedSeats[seatIndex];
          const insertedBooking = await client.query<{ id: string; ticket_code: string }>(
            `INSERT INTO bookings (
               trip_id, seat_id, passenger_id, reservation_id, leg, fare,
               idempotency_key, origin_sequence_index, destination_sequence_index
             ) VALUES (
               $1, $2, $3, $4, int4range($5, $6), $7, $8, $9, $10
             )
             RETURNING id, ticket_code`,
            [
              journey.tripId,
              seat.id,
              passenger.id,
              reservationId,
              lowerIndex,
              upperIndex,
              farePerSeat,
              `${input.idempotencyKey}:${journeyIndex}:${seatIndex}`,
              journey.origin,
              journey.destination,
            ],
          );
          emailSeats.push({
            bookingId: insertedBooking.rows[0].id,
            ticketCode: insertedBooking.rows[0].ticket_code,
            coachNumber: seat.coach_number,
            seatNumber: seat.seat_number,
          });
        }
        totalFare += farePerSeat * selectedSeats.length;
        emailJourneys.push({
          trainName: context.trainName,
          date: context.departureDate,
          from: context.from,
          to: context.to,
          travelClass,
          seats: emailSeats,
        });
      }

      this.validateReturnPair(contexts);
      const roundedTotal = Math.round(totalFare * 100) / 100;
      await client.query('UPDATE reservations SET total_fare = $2 WHERE id = $1', [
        reservationId,
        roundedTotal,
      ]);
      await this.outbox.queueBookingConfirmation(client, passenger.email, {
        reservationId,
        passengerCount: input.passengerCount,
        totalFare: roundedTotal.toFixed(2),
        journeys: emailJourneys,
      });
      await client.query('COMMIT');
      committed = true;
      await this.tryImmediateEmailDispatch(reservationId);
      return this.getReservationByIdOrThrow(reservationId);
    } catch (error: any) {
      if (!committed) await client.query('ROLLBACK');
      if (
        error?.code === PG_EXCLUSION_VIOLATION ||
        error?.code === PG_UNIQUE_VIOLATION ||
        error?.code === PG_SERIALIZATION_FAILURE ||
        error?.code === PG_DEADLOCK_DETECTED
      ) {
        const existingId = await this.findReservationByIdempotency(
          passenger.id,
          input.idempotencyKey,
        );
        if (existingId) {
          await this.tryImmediateEmailDispatch(existingId);
          return this.getReservationByIdOrThrow(existingId);
        }
        if (error?.code === PG_EXCLUSION_VIOLATION) {
          throw new ConflictException(
            'One or more selected seats are no longer available. No seats were booked; refresh availability and select again.',
          );
        }
        if (
          error?.code === PG_SERIALIZATION_FAILURE ||
          error?.code === PG_DEADLOCK_DETECTED
        ) {
          throw new ConflictException(
            'The reservation conflicted with another concurrent booking. No seats were booked; refresh availability and try again.',
          );
        }
        throw new ConflictException('Duplicate reservation request');
      }
      if (error?.code === PG_FOREIGN_KEY_VIOLATION || error?.code === PG_CHECK_VIOLATION) {
        throw new BadRequestException('Invalid reservation request');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async listReservations(passengerId: string) {
    const result = await this.pool.query<{ id: string }>(
      'SELECT id FROM reservations WHERE passenger_id = $1 ORDER BY created_at DESC',
      [passengerId],
    );
    return Promise.all(result.rows.map((row) => this.getReservationByIdOrThrow(row.id)));
  }

  async cancelReservation(reservationId: string, requester: AuthenticatedUser) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const reservationResult = await client.query<{
        passenger_id: string;
        status: 'confirmed' | 'partially_cancelled' | 'cancelled';
      }>(
        `SELECT passenger_id, status
         FROM reservations
         WHERE id = $1
         FOR UPDATE`,
        [reservationId],
      );
      const reservation = reservationResult.rows[0];
      if (!reservation) throw new NotFoundException(`Reservation ${reservationId} not found`);
      if (reservation.passenger_id !== requester.id) {
        throw new ForbiddenException('You can only cancel your own reservations');
      }
      if (reservation.status === 'cancelled') {
        await client.query('COMMIT');
      } else {
        const departureResult = await client.query<{ first_departure: Date | string | null }>(
          `SELECT MIN(origin_stop.scheduled_departure) AS first_departure
           FROM bookings b
           JOIN trips t ON t.id = b.trip_id
           JOIN stations origin_station
             ON origin_station.route_id = t.route_id
            AND origin_station.sequence_index = b.origin_sequence_index
           JOIN trip_stop_times origin_stop
             ON origin_stop.trip_id = t.id AND origin_stop.station_id = origin_station.id
           WHERE b.reservation_id = $1 AND b.status = 'confirmed'`,
          [reservationId],
        );
        const firstDeparture = departureResult.rows[0]?.first_departure;
        if (!firstDeparture) {
          throw new BadRequestException('Reservation has no scheduled journey to cancel');
        }
        if (new Date(firstDeparture).getTime() <= Date.now()) {
          throw new BadRequestException('Past or already-started reservations cannot be cancelled');
        }

        await client.query(
          `UPDATE reservations SET status = 'cancelled', cancelled_at = COALESCE(cancelled_at, now())
           WHERE id = $1`,
          [reservationId],
        );
        await client.query(
          `UPDATE bookings
           SET status = 'cancelled',
               cancelled_at = COALESCE(cancelled_at, now()),
               cancellation_source = COALESCE(cancellation_source, 'passenger')
           WHERE reservation_id = $1 AND status = 'confirmed'`,
          [reservationId],
        );
        await client.query('COMMIT');
      }
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return this.getReservationByIdOrThrow(reservationId);
  }

  async cancelReservationJourney(
    reservationId: string,
    tripId: string,
    requester: AuthenticatedUser,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const reservationResult = await client.query<{ passenger_id: string; status: string }>(
        `SELECT passenger_id, status FROM reservations WHERE id = $1 FOR UPDATE`,
        [reservationId],
      );
      const reservation = reservationResult.rows[0];
      if (!reservation) throw new NotFoundException(`Reservation ${reservationId} not found`);
      if (reservation.passenger_id !== requester.id) {
        throw new ForbiddenException('You can only cancel your own reservation journeys');
      }

      const journeyResult = await client.query<{ departure_at: Date | string; active_count: string }>(
        `SELECT MIN(origin_stop.scheduled_departure) AS departure_at, COUNT(*) AS active_count
         FROM bookings b
         JOIN trips t ON t.id = b.trip_id
         JOIN stations origin_station
           ON origin_station.route_id = t.route_id
          AND origin_station.sequence_index = b.origin_sequence_index
         JOIN trip_stop_times origin_stop
           ON origin_stop.trip_id = t.id AND origin_stop.station_id = origin_station.id
         WHERE b.reservation_id = $1 AND b.trip_id = $2 AND b.status = 'confirmed'`,
        [reservationId, tripId],
      );
      const journey = journeyResult.rows[0];
      if (!journey?.departure_at || Number(journey.active_count) === 0) {
        throw new BadRequestException('This reservation journey is already cancelled or does not exist');
      }
      if (new Date(journey.departure_at).getTime() <= Date.now()) {
        throw new BadRequestException('Past or already-started journeys cannot be cancelled');
      }

      await client.query(
        `UPDATE bookings
         SET status = 'cancelled', cancelled_at = COALESCE(cancelled_at, now()),
             cancellation_source = 'passenger'
         WHERE reservation_id = $1 AND trip_id = $2 AND status = 'confirmed'`,
        [reservationId, tripId],
      );
      await client.query(
        `UPDATE reservations r
         SET status = CASE
               WHEN EXISTS (
                 SELECT 1 FROM bookings remaining
                 WHERE remaining.reservation_id = r.id AND remaining.status = 'confirmed'
               ) THEN 'partially_cancelled'
               ELSE 'cancelled'
             END,
             cancelled_at = CASE
               WHEN EXISTS (
                 SELECT 1 FROM bookings remaining
                 WHERE remaining.reservation_id = r.id AND remaining.status = 'confirmed'
               ) THEN NULL
               ELSE COALESCE(r.cancelled_at, now())
             END
         WHERE r.id = $1`,
        [reservationId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return this.getReservationByIdOrThrow(reservationId);
  }

  async cancelBooking(bookingId: string, requester: AuthenticatedUser): Promise<BookingRecord> {
    const owner = await this.pool.query<{ passenger_id: string; reservation_id: string | null }>(
      'SELECT passenger_id, reservation_id FROM bookings WHERE id = $1',
      [bookingId],
    );
    const booking = owner.rows[0];
    if (!booking) throw new NotFoundException(`Booking ${bookingId} not found`);
    if (booking.passenger_id !== requester.id) {
      throw new ForbiddenException('You can only cancel your own bookings');
    }
    if (booking.reservation_id) {
      await this.cancelReservation(booking.reservation_id, requester);
      return this.getBookingByIdOrThrow(bookingId);
    }
    await this.pool.query(
      `UPDATE bookings
       SET status = 'cancelled', cancelled_at = now(), cancellation_source = 'passenger'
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
    return rows.map((row: any) => this.mapRow(row));
  }

  private validateReservationShape(input: CreateReservationDto): void {
    for (const journey of input.journeys) {
      if (journey.seatIds.length !== input.passengerCount) {
        throw new BadRequestException(
          'Each journey must contain exactly one seat for every passenger',
        );
      }
      if (journey.origin === journey.destination) {
        throw new BadRequestException('Origin and destination must be different stations');
      }
    }
  }

  private validateReturnPair(contexts: TripContext[]): void {
    if (contexts.length !== 2) return;
    const [outbound, returning] = contexts;
    if (
      outbound.from.toLowerCase() !== returning.to.toLowerCase() ||
      outbound.to.toLowerCase() !== returning.from.toLowerCase()
    ) {
      throw new BadRequestException('Return journey must reverse the outbound origin and destination');
    }
    if (new Date(returning.departs).getTime() <= new Date(outbound.arrives).getTime()) {
      throw new BadRequestException('Return journey must depart after the outbound journey arrives');
    }
  }

  private async getTripContext(
    client: PoolClient,
    journey: ReservationJourneyDto,
  ): Promise<TripContext> {
    const result = await client.query<{
      id: string;
      route_id: number;
      train_name: string;
      departure_date: string;
      status: string;
      from_name: string;
      to_name: string;
      origin_order: number;
      destination_order: number;
      departs: Date | string;
      arrives: Date | string;
    }>(
      `SELECT
         t.id, t.route_id, t.train_name, t.departure_date, t.status,
         origin_station.name AS from_name,
         destination_station.name AS to_name,
         origin_stop.stop_order AS origin_order,
         destination_stop.stop_order AS destination_order,
         origin_stop.scheduled_departure AS departs,
         destination_stop.scheduled_arrival AS arrives
       FROM trips t
       JOIN stations origin_station
         ON origin_station.route_id = t.route_id AND origin_station.sequence_index = $2
       JOIN stations destination_station
         ON destination_station.route_id = t.route_id AND destination_station.sequence_index = $3
       JOIN trip_stop_times origin_stop
         ON origin_stop.trip_id = t.id AND origin_stop.station_id = origin_station.id
       JOIN trip_stop_times destination_stop
         ON destination_stop.trip_id = t.id AND destination_stop.station_id = destination_station.id
       WHERE t.id = $1
       FOR SHARE OF t`,
      [journey.tripId, journey.origin, journey.destination],
    );
    const row = result.rows[0];
    if (!row) throw new BadRequestException('Trip does not serve the selected stations');
    if (row.status !== 'scheduled') {
      throw new BadRequestException(`Trip is ${row.status}, not open for booking`);
    }
    if (row.origin_order >= row.destination_order) {
      throw new BadRequestException('Selected stations are not in this train’s travel direction');
    }
    if (new Date(row.departs).getTime() <= Date.now()) {
      throw new BadRequestException('This departure is no longer open for booking');
    }
    return {
      id: row.id,
      routeId: row.route_id,
      trainName: row.train_name,
      departureDate: row.departure_date,
      from: row.from_name,
      to: row.to_name,
      departs: row.departs,
      arrives: row.arrives,
    };
  }

  private async getSelectedSeats(client: PoolClient, routeId: number, seatIds: number[]) {
    const result = await client.query<{
      id: number;
      coach_number: string;
      seat_number: string;
      travel_class: TravelClass;
    }>(
      `SELECT s.id, c.coach_number, s.seat_number, c.travel_class
       FROM seats s
       JOIN coaches c ON c.id = s.coach_id
       WHERE s.id = ANY($1::int[]) AND c.route_id = $2 AND c.type = 'reserved'
       ORDER BY s.id`,
      [seatIds, routeId],
    );
    if (result.rows.length !== seatIds.length) {
      throw new BadRequestException('One or more selected seats are invalid for this route');
    }
    return result.rows;
  }

  private async findReservationByIdempotency(
    passengerId: string,
    idempotencyKey: string,
  ): Promise<string | undefined> {
    const result = await this.pool.query<{ id: string }>(
      'SELECT id FROM reservations WHERE passenger_id = $1 AND idempotency_key = $2',
      [passengerId, idempotencyKey],
    );
    return result.rows[0]?.id;
  }

  private async getReservationByIdOrThrow(reservationId: string): Promise<any> {
    const result = await this.pool.query(
      `SELECT
         r.id AS reservation_id, r.status AS reservation_status,
         r.passenger_count, r.total_fare, r.created_at, r.cancelled_at,
         b.id AS booking_id, b.trip_id, b.fare, b.status AS booking_status,
         b.cancelled_at AS booking_cancelled_at, b.cancellation_source, b.ticket_code,
         t.train_name, t.departure_date, t.status AS trip_status,
         c.travel_class, c.coach_number, s.seat_number,
         origin_station.name AS origin_name,
         destination_station.name AS destination_name,
         origin_stop.scheduled_departure AS departs,
         destination_stop.scheduled_arrival AS arrives
       FROM reservations r
       JOIN bookings b ON b.reservation_id = r.id
       JOIN trips t ON t.id = b.trip_id
       JOIN seats s ON s.id = b.seat_id
       JOIN coaches c ON c.id = s.coach_id
       JOIN stations origin_station
         ON origin_station.route_id = t.route_id
        AND origin_station.sequence_index = b.origin_sequence_index
       JOIN stations destination_station
         ON destination_station.route_id = t.route_id
        AND destination_station.sequence_index = b.destination_sequence_index
       JOIN trip_stop_times origin_stop
         ON origin_stop.trip_id = t.id AND origin_stop.station_id = origin_station.id
       JOIN trip_stop_times destination_stop
         ON destination_stop.trip_id = t.id AND destination_stop.station_id = destination_station.id
       WHERE r.id = $1
       ORDER BY origin_stop.scheduled_departure, c.coach_number, s.id`,
      [reservationId],
    );
    if (!result.rows[0]) throw new NotFoundException(`Reservation ${reservationId} not found`);
    const first = result.rows[0];
    const emailDelivery = await this.outbox.getBookingConfirmationStatus(reservationId);
    const journeyMap = new Map<string, any>();
    for (const row of result.rows) {
      let journey = journeyMap.get(row.trip_id);
      if (!journey) {
        journey = {
          tripId: row.trip_id,
          trainName: row.train_name,
          departureDate: row.departure_date,
          departs: row.departs,
          arrives: row.arrives,
          from: row.origin_name,
          to: row.destination_name,
          travelClass: row.travel_class,
          farePerSeat: row.fare,
          status: row.booking_status,
          tripStatus: row.trip_status,
          cancelledAt: row.booking_cancelled_at,
          cancellationSource: row.cancellation_source,
          seats: [],
        };
        journeyMap.set(row.trip_id, journey);
      }
      journey.seats.push({
        bookingId: row.booking_id,
        ticketCode: row.ticket_code,
        coachNumber: row.coach_number,
        seatNumber: row.seat_number,
      });
    }
    return {
      id: first.reservation_id,
      status: first.reservation_status,
      passengerCount: Number(first.passenger_count),
      totalFare: first.total_fare,
      createdAt: first.created_at,
      cancelledAt: first.cancelled_at,
      emailDelivery,
      journeys: Array.from(journeyMap.values()),
    };
  }

  private async tryImmediateEmailDispatch(reservationId: string): Promise<void> {
    try {
      await this.outbox.dispatchBookingConfirmationNow(reservationId);
    } catch {
      // The reservation is already committed. Preserve booking success and let
      // the durable worker retry instead of converting an email outage into a
      // misleading booking failure.
      this.logger.error(
        `Immediate confirmation-email dispatch failed for reservation ${reservationId}`,
      );
      this.outbox.kick();
    }
  }

  private async getBookingByIdOrThrow(bookingId: string): Promise<BookingRecord> {
    const { rows } = await this.pool.query(`${this.selectBookingSql()} WHERE b.id = $1`, [bookingId]);
    if (!rows[0]) throw new NotFoundException(`Booking ${bookingId} not found`);
    return this.mapRow(rows[0]);
  }

  private selectBookingSql(): string {
    return `
      SELECT
        b.id, b.fare, b.status, b.created_at, b.cancelled_at, b.passenger_id,
        b.ticket_code,
        t.departure_date,
        s.seat_number, c.coach_number,
        os.name AS origin_name, ds.name AS destination_name,
        COALESCE(b.origin_sequence_index, lower(b.leg)) AS origin_idx,
        COALESCE(b.destination_sequence_index, upper(b.leg)) AS destination_idx
      FROM bookings b
      JOIN trips t ON t.id = b.trip_id
      JOIN seats s ON s.id = b.seat_id
      JOIN coaches c ON c.id = s.coach_id
      JOIN stations os ON os.route_id = t.route_id
        AND os.sequence_index = COALESCE(b.origin_sequence_index, lower(b.leg))
      JOIN stations ds ON ds.route_id = t.route_id
        AND ds.sequence_index = COALESCE(b.destination_sequence_index, upper(b.leg))
    `;
  }

  private mapRow(row: any): BookingRecord {
    return {
      id: row.id,
      fare: row.fare,
      status: row.status,
      createdAt: row.created_at,
      cancelledAt: row.cancelled_at,
      departureDate: row.departure_date,
      seatNumber: row.seat_number,
      coachNumber: row.coach_number,
      originName: row.origin_name,
      destinationName: row.destination_name,
      originIdx: row.origin_idx,
      destinationIdx: row.destination_idx,
      ticketCode: row.ticket_code,
    };
  }
}
