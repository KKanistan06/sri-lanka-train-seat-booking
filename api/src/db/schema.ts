import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  timestamp,
  uuid,
  date,
  unique,
  boolean,
} from 'drizzle-orm/pg-core';

/**
 * Straightforward relational tables are modeled with Drizzle's schema builder
 * for typed queries.
 *
 * `bookings` is deliberately NOT modeled here with full typing for its `leg`
 * column: Postgres range types (`int4range`) and GiST exclusion constraints
 * aren't first-class citizens in Drizzle's schema builder. That table is
 * defined directly in SQL (see db/migrations/0000_init.sql) and queried via
 * raw parameterized `sql` templates in BookingsService — see DESIGN_DOC.md
 * §6 and §15 for the reasoning behind this trade-off.
 */

export const routes = pgTable('routes', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code'),
  dataSource: text('data_source'),
  isReferenceData: boolean('is_reference_data').notNull().default(true),
});

export const stations = pgTable(
  'stations',
  {
    id: serial('id').primaryKey(),
    routeId: integer('route_id')
      .notNull()
      .references(() => routes.id),
    name: text('name').notNull(),
    sequenceIndex: integer('sequence_index').notNull(),
    distanceKm: integer('distance_km'),
  },
  (table) => ({
    routeSeqUnique: unique().on(table.routeId, table.sequenceIndex),
  }),
);

export const coaches = pgTable(
  'coaches',
  {
    id: serial('id').primaryKey(),
    routeId: integer('route_id')
      .notNull()
      .references(() => routes.id),
    coachNumber: text('coach_number').notNull(),
    type: text('type', { enum: ['reserved', 'unreserved'] }).notNull(),
  },
  (table) => ({
    routeCoachUnique: unique().on(table.routeId, table.coachNumber),
  }),
);

export const seats = pgTable(
  'seats',
  {
    id: serial('id').primaryKey(),
    coachId: integer('coach_id')
      .notNull()
      .references(() => coaches.id, { onDelete: 'cascade' }),
    seatNumber: text('seat_number').notNull(),
  },
  (table) => ({
    coachSeatUnique: unique().on(table.coachId, table.seatNumber),
  }),
);

export const trips = pgTable(
  'trips',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    routeId: integer('route_id')
      .notNull()
      .references(() => routes.id),
    departureDate: date('departure_date').notNull(),
    status: text('status', {
      enum: ['scheduled', 'departed', 'cancelled'],
    })
      .notNull()
      .default('scheduled'),
  },
  (table) => ({
    routeDateUnique: unique().on(table.routeId, table.departureDate),
  }),
);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['passenger', 'admin'] })
    .notNull()
    .default('passenger'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
});

export const segmentFares = pgTable(
  'segment_fares',
  {
    id: serial('id').primaryKey(),
    routeId: integer('route_id')
      .notNull()
      .references(() => routes.id),
    fromSequenceIndex: integer('from_sequence_index').notNull(),
    rate: numeric('rate', { precision: 10, scale: 2 }).notNull(),
  },
  (table) => ({
    routeFromUnique: unique().on(table.routeId, table.fromSequenceIndex),
  }),
);

export type Route = typeof routes.$inferSelect;
export type Station = typeof stations.$inferSelect;
export type Coach = typeof coaches.$inferSelect;
export type Seat = typeof seats.$inferSelect;
export type Trip = typeof trips.$inferSelect;
export type User = typeof users.$inferSelect;
export type SegmentFare = typeof segmentFares.$inferSelect;
