import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DB, Database } from '../db/db.module';
import { routes, stations, coaches, seats } from '../db/schema';

@Injectable()
export class RoutesService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listRoutes() {
    return this.db.select().from(routes).orderBy(asc(routes.name));
  }

  async listNetworkStations() {
    return this.db
      .selectDistinct({ name: stations.name })
      .from(stations)
      .orderBy(asc(stations.name));
  }

  async createRoute(input: {
    name: string;
    code: string;
    dataSource?: string;
    isReferenceData?: boolean;
  }) {
    const [route] = await this.db
      .insert(routes)
      .values({
        name: input.name,
        code: input.code,
        dataSource: input.dataSource,
        isReferenceData: input.isReferenceData ?? true,
      })
      .returning();
    return route;
  }

  async getRouteOrThrow(routeId: number) {
    const [route] = await this.db.select().from(routes).where(eq(routes.id, routeId));
    if (!route) {
      throw new NotFoundException(`Route ${routeId} not found`);
    }
    return route;
  }

  /** Ordered list of stations for a route -- the backbone of segment indexing. */
  async listStations(routeId: number) {
    await this.getRouteOrThrow(routeId);
    return this.db
      .select()
      .from(stations)
      .where(eq(stations.routeId, routeId))
      .orderBy(asc(stations.sequenceIndex));
  }

  async addStation(
    routeId: number,
    input: { name: string; sequenceIndex: number; distanceKm?: number | null },
  ) {
    await this.getRouteOrThrow(routeId);
    const [station] = await this.db
      .insert(stations)
      .values({ routeId, ...input })
      .returning();
    return station;
  }

  async listCoaches(routeId: number) {
    await this.getRouteOrThrow(routeId);
    return this.db.select().from(coaches).where(eq(coaches.routeId, routeId));
  }

  async addCoach(
    routeId: number,
    input: {
      coachNumber: string;
      type: 'reserved' | 'unreserved';
      travelClass?: 'first' | 'second' | 'third';
    },
  ) {
    await this.getRouteOrThrow(routeId);
    const [coach] = await this.db
      .insert(coaches)
      .values({ routeId, ...input })
      .returning();
    return coach;
  }

  async listSeats(coachId: number) {
    return this.db.select().from(seats).where(eq(seats.coachId, coachId));
  }

  async addSeat(coachId: number, seatNumber: string) {
    const [coach] = await this.db.select().from(coaches).where(eq(coaches.id, coachId));
    if (!coach) {
      throw new NotFoundException(`Coach ${coachId} not found`);
    }
    const [seat] = await this.db.insert(seats).values({ coachId, seatNumber }).returning();
    return seat;
  }
}
