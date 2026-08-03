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

export interface RevenueRow {
  routeId: number;
  routeName: string;
  departureDate: string;
  revenue: string;
  bookingsCount: number;
}

export interface NetworkSummary {
  routeCount: number;
  stationCount: number;
  scheduledTripCount: number;
  passengerCount: number;
  confirmedBookingCount: number;
  routes: Array<{
    routeId: number;
    code: string | null;
    routeName: string;
    stationCount: number;
    scheduledTripCount: number;
    isReferenceData: boolean;
  }>;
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

  /** Revenue aggregated per trip (route + departure date), confirmed bookings only. */
  async getRevenue(filters: { routeId?: number; from?: string; to?: string }): Promise<RevenueRow[]> {
    const { rows } = await this.pool.query(
      `
      SELECT
        t.route_id,
        r.name AS route_name,
        t.departure_date,
        COALESCE(SUM(b.fare), 0) AS revenue,
        COUNT(b.id) AS bookings_count
      FROM trips t
      JOIN routes r ON r.id = t.route_id
      LEFT JOIN bookings b ON b.trip_id = t.id AND b.status = 'confirmed'
      WHERE ($1::int IS NULL OR t.route_id = $1)
        AND ($2::date IS NULL OR t.departure_date >= $2)
        AND ($3::date IS NULL OR t.departure_date <= $3)
      GROUP BY t.route_id, r.name, t.departure_date
      ORDER BY t.departure_date DESC
      `,
      [filters.routeId ?? null, filters.from ?? null, filters.to ?? null],
    );

    return rows.map((r: any) => ({
      routeId: r.route_id,
      routeName: r.route_name,
      departureDate: r.departure_date,
      revenue: r.revenue,
      bookingsCount: Number(r.bookings_count),
    }));
  }

  async getSummary(): Promise<NetworkSummary> {
    const [totals, routeRows] = await Promise.all([
      this.pool.query<{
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
      `),
      this.pool.query<{
        route_id: number;
        code: string | null;
        route_name: string;
        station_count: string;
        scheduled_trip_count: string;
        is_reference_data: boolean;
      }>(`
        SELECT
          r.id AS route_id,
          r.code,
          r.name AS route_name,
          COUNT(DISTINCT s.id) AS station_count,
          COUNT(DISTINCT t.id) FILTER (
            WHERE t.status = 'scheduled' AND t.departure_date >= CURRENT_DATE
          ) AS scheduled_trip_count,
          r.is_reference_data
        FROM routes r
        LEFT JOIN stations s ON s.route_id = r.id
        LEFT JOIN trips t ON t.route_id = r.id
        GROUP BY r.id, r.code, r.name, r.is_reference_data
        ORDER BY r.name
      `),
    ]);
    const row = totals.rows[0];
    return {
      routeCount: Number(row.route_count),
      stationCount: Number(row.station_count),
      scheduledTripCount: Number(row.scheduled_trip_count),
      passengerCount: Number(row.passenger_count),
      confirmedBookingCount: Number(row.confirmed_booking_count),
      routes: routeRows.rows.map((route) => ({
        routeId: route.route_id,
        code: route.code,
        routeName: route.route_name,
        stationCount: Number(route.station_count),
        scheduledTripCount: Number(route.scheduled_trip_count),
        isReferenceData: route.is_reference_data,
      })),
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
