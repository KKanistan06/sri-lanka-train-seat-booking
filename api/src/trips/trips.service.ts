import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { randomUUID } from 'crypto';
import { DB, Database, PG_POOL } from '../db/db.module';
import { routes, trips } from '../db/schema';
import { FareService, TravelClass } from '../fare/fare.service';
import { NotificationOutboxService } from '../email/notification-outbox.service';
import { TicketEmailSeat, TripCancellationEmailPayload } from '../email/email.service';

export interface SeatAvailability {
  seatId: number;
  coachNumber: string;
  seatNumber: string;
  travelClass: TravelClass;
  available: boolean;
}

export interface JourneyOption {
  tripId: string;
  routeId: number;
  routeName: string;
  trainName: string;
  serviceCode: string | null;
  serviceFrom: string;
  serviceTo: string;
  serviceDepartureAt: string;
  serviceArrivalAt: string;
  departureDate: string;
  departs: string;
  arrives: string;
  from: string;
  to: string;
  originIndex: number;
  destinationIndex: number;
  travelClass: TravelClass;
  available: number;
  price: number;
  isReferenceData: boolean;
}

export interface CancelTripResult {
  id: string;
  routeId: number;
  departureDate: string;
  status: 'cancelled';
  trainName: string;
  serviceCode: string | null;
  serviceFrom: string;
  serviceTo: string;
  departureAt: string;
  arrivalAt: string;
  cancelledReservations: number;
  fullyCancelledReservations: number;
  partiallyCancelledReservations: number;
  cancelledBookings: number;
  cancellationEmailsQueued: number;
}

