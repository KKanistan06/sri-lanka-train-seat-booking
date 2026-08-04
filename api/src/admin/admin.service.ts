import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../db/db.module';
import { TicketService } from '../tickets/ticket.service';

export interface OccupancyRow {
  coachNumber: string;
  travelClass: 'first' | 'second' | 'third';
  seatNumber: string;
  bookingId: string | null;
  originIdx: number | null;
  destinationIdx: number | null;
  fare: string | null;
}

export interface TrainRevenueRow {
  tripId: string;
  routeId: number;
  routeName: string;
  trainName: string;
  serviceCode: string | null;
  serviceFrom: string;
  serviceTo: string;
  departureAt: string;
  status: 'scheduled' | 'departed' | 'cancelled';
  revenue: string;
  reservationsCount: number;
  seatsSold: number;
}

export interface TrainRevenuePage {
  items: TrainRevenueRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalRevenue: string;
}


export interface TicketVerification {
  valid: true;
  ticketCode: string;
  verificationMethod: 'signed_qr' | 'ticket_code';
  bookingId: string;
  reservationId: string | null;
  passenger: { name: string; email: string };
  seat: { coachNumber: string; seatNumber: string; travelClass: string };
  journey: {
    tripId: string;
    trainName: string;
    serviceCode: string | null;
    from: string;
    to: string;
    departureAt: string;
    bookingStatus: 'confirmed' | 'cancelled';
    tripStatus: 'scheduled' | 'departed' | 'cancelled';
    cancellationSource: 'passenger' | 'trip' | null;
    cancelledAt: string | null;
  };
  refund: {
    policy: 'not_applicable' | 'passenger_cancellation' | 'railway_cancellation';
    percentage: number;
    fare: string;
    eligibleAmount: string;
    automaticRefundProcessed: false;
    note: string;
  };
}

export interface SystemSummary {
  routeCount: number;
  stationCount: number;
  scheduledTripCount: number;
  passengerCount: number;
  confirmedBookingCount: number;
}

