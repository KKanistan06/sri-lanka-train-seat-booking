import { Pool } from 'pg';

const EXPECTED_ROUTE_CODES = [
  'MAIN',
  'MATALE',
  'PUTTALAM',
  'NORTHERN',
  'BATTICALOA',
  'TRINCOMALEE',
  'COAST',
  'KV',
  'TALAIMANNAR',
  'MIHINTALE',
];

const ROUTES_WITH_PUBLISHED_SERVICES = [
  'MAIN',
  'PUTTALAM',
  'NORTHERN',
  'BATTICALOA',
  'TRINCOMALEE',
  'COAST',
  'KV',
  'TALAIMANNAR',
];

const DEFAULT_REFERENCE_SERVICE_PAIRS = [
  ['MAIN', '1005'],
  ['NORTHERN', '4077'],
  ['NORTHERN', '4078'],
  ['BATTICALOA', '6011'],
  ['TRINCOMALEE', '7083'],
  ['COAST', '8005'],
  ['KV', '9255'],
  ['TALAIMANNAR', '5003'],
  ['PUTTALAM', '425'],
  ['PUTTALAM', '808'],
] as const;

const PUBLISHED_REFERENCE_SERVICE_PAIRS = [
  ['MAIN', '1005'],
  ['MAIN', '1006'],
  ['NORTHERN', '4077'],
  ['NORTHERN', '4078'],
  ['BATTICALOA', '6011'],
  ['BATTICALOA', '6012'],
  ['TRINCOMALEE', '7083'],
  ['TRINCOMALEE', '7084'],
  ['COAST', '8005'],
  ['COAST', '8057'],
  ['KV', '9255'],
  ['KV', '9655'],
  ['TALAIMANNAR', '5003'],
  ['TALAIMANNAR', '5004'],
  ['PUTTALAM', '425'],
  ['PUTTALAM', '808'],
] as const;