@Injectable()
export class TripsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly fareService: FareService,
    private readonly outbox: NotificationOutboxService,
  ) {}

  async listTrips(routeId?: number) {
    if (routeId !== undefined && (!Number.isInteger(routeId) || routeId <= 0)) {
      throw new BadRequestException('routeId must be a positive integer');
    }
    const { rows } = await this.pool.query(
      `SELECT
         t.id,
         t.route_id,
         t.departure_date,
         t.status,
         t.train_name,
         t.service_code,
         origin_station.name AS service_from,
         destination_station.name AS service_to,
         origin_stop.scheduled_departure AS departure_at,
         destination_stop.scheduled_arrival AS arrival_at
       FROM trips t
       JOIN trip_stop_times origin_stop
         ON origin_stop.trip_id = t.id AND origin_stop.stop_order = 0
       JOIN stations origin_station ON origin_station.id = origin_stop.station_id
       JOIN LATERAL (
         SELECT stop.station_id, stop.scheduled_arrival
         FROM trip_stop_times stop
         WHERE stop.trip_id = t.id
         ORDER BY stop.stop_order DESC
         LIMIT 1
       ) destination_stop ON true
       JOIN stations destination_station ON destination_station.id = destination_stop.station_id
       WHERE ($1::int IS NULL OR t.route_id = $1)
       ORDER BY origin_stop.scheduled_departure, t.train_name`,
      [routeId ?? null],
    );
    return rows.map((row: any) => this.mapTripRow(row));
  }

  async getTripOrThrow(tripId: string) {
    const [trip] = await this.db.select().from(trips).where(eq(trips.id, tripId));
    if (!trip) throw new NotFoundException(`Trip ${tripId} not found`);
    return trip;
  }

  async createTrip(input: {
    routeId: number;
    departureDate: string;
    arrivalDate: string;
    trainName: string;
    serviceCode?: string;
    departureTime: string;
    arrivalTime: string;
    direction: 'forward' | 'reverse';
  }) {
    const start = new Date(`${input.departureDate}T${input.departureTime}:00+05:30`);
    const end = new Date(`${input.arrivalDate}T${input.arrivalTime}:00+05:30`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Departure and arrival must use valid dates and times');
    }
    if (start.getTime() <= Date.now()) {
      throw new BadRequestException('Departure must be in the future');
    }
    if (end.getTime() <= start.getTime()) {
      throw new BadRequestException('Arrival must be after departure');
    }
    const durationMs = end.getTime() - start.getTime();
    if (durationMs > 48 * 60 * 60_000) {
      throw new BadRequestException('Journey duration cannot exceed 48 hours');
    }

    const [route] = await this.db
      .select({ id: routes.id })
      .from(routes)
      .where(eq(routes.id, input.routeId));
    if (!route) throw new NotFoundException(`Route ${input.routeId} not found`);

    const stationResult = await this.pool.query<{ id: number; name: string }>(
      'SELECT id, name FROM stations WHERE route_id = $1 ORDER BY sequence_index',
      [input.routeId],
    );
    if (stationResult.rows.length < 2) {
      throw new BadRequestException('Route must contain at least two stations');
    }
    const orderedStations =
      input.direction === 'reverse' ? [...stationResult.rows].reverse() : stationResult.rows;
    const trainName = input.trainName.trim();
    const serviceCode = input.serviceCode?.trim() || `ADMIN-${randomUUID()}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO trips (route_id, departure_date, train_name, service_code, status)
         VALUES ($1, $2, $3, $4, 'scheduled') RETURNING *`,
        [input.routeId, input.departureDate, trainName, serviceCode],
      );
      const trip = inserted.rows[0];
      for (let stopOrder = 0; stopOrder < orderedStations.length; stopOrder++) {
        const progress = stopOrder / (orderedStations.length - 1);
        const arrival = new Date(start.getTime() + Math.round(durationMs * progress));
        const isFirst = stopOrder === 0;
        const isLast = stopOrder === orderedStations.length - 1;
        const departure = isFirst || isLast ? arrival : new Date(arrival.getTime() + 2 * 60_000);
        await client.query(
          `INSERT INTO trip_stop_times (
             trip_id, station_id, stop_order, scheduled_arrival, scheduled_departure
           ) VALUES ($1, $2, $3, $4, $5)`,
          [trip.id, orderedStations[stopOrder].id, stopOrder, arrival, departure],
        );
      }
      await client.query('COMMIT');
      return this.mapTripRow({
        ...trip,
        service_from: orderedStations[0].name,
        service_to: orderedStations[orderedStations.length - 1].name,
        departure_at: start,
        arrival_at: end,
      });
    } catch (error: any) {
      await client.query('ROLLBACK');
      if (error?.code === '23505') {
        throw new ConflictException('This route already has the same service code on that date');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async cancelTrip(tripId: string): Promise<CancelTripResult> {
    const client = await this.pool.connect();
    let notificationsQueued = 0;
    try {
      await client.query('BEGIN');
      const tripResult = await client.query(
        `SELECT
           t.id,
           t.route_id,
           t.departure_date,
           t.status,
           t.train_name,
           t.service_code,
           origin_station.name AS service_from,
           destination_station.name AS service_to,
           origin_stop.scheduled_departure AS departure_at,
           destination_stop.scheduled_arrival AS arrival_at
         FROM trips t
         JOIN trip_stop_times origin_stop
           ON origin_stop.trip_id = t.id AND origin_stop.stop_order = 0
         JOIN stations origin_station ON origin_station.id = origin_stop.station_id
         JOIN LATERAL (
           SELECT stop.station_id, stop.scheduled_arrival
           FROM trip_stop_times stop
           WHERE stop.trip_id = t.id
           ORDER BY stop.stop_order DESC
           LIMIT 1
         ) destination_stop ON true
         JOIN stations destination_station ON destination_station.id = destination_stop.station_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [tripId],
      );
      const trip = tripResult.rows[0];
      if (!trip) throw new NotFoundException(`Trip ${tripId} not found`);
      if (trip.status === 'cancelled') {
        throw new ConflictException('This scheduled trip is already cancelled');
      }
      if (trip.status !== 'scheduled') {
        throw new BadRequestException(`Trip is ${trip.status} and cannot be cancelled`);
      }
      if (new Date(trip.departure_at).getTime() <= Date.now()) {
        throw new BadRequestException('A trip cannot be cancelled after its departure time');
      }

      const affectedRows = await client.query<{
        booking_id: string;
        reservation_id: string | null;
        recipient_email: string;
        ticket_code: string;
        coach_number: string;
        seat_number: string;
        from_name: string;
        to_name: string;
        passenger_departure_at: Date | string;
      }>(
        `SELECT
           b.id AS booking_id,
           b.reservation_id,
           u.email AS recipient_email,
           b.ticket_code,
           c.coach_number,
           s.seat_number,
           origin_station.name AS from_name,
           destination_station.name AS to_name,
           origin_stop.scheduled_departure AS passenger_departure_at
         FROM bookings b
         JOIN users u ON u.id = b.passenger_id
         JOIN seats s ON s.id = b.seat_id
         JOIN coaches c ON c.id = s.coach_id AND c.type = 'reserved'
         JOIN trips booked_trip ON booked_trip.id = b.trip_id
         JOIN stations origin_station
           ON origin_station.route_id = booked_trip.route_id
          AND origin_station.sequence_index = b.origin_sequence_index
         JOIN stations destination_station
           ON destination_station.route_id = booked_trip.route_id
          AND destination_station.sequence_index = b.destination_sequence_index
         JOIN trip_stop_times origin_stop
           ON origin_stop.trip_id = booked_trip.id
          AND origin_stop.station_id = origin_station.id
         WHERE b.trip_id = $1
           AND b.status = 'confirmed'
         ORDER BY b.reservation_id NULLS LAST, b.passenger_id, b.id`,
        [tripId],
      );

      const notificationGroups = new Map<
        string,
        {
          recipientEmail: string;
          notificationKey: string;
          payload: TripCancellationEmailPayload;
        }
      >();
      for (const row of affectedRows.rows) {
        const notificationKey = row.reservation_id ?? `booking-${row.booking_id}`;
        const groupKey = [
          notificationKey,
          row.from_name,
          row.to_name,
          new Date(row.passenger_departure_at).toISOString(),
        ].join(':');
        let group = notificationGroups.get(groupKey);
        if (!group) {
          group = {
            recipientEmail: row.recipient_email,
            notificationKey,
            payload: {
              tripId,
              reservationId: row.reservation_id,
              trainName: trip.train_name,
              date: trip.departure_date,
              departureAt: new Date(row.passenger_departure_at).toISOString(),
              from: row.from_name,
              to: row.to_name,
              seats: [],
            },
          };
          notificationGroups.set(groupKey, group);
        }
        const seat: TicketEmailSeat = {
          bookingId: row.booking_id,
          ticketCode: row.ticket_code,
          coachNumber: row.coach_number,
          seatNumber: row.seat_number,
        };
        group.payload.seats.push(seat);
      }

      for (const group of notificationGroups.values()) {
        await this.outbox.queueTripCancellation(
          client,
          group.recipientEmail,
          group.notificationKey,
          group.payload,
        );
        notificationsQueued++;
      }

      const reservationIds = Array.from(
        new Set(
          affectedRows.rows
            .map((row) => row.reservation_id)
            .filter((value): value is string => value !== null),
        ),
      );

      const cancelledBookings = await client.query(
        `UPDATE bookings
         SET status = 'cancelled',
             cancelled_at = COALESCE(cancelled_at, now()),
             cancellation_source = 'trip'
         WHERE trip_id = $1 AND status = 'confirmed'`,
        [tripId],
      );

      let fullyCancelledReservations = 0;
      let partiallyCancelledReservations = 0;
      if (reservationIds.length > 0) {
        const reservationUpdates = await client.query<{ status: string }>(
          `UPDATE reservations r
           SET status = CASE
                 WHEN EXISTS (
                   SELECT 1 FROM bookings remaining
                   WHERE remaining.reservation_id = r.id
                     AND remaining.status = 'confirmed'
                 ) THEN 'partially_cancelled'
                 ELSE 'cancelled'
               END,
               cancelled_at = CASE
                 WHEN EXISTS (
                   SELECT 1 FROM bookings remaining
                   WHERE remaining.reservation_id = r.id
                     AND remaining.status = 'confirmed'
                 ) THEN NULL
                 ELSE COALESCE(r.cancelled_at, now())
               END
           WHERE r.id = ANY($1::uuid[])
           RETURNING status`,
          [reservationIds],
        );
        fullyCancelledReservations = reservationUpdates.rows.filter(
          (row) => row.status === 'cancelled',
        ).length;
        partiallyCancelledReservations = reservationUpdates.rows.filter(
          (row) => row.status === 'partially_cancelled',
        ).length;
      }

      await client.query(`UPDATE trips SET status = 'cancelled' WHERE id = $1`, [tripId]);
      await client.query('COMMIT');
      this.outbox.kick();

      return {
        ...this.mapTripRow({ ...trip, status: 'cancelled' }),
        status: 'cancelled',
        cancelledReservations: reservationIds.length,
        fullyCancelledReservations,
        partiallyCancelledReservations,
        cancelledBookings: cancelledBookings.rowCount ?? 0,
        cancellationEmailsQueued: notificationsQueued,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async searchJourneys(input: {
    date: string;
    from: string;
    to: string;
    passengers: number;
    returnDate?: string;
  }): Promise<{ outbound: JourneyOption[]; return: JourneyOption[] | null }> {
    if (input.from.trim().toLowerCase() === input.to.trim().toLowerCase()) {
      throw new BadRequestException('From and To must be different stations');
    }
    if (input.returnDate && input.returnDate < input.date) {
      throw new BadRequestException('Return date cannot be before the outbound date');
    }

    const outbound = await this.searchOneDirection(input.date, input.from, input.to);
    const returnOptions = input.returnDate
      ? await this.searchOneDirection(input.returnDate, input.to, input.from)
      : null;
    return { outbound, return: returnOptions };
  }

  async getAvailability(
    tripId: string,
    originIdx: number,
    destIdx: number,
    travelClass?: TravelClass,
  ): Promise<{ seats: SeatAvailability[]; fare: number }> {
    const trip = await this.getTripOrThrow(tripId);
    if (trip.status !== 'scheduled') {
      throw new BadRequestException(`Trip is ${trip.status}, not open for booking`);
    }
    if (originIdx === destIdx) {
      throw new BadRequestException('Origin and destination must be different stations');
    }

    const stopResult = await this.pool.query<{
      origin_order: number;
      destination_order: number;
      scheduled_departure: Date | string;
    }>(
      `SELECT
         origin_stop.stop_order AS origin_order,
         destination_stop.stop_order AS destination_order,
         origin_stop.scheduled_departure
       FROM stations origin_station
       JOIN stations destination_station
         ON destination_station.route_id = origin_station.route_id
       JOIN trip_stop_times origin_stop
         ON origin_stop.trip_id = $1 AND origin_stop.station_id = origin_station.id
       JOIN trip_stop_times destination_stop
         ON destination_stop.trip_id = $1 AND destination_stop.station_id = destination_station.id
       WHERE origin_station.route_id = $2
         AND origin_station.sequence_index = $3
         AND destination_station.sequence_index = $4`,
      [tripId, trip.routeId, originIdx, destIdx],
    );
    const stops = stopResult.rows[0];
    if (!stops || stops.origin_order >= stops.destination_order) {
      throw new BadRequestException('The selected stations are not in this train’s travel direction');
    }
    if (new Date(stops.scheduled_departure).getTime() <= Date.now()) {
      throw new BadRequestException('This departure is no longer open for booking');
    }

    const lowerIndex = Math.min(originIdx, destIdx);
    const upperIndex = Math.max(originIdx, destIdx);
    const { rows } = await this.pool.query<{
      seat_id: number;
      coach_number: string;
      seat_number: string;
      travel_class: TravelClass;
      available: boolean;
    }>(
      `SELECT
         s.id AS seat_id,
         c.coach_number,
         s.seat_number,
         c.travel_class,
         NOT EXISTS (
           SELECT 1 FROM bookings b
           WHERE b.trip_id = $1
             AND b.seat_id = s.id
             AND b.status = 'confirmed'
             AND b.leg && int4range($2, $3)
         ) AS available
       FROM seats s
       JOIN coaches c ON c.id = s.coach_id
       WHERE c.route_id = $4
         AND c.type = 'reserved'
         AND ($5::text IS NULL OR c.travel_class = $5)
       ORDER BY c.travel_class, c.coach_number, s.id`,
      [tripId, lowerIndex, upperIndex, trip.routeId, travelClass ?? null],
    );

    const selectedClass = travelClass ?? rows[0]?.travel_class ?? 'third';
    const fare = await this.fareService.calculateFare(
      trip.routeId,
      originIdx,
      destIdx,
      this.pool,
      selectedClass,
    );
    return {
      fare,
      seats: rows.map((row) => ({
        seatId: row.seat_id,
        coachNumber: row.coach_number,
        seatNumber: row.seat_number,
        travelClass: row.travel_class,
        available: row.available,
      })),
    };
  }

  private async searchOneDirection(
    date: string,
    from: string,
    to: string,
  ): Promise<JourneyOption[]> {
    const candidates = await this.pool.query<{
      trip_id: string;
      route_id: number;
      route_name: string;
      train_name: string;
      departure_date: string;
      departs: Date | string;
      arrives: Date | string;
      from_name: string;
      to_name: string;
      origin_index: number;
      destination_index: number;
      is_reference_data: boolean;
      service_code: string | null;
      service_from: string;
      service_to: string;
      service_departure_at: Date | string;
      service_arrival_at: Date | string;
    }>(
      `SELECT
         t.id AS trip_id,
         t.route_id,
         r.name AS route_name,
         t.train_name,
         t.service_code,
         t.departure_date,
         origin_stop.scheduled_departure AS departs,
         destination_stop.scheduled_arrival AS arrives,
         origin_station.name AS from_name,
         destination_station.name AS to_name,
         origin_station.sequence_index AS origin_index,
         destination_station.sequence_index AS destination_index,
         r.is_reference_data,
         (
           SELECT service_origin.name
           FROM trip_stop_times service_origin_stop
           JOIN stations service_origin ON service_origin.id = service_origin_stop.station_id
           WHERE service_origin_stop.trip_id = t.id
           ORDER BY service_origin_stop.stop_order
           LIMIT 1
         ) AS service_from,
         (
           SELECT service_destination.name
           FROM trip_stop_times service_destination_stop
           JOIN stations service_destination
             ON service_destination.id = service_destination_stop.station_id
           WHERE service_destination_stop.trip_id = t.id
           ORDER BY service_destination_stop.stop_order DESC
           LIMIT 1
         ) AS service_to,
         (
           SELECT service_origin_stop.scheduled_departure
           FROM trip_stop_times service_origin_stop
           WHERE service_origin_stop.trip_id = t.id
           ORDER BY service_origin_stop.stop_order
           LIMIT 1
         ) AS service_departure_at,
         (
           SELECT service_destination_stop.scheduled_arrival
           FROM trip_stop_times service_destination_stop
           WHERE service_destination_stop.trip_id = t.id
           ORDER BY service_destination_stop.stop_order DESC
           LIMIT 1
         ) AS service_arrival_at
       FROM trips t
       JOIN routes r ON r.id = t.route_id
       JOIN stations origin_station
         ON origin_station.route_id = t.route_id AND lower(origin_station.name) = lower($2)
       JOIN stations destination_station
         ON destination_station.route_id = t.route_id AND lower(destination_station.name) = lower($3)
       JOIN trip_stop_times origin_stop
         ON origin_stop.trip_id = t.id AND origin_stop.station_id = origin_station.id
       JOIN trip_stop_times destination_stop
         ON destination_stop.trip_id = t.id AND destination_stop.station_id = destination_station.id
       WHERE (origin_stop.scheduled_departure AT TIME ZONE 'Asia/Colombo')::date = $1::date
         AND t.status = 'scheduled'
         AND origin_stop.stop_order < destination_stop.stop_order
         AND origin_stop.scheduled_departure > now()
       ORDER BY origin_stop.scheduled_departure, t.train_name`,
      [date, from.trim(), to.trim()],
    );

    const options: JourneyOption[] = [];
    for (const trip of candidates.rows) {
      const lowerIndex = Math.min(trip.origin_index, trip.destination_index);
      const upperIndex = Math.max(trip.origin_index, trip.destination_index);
      const classes = await this.pool.query<{
        travel_class: TravelClass;
        available: string;
      }>(
        `SELECT
           c.travel_class,
           COUNT(s.id) FILTER (
             WHERE NOT EXISTS (
               SELECT 1 FROM bookings b
               WHERE b.trip_id = $1
                 AND b.seat_id = s.id
                 AND b.status = 'confirmed'
                 AND b.leg && int4range($2, $3)
             )
           ) AS available
         FROM coaches c
         JOIN seats s ON s.coach_id = c.id
         WHERE c.route_id = $4 AND c.type = 'reserved'
         GROUP BY c.travel_class
         ORDER BY CASE c.travel_class WHEN 'first' THEN 1 WHEN 'second' THEN 2 ELSE 3 END`,
        [trip.trip_id, lowerIndex, upperIndex, trip.route_id],
      );
      for (const currentClass of classes.rows) {
        const price = await this.fareService.calculateFare(
          trip.route_id,
          trip.origin_index,
          trip.destination_index,
          this.pool,
          currentClass.travel_class,
        );
        options.push({
          tripId: trip.trip_id,
          routeId: trip.route_id,
          routeName: trip.route_name,
          trainName: trip.train_name,
          serviceCode: trip.service_code,
          serviceFrom: trip.service_from,
          serviceTo: trip.service_to,
          serviceDepartureAt: new Date(trip.service_departure_at).toISOString(),
          serviceArrivalAt: new Date(trip.service_arrival_at).toISOString(),
          departureDate: trip.departure_date,
          departs: new Date(trip.departs).toISOString(),
          arrives: new Date(trip.arrives).toISOString(),
          from: trip.from_name,
          to: trip.to_name,
          originIndex: trip.origin_index,
          destinationIndex: trip.destination_index,
          travelClass: currentClass.travel_class,
          available: Number(currentClass.available),
          price,
          isReferenceData: trip.is_reference_data,
        });
      }
    }
    return options;
  }

  private mapTripRow(row: any) {
    return {
      id: row.id,
      routeId: row.route_id,
      departureDate: row.departure_date,
      status: row.status,
      trainName: row.train_name,
      serviceCode: row.service_code,
      serviceFrom: row.service_from,
      serviceTo: row.service_to,
      departureAt: new Date(row.departure_at).toISOString(),
      arrivalAt: new Date(row.arrival_at).toISOString(),
    };
  }
}