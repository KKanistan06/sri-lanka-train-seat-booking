import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../db/db.module';

export interface OccupancyRow {
  coachNumber: string;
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

export interface SystemSummary {
  routeCount: number;
  stationCount: number;
  scheduledTripCount: number;
  passengerCount: number;
  confirmedBookingCount: number;
}

@Injectable()
export class AdminService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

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
        s.seat_number,
        b.id AS booking_id,
        lower(b.leg) AS origin_idx,
        upper(b.leg) AS destination_idx,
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