@Injectable()
export class AdminService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly tickets: TicketService,
  ) {}

  /**
   * Per-seat occupancy for a trip: every reserved seat, with each of its
   * confirmed segment bookings (a single seat may legitimately have several
   * rows here -- one per non-overlapping leg sold on it). Feeds the
   * seat-map / occupancy-heatmap admin view.
   */
  async getOccupancy(tripId: string): Promise<OccupancyRow[]> {
    const tripResult = await this.pool.query<{ route_id: number }>(
      `SELECT route_id FROM trips WHERE id = $1`,
      [tripId],
    );
    if (!tripResult.rows[0]) {
      throw new NotFoundException(`Trip ${tripId} not found`);
    }
    const routeId = tripResult.rows[0].route_id;

    const { rows } = await this.pool.query(
      `
      SELECT
        c.coach_number,
        c.travel_class,
        s.seat_number,
        b.id AS booking_id,
        COALESCE(b.origin_sequence_index, lower(b.leg)) AS origin_idx,
        COALESCE(b.destination_sequence_index, upper(b.leg)) AS destination_idx,
        b.fare
      FROM seats s
      JOIN coaches c ON c.id = s.coach_id
      LEFT JOIN bookings b
        ON b.seat_id = s.id AND b.trip_id = $1 AND b.status = 'confirmed'
      WHERE c.route_id = $2 AND c.type = 'reserved'
      ORDER BY c.coach_number ASC, s.id ASC, lower(b.leg) ASC NULLS LAST
      `,
      [tripId, routeId],
    );

    return rows.map((r: any) => ({
      coachNumber: r.coach_number,
      travelClass: r.travel_class,
      seatNumber: r.seat_number,
      bookingId: r.booking_id,
      originIdx: r.origin_idx,
      destinationIdx: r.destination_idx,
      fare: r.fare,
    }));
  }

  /** Paginated revenue per physical train service, confirmed seat bookings only. */
  async getRevenue(filters: {
    routeId?: number;
    from?: string;
    to?: string;
    page: number;
    pageSize: number;
  }): Promise<TrainRevenuePage> {
    const values = [filters.routeId ?? null, filters.from ?? null, filters.to ?? null];
    const trainRevenueCte = `WITH train_revenue AS (
      SELECT
        t.id AS trip_id,
        t.route_id,
        r.name AS route_name,
        t.train_name,
        t.service_code,
        t.status,
        origin_station.name AS service_from,
        destination_station.name AS service_to,
        origin_stop.scheduled_departure AS departure_at,
        COALESCE(SUM(b.fare), 0) AS revenue,
        COUNT(DISTINCT COALESCE(b.reservation_id::text, b.id::text)) AS reservations_count,
        COUNT(b.id) AS seats_sold
      FROM trips t
      JOIN routes r ON r.id = t.route_id
      JOIN trip_stop_times origin_stop
        ON origin_stop.trip_id = t.id AND origin_stop.stop_order = 0
      JOIN stations origin_station ON origin_station.id = origin_stop.station_id
      JOIN LATERAL (
        SELECT stop.station_id
        FROM trip_stop_times stop
        WHERE stop.trip_id = t.id
        ORDER BY stop.stop_order DESC
        LIMIT 1
      ) destination_stop ON true
      JOIN stations destination_station ON destination_station.id = destination_stop.station_id
      LEFT JOIN bookings b ON b.trip_id = t.id AND b.status = 'confirmed'
      WHERE ($1::int IS NULL OR t.route_id = $1)
        AND ($2::date IS NULL OR t.departure_date >= $2)
        AND ($3::date IS NULL OR t.departure_date <= $3)
      GROUP BY
        t.id, t.route_id, r.name, t.train_name, t.service_code, t.status,
        origin_station.name, destination_station.name, origin_stop.scheduled_departure
    )`;
    const offset = (filters.page - 1) * filters.pageSize;
    const [summary, result] = await Promise.all([
      this.pool.query<{ total: string; total_revenue: string }>(
        `${trainRevenueCte}
         SELECT COUNT(*) AS total, COALESCE(SUM(revenue), 0) AS total_revenue
         FROM train_revenue`,
        values,
      ),
      this.pool.query(
        `${trainRevenueCte}
         SELECT * FROM train_revenue
         ORDER BY departure_at DESC, train_name, trip_id
         LIMIT $4 OFFSET $5`,
        [...values, filters.pageSize, offset],
      ),
    ]);
    const total = Number(summary.rows[0]?.total ?? 0);
    return {
      items: result.rows.map((row: any) => ({
        tripId: row.trip_id,
        routeId: row.route_id,
        routeName: row.route_name,
        trainName: row.train_name,
        serviceCode: row.service_code,
        serviceFrom: row.service_from,
        serviceTo: row.service_to,
        departureAt: new Date(row.departure_at).toISOString(),
        status: row.status,
        revenue: row.revenue,
        reservationsCount: Number(row.reservations_count),
        seatsSold: Number(row.seats_sold),
      })),
      page: filters.page,
      pageSize: filters.pageSize,
      total,
      totalPages: Math.ceil(total / filters.pageSize),
      totalRevenue: summary.rows[0]?.total_revenue ?? '0',
    };
  }

  async getSummary(): Promise<SystemSummary> {
    const totals = await this.pool.query<{
      route_count: string;
      station_count: string;
      scheduled_trip_count: string;
      passenger_count: string;
      confirmed_booking_count: string;
    }>(`
        SELECT
          (SELECT COUNT(*) FROM routes) AS route_count,
          (SELECT COUNT(*) FROM stations) AS station_count,
          (SELECT COUNT(*) FROM trips WHERE status = 'scheduled' AND departure_date >= CURRENT_DATE)
            AS scheduled_trip_count,
          (SELECT COUNT(*) FROM users WHERE role = 'passenger' AND disabled_at IS NULL)
            AS passenger_count,
          (SELECT COUNT(*) FROM bookings WHERE status = 'confirmed') AS confirmed_booking_count
      `);
    const row = totals.rows[0];
    return {
      routeCount: Number(row.route_count),
      stationCount: Number(row.station_count),
      scheduledTripCount: Number(row.scheduled_trip_count),
      passengerCount: Number(row.passenger_count),
      confirmedBookingCount: Number(row.confirmed_booking_count),
    };
  }


  async verifyTicket(scannedValue: string): Promise<TicketVerification> {
    const resolvedTicket = this.tickets.resolve(scannedValue);
    const ticketCode = resolvedTicket.ticketCode;
    const result = await this.pool.query<any>(
      `SELECT
         b.id AS booking_id, b.reservation_id, b.ticket_code, b.status AS booking_status,
         b.fare, b.cancelled_at, b.cancellation_source,
         u.email, u.first_name, u.last_name,
         c.coach_number, c.travel_class, s.seat_number,
         t.id AS trip_id, t.train_name, t.service_code, t.status AS trip_status,
         origin_station.name AS from_name, destination_station.name AS to_name,
         origin_stop.scheduled_departure AS departure_at
       FROM bookings b
       JOIN users u ON u.id = b.passenger_id
       JOIN seats s ON s.id = b.seat_id
       JOIN coaches c ON c.id = s.coach_id
       JOIN trips t ON t.id = b.trip_id
       JOIN stations origin_station
         ON origin_station.route_id = t.route_id
        AND origin_station.sequence_index = b.origin_sequence_index
       JOIN stations destination_station
         ON destination_station.route_id = t.route_id
        AND destination_station.sequence_index = b.destination_sequence_index
       JOIN trip_stop_times origin_stop
         ON origin_stop.trip_id = t.id AND origin_stop.station_id = origin_station.id
       WHERE b.ticket_code = $1`,
      [ticketCode],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException('Ticket was not found');

    const fare = Number(row.fare);
    let percentage = 0;
    let policy: TicketVerification['refund']['policy'] = 'not_applicable';
    let note = 'The ticket is active; no refund calculation applies.';
    if (row.booking_status === 'cancelled' && row.cancellation_source === 'trip') {
      policy = 'railway_cancellation';
      percentage = 100;
      note = 'The railway cancelled this scheduled service. The affected seat fare is fully refund-eligible; payment processing remains manual in this build.';
    } else if (row.booking_status === 'cancelled' && row.cancellation_source === 'passenger') {
      policy = 'passenger_cancellation';
      const cancellationTime = new Date(row.cancelled_at).getTime();
      const departureTime = new Date(row.departure_at).getTime();
      const hoursBeforeDeparture = (departureTime - cancellationTime) / 3_600_000;
      percentage = hoursBeforeDeparture > 168 ? 75 : hoursBeforeDeparture >= 48 ? 50 : 0;
      note = percentage > 0
        ? `Passenger cancellation is eligible for ${percentage}% of this seat fare; service/convenience fees are excluded and payment processing remains manual in this build.`
        : 'Passenger cancellation occurred less than 48 hours before departure, so this seat fare is not refund-eligible under the configured policy.';
    }

    return {
      valid: true,
      ticketCode: row.ticket_code,
      verificationMethod: resolvedTicket.method,
      bookingId: row.booking_id,
      reservationId: row.reservation_id,
      passenger: {
        name: [row.first_name, row.last_name].filter(Boolean).join(' ') || 'Passenger',
        email: row.email,
      },
      seat: {
        coachNumber: row.coach_number,
        seatNumber: row.seat_number,
        travelClass: row.travel_class,
      },
      journey: {
        tripId: row.trip_id,
        trainName: row.train_name,
        serviceCode: row.service_code,
        from: row.from_name,
        to: row.to_name,
        departureAt: new Date(row.departure_at).toISOString(),
        bookingStatus: row.booking_status,
        tripStatus: row.trip_status,
        cancellationSource: row.cancellation_source,
        cancelledAt: row.cancelled_at ? new Date(row.cancelled_at).toISOString() : null,
      },
      refund: {
        policy,
        percentage,
        fare: Number.isFinite(fare) ? fare.toFixed(2) : String(row.fare),
        eligibleAmount: Number.isFinite(fare) ? (fare * percentage / 100).toFixed(2) : '0.00',
        automaticRefundProcessed: false,
        note,
      },
    };
  }

  async getAuditLogs(limit: number) {
    const { rows } = await this.pool.query(
      `SELECT id, actor_id, action, entity_type, entity_id, metadata, created_at
       FROM audit_logs
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit],
    );
    return rows.map((row: any) => ({
      id: String(row.id),
      actorId: row.actor_id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      metadata: row.metadata,
      createdAt: row.created_at,
    }));
  }
}