describe('Nationwide reference seed', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    await pool.end();
  });

  it('contains every configured passenger corridor with a usable station order', async () => {
    const { rows } = await pool.query<{
      code: string;
      is_reference_data: boolean;
      station_count: number;
      future_trip_count: number;
    }>(`
      SELECT
        r.code,
        r.is_reference_data,
        COUNT(DISTINCT s.id)::int AS station_count,
        COUNT(DISTINCT t.id) FILTER (
          WHERE t.status = 'scheduled' AND t.departure_date >= CURRENT_DATE
        )::int AS future_trip_count
      FROM routes r
      LEFT JOIN stations s ON s.route_id = r.id
      LEFT JOIN trips t ON t.route_id = r.id
      WHERE r.code = ANY($1::text[])
      GROUP BY r.id, r.code, r.is_reference_data
      ORDER BY r.code
    `, [EXPECTED_ROUTE_CODES]);

    expect(rows.map((row) => row.code).sort()).toEqual([...EXPECTED_ROUTE_CODES].sort());
    for (const row of rows) {
      expect(row.is_reference_data).toBe(true);
      expect(row.station_count).toBeGreaterThanOrEqual(2);
      if (ROUTES_WITH_PUBLISHED_SERVICES.includes(row.code)) {
        expect(row.future_trip_count).toBeGreaterThanOrEqual(1);
      } else {
        expect(row.future_trip_count).toBe(0);
      }
    }
  });

  it('keeps exactly ten default future service entries without deleting protected booked schedules', async () => {
    const expectedValuesSql = DEFAULT_REFERENCE_SERVICE_PAIRS
      .map((_, index) => `($${index * 2 + 1}::text, $${index * 2 + 2}::text)`)
      .join(', ');
    const publishedOffset = DEFAULT_REFERENCE_SERVICE_PAIRS.length * 2;
    const publishedValuesSql = PUBLISHED_REFERENCE_SERVICE_PAIRS
      .map((_, index) =>
        `($${publishedOffset + index * 2 + 1}::text, ` +
        `$${publishedOffset + index * 2 + 2}::text)`,
      )
      .join(', ');
    const values = [
      ...DEFAULT_REFERENCE_SERVICE_PAIRS.flat(),
      ...PUBLISHED_REFERENCE_SERVICE_PAIRS.flat(),
    ];

    const { rows } = await pool.query<{
      default_service_count: number;
      unbooked_future_count: number;
      unbooked_extra_count: number;
    }>(`
      WITH expected(route_code, service_code) AS (
        VALUES ${expectedValuesSql}
      ),
      published(route_code, service_code) AS (
        VALUES ${publishedValuesSql}
      )
      SELECT
        (
          SELECT COUNT(*)::int
          FROM expected e
          WHERE EXISTS (
            SELECT 1
            FROM trips t
            JOIN routes r ON r.id = t.route_id
            WHERE r.code = e.route_code
              AND t.service_code = e.service_code
              AND r.is_reference_data = true
              AND t.status = 'scheduled'
              AND t.departure_date >= CURRENT_DATE
          )
        ) AS default_service_count,
        (
          SELECT COUNT(*)::int
          FROM trips t
          JOIN routes r ON r.id = t.route_id
          JOIN published p
            ON p.route_code = r.code AND p.service_code = t.service_code
          WHERE r.is_reference_data = true
            AND t.status = 'scheduled'
            AND t.departure_date >= CURRENT_DATE
            AND NOT EXISTS (
              SELECT 1 FROM bookings b WHERE b.trip_id = t.id
            )
        ) AS unbooked_future_count,
        (
          SELECT COUNT(*)::int
          FROM trips t
          JOIN routes r ON r.id = t.route_id
          JOIN published p
            ON p.route_code = r.code AND p.service_code = t.service_code
          LEFT JOIN expected e
            ON e.route_code = r.code AND e.service_code = t.service_code
          WHERE r.is_reference_data = true
            AND t.status = 'scheduled'
            AND t.departure_date >= CURRENT_DATE
            AND e.route_code IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM bookings b WHERE b.trip_id = t.id
            )
        ) AS unbooked_extra_count
    `, values);

    expect(rows[0].default_service_count).toBe(10);
    expect(rows[0].unbooked_future_count).toBe(10);
    expect(rows[0].unbooked_extra_count).toBe(0);
  });

  it('stores named directional schedules with the departure from the starting point', async () => {
    const { rows } = await pool.query<{
      code: string;
      train_name: string;
      service_code: string;
      service_from: string;
      service_to: string;
      departure_at: string;
    }>(`
      SELECT
        r.code,
        t.train_name,
        t.service_code,
        origin_station.name AS service_from,
        destination_station.name AS service_to,
        origin_stop.scheduled_departure AS departure_at
      FROM trips t
      JOIN routes r ON r.id = t.route_id
      JOIN trip_stop_times origin_stop
        ON origin_stop.trip_id = t.id AND origin_stop.stop_order = 0
      JOIN stations origin_station ON origin_station.id = origin_stop.station_id
      JOIN LATERAL (
        SELECT station_id
        FROM trip_stop_times
        WHERE trip_id = t.id
        ORDER BY stop_order DESC
        LIMIT 1
      ) destination_stop ON true
      JOIN stations destination_station ON destination_station.id = destination_stop.station_id
      WHERE r.code = ANY($1::text[])
        AND r.is_reference_data = true
        AND t.departure_date >= CURRENT_DATE
      ORDER BY t.departure_date, t.service_code
    `, [ROUTES_WITH_PUBLISHED_SERVICES]);

    expect(new Set(rows.map((row) => row.code))).toEqual(
      new Set(ROUTES_WITH_PUBLISHED_SERVICES),
    );
    for (const row of rows) {
      expect(row.train_name).not.toMatch(/reference/i);
      expect(row.service_code).toBeTruthy();
      expect(row.service_from).not.toBe(row.service_to);
      expect(new Date(row.departure_at).toString()).not.toBe('Invalid Date');
    }
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          train_name: 'Yal Devi',
          service_from: 'Colombo Fort',
          service_to: 'Kankesanthurai',
        }),
        expect.objectContaining({
          train_name: 'Yal Devi',
          service_from: 'Kankesanthurai',
          service_to: 'Colombo Fort',
        }),
        expect.objectContaining({
          service_code: '425',
          service_from: 'Colombo Fort',
          service_to: 'Puttalam',
        }),
        expect.objectContaining({
          service_code: '808',
          service_from: 'Puttalam',
          service_to: 'Colombo Fort',
        }),
      ]),
    );
  });
});