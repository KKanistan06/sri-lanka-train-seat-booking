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

describe('Nationwide reference seed', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    await pool.end();
  });

  it('contains every configured passenger corridor with stations and future trips', async () => {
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
      expect(row.future_trip_count).toBeGreaterThanOrEqual(2);
    }
  });
});
