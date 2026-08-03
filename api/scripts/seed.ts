/**
 * Idempotent local/reference seed.
 *
 * The line catalogue and station order are based on Sri Lanka Railways'
 * published network report and station directory. The generated trips,
 * consists, seats, and per-segment fares are deliberately labelled reference
 * data: they are useful for development and acceptance testing but must be
 * replaced by approved operational feeds before selling real tickets.
 */
import { Pool, PoolClient } from 'pg';
import * as bcrypt from 'bcrypt';

const RESERVED_COACHES = 3;
const UNRESERVED_COACHES = 5;
const SEATS_PER_RESERVED_COACH = 48;
const REFERENCE_FARE_PER_SEGMENT_LKR = '100.00';

const NETWORK_REPORT_SOURCE =
  'https://www.railway.gov.lk/web/images/pdf/admin%20report_2023.pdf';
const STATION_DIRECTORY_SOURCE =
  'https://www.railway.gov.lk/web/index.php?Itemid=191&id=165&lang=en&option=com_content&view=article';

interface StationSeed {
  name: string;
  /** Published/derived route-relative integer km, or null when unpublished. */
  distanceKm: number | null;
}

interface RouteSeed {
  code: string;
  name: string;
  legacyName?: string;
  stations: StationSeed[];
}

const station = (name: string, distanceKm: number | null = null): StationSeed => ({
  name,
  distanceKm,
});

/** Ten passenger-line corridors listed by Sri Lanka Railways (industrial spurs excluded). */
const ROUTES: RouteSeed[] = [
  {
    code: 'MAIN',
    name: 'Main Line: Colombo Fort - Badulla',
    legacyName: 'Colombo Fort - Badulla',
    stations: [
      station('Colombo Fort', 0),
      station('Maradana', 2),
      station('Gampaha', 28),
      station('Veyangoda', 37),
      station('Polgahawela', 74),
      station('Rambukkana', 84),
      station('Kadugannawa', 106),
      station('Peradeniya Junction', 115),
      station('Gampola', 127),
      station('Nawalapitiya', 142),
      station('Hatton', 175),
      station('Talawakele', 188),
      station('Nanu Oya', 207),
      station('Ambewela', 221),
      station('Pattipola', 225),
      station('Ohiya', 232),
      station('Haputale', 248),
      station('Diyatalawa', 253),
      station('Bandarawela', 259),
      station('Ella', 272),
      station('Demodara', 278),
      station('Badulla', 292),
    ],
  },
  {
    code: 'MATALE',
    name: 'Matale Line: Peradeniya Junction - Matale',
    stations: [
      station('Peradeniya Junction', 0),
      station('Sarasavi Uyana', 1),
      station('Kandy', 6),
      station('Mahaiyawa', 8),
      station('Katugastota', 11),
      station('Udatalawinna', 14),
      station('Wattegama', 18),
      station('Pathanpaha', 23),
      station('Udaththawala', 27),
      station('Ukuwela', 28),
      station('Matale', 34),
    ],
  },
  {
    code: 'PUTTALAM',
    name: 'Puttalam Line: Colombo Fort - Puttalam',
    stations: [
      station('Colombo Fort', 0),
      station('Ragama', 16),
      station('Peralanda', 17),
      station('Kandana', 19),
      station('Ja-Ela', 22),
      station('Seeduwa', 28),
      station('Katunayake', 32),
      station('Negombo', 39),
      station('Kochchikade', 45),
      station('Lunuwila', 54),
      station('Nattandiya', 62),
      station('Madampe', 72),
      station('Chilaw', 82),
      station('Bangadeniya', 92),
      station('Mundal', 110),
      station('Palavi', 130),
      station('Puttalam', 135),
    ],
  },
  {
    code: 'NORTHERN',
    name: 'Northern Corridor: Colombo Fort - Kankesanthurai',
    stations: [
      station('Colombo Fort', 0),
      station('Ragama', 16),
      station('Gampaha', 28),
      station('Veyangoda', 37),
      station('Polgahawela', 74),
      station('Potuhera', 86),
      station('Kurunegala', 95),
      station('Ganewatta', 117),
      station('Maho Junction', 139),
      station('Galgamuwa', 160),
      station('Anuradhapura', 205),
      station('Medawachchiya', 231),
      station('Vavuniya', 254),
      station('Omanthai'),
      station('Mankulam'),
      station('Kilinochchi'),
      station('Elephant Pass'),
      station('Pallai'),
      station('Chavakachcheri'),
      station('Jaffna'),
      station('Kondavil'),
      station('Chunnakam'),
      station('Kankesanthurai'),
    ],
  },
  {
    code: 'BATTICALOA',
    name: 'Batticaloa Corridor: Colombo Fort - Batticaloa',
    stations: [
      station('Colombo Fort', 0),
      station('Polgahawela', 74),
      station('Kurunegala', 95),
      station('Maho Junction', 139),
      station('Konwewa'),
      station('Moragollagama'),
      station('Kekirawa'),
      station('Kalawewa'),
      station('Palugaswewa'),
      station('Gal Oya Junction'),
      station('Hingurakgoda'),
      station('Polonnaruwa'),
      station('Manampitiya'),
      station('Welikanda'),
      station('Punani'),
      station('Valachchenai'),
      station('Eravur'),
      station('Batticaloa'),
    ],
  },
  {
    code: 'TRINCOMALEE',
    name: 'Trincomalee Corridor: Colombo Fort - Trincomalee',
    stations: [
      station('Colombo Fort', 0),
      station('Polgahawela', 74),
      station('Kurunegala', 95),
      station('Maho Junction', 139),
      station('Gal Oya Junction'),
      station('Kantale'),
      station('Tambalagamuwa'),
      station('China Bay'),
      station('Trincomalee'),
    ],
  },
  {
    code: 'COAST',
    name: 'Coast Line: Colombo Fort - Beliatta',
    stations: [
      station('Colombo Fort', 0),
      station('Dehiwala', 10),
      station('Mount Lavinia', 12),
      station('Moratuwa', 19),
      station('Panadura', 26),
      station('Kalutara South', 42),
      station('Beruwala', 54),
      station('Aluthgama', 60),
      station('Ambalangoda', 83),
      station('Hikkaduwa', 95),
      station('Galle', 114),
      station('Unawatuna', 120),
      station('Weligama', 143),
      station('Mirissa', 148),
      station('Matara', 157),
      station('Wewurukannala'),
      station('Beliatta', 183),
    ],
  },
  {
    code: 'KV',
    name: 'Kelani Valley Line: Maradana - Avissawella',
    stations: [
      station('Maradana', 0),
      station('Baseline Road', 4),
      station('Cotta Road', 5),
      station('Narahenpita', 8),
      station('Kirulapone', 9),
      station('Nugegoda', 11),
      station('Maharagama', 16),
      station('Kottawa', 21),
      station('Homagama', 27),
      station('Godagama', 30),
      station('Meegoda', 32),
      station('Padukka', 37),
      station('Waga', 46),
      station('Kosgama', 51),
      station('Puwakpitiya', 57),
      station('Avissawella', 61),
    ],
  },
  {
    code: 'TALAIMANNAR',
    name: 'Talaimannar Corridor: Colombo Fort - Talaimannar Pier',
    stations: [
      station('Colombo Fort', 0),
      station('Polgahawela', 74),
      station('Maho Junction', 139),
      station('Anuradhapura', 205),
      station('Medawachchiya', 231),
      station('Cheddikulam'),
      station('Madhu Road'),
      station('Murunkan'),
      station('Mannar'),
      station('Pesalai'),
      station('Talaimannar'),
      station('Talaimannar Pier'),
    ],
  },
  {
    code: 'MIHINTALE',
    name: 'Mihintale Line: Anuradhapura - Mihintale',
    stations: [station('Anuradhapura', 0), station('Mihintale', 15)],
  },
];

async function upsertRoute(client: PoolClient, routeSeed: RouteSeed): Promise<number> {
  let route = (
    await client.query<{ id: number }>('SELECT id FROM routes WHERE code = $1', [routeSeed.code])
  ).rows[0];

  if (!route && routeSeed.legacyName) {
    route = (
      await client.query<{ id: number }>('SELECT id FROM routes WHERE name = $1 AND code IS NULL', [
        routeSeed.legacyName,
      ])
    ).rows[0];
  }

  if (!route) {
    route = (
      await client.query<{ id: number }>(
        `INSERT INTO routes (name, code, data_source, is_reference_data)
         VALUES ($1, $2, $3, true)
         RETURNING id`,
        [routeSeed.name, routeSeed.code, `${NETWORK_REPORT_SOURCE} | ${STATION_DIRECTORY_SOURCE}`],
      )
    ).rows[0];
  } else {
    await client.query(
      `UPDATE routes
       SET name = $2, code = $3, data_source = $4, is_reference_data = true
       WHERE id = $1`,
      [
        route.id,
        routeSeed.name,
        routeSeed.code,
        `${NETWORK_REPORT_SOURCE} | ${STATION_DIRECTORY_SOURCE}`,
      ],
    );
  }

  return route.id;
}

async function seedRoute(client: PoolClient, routeSeed: RouteSeed, tripDates: string[]) {
  const routeId = await upsertRoute(client, routeSeed);

  for (let index = 0; index < routeSeed.stations.length; index++) {
    const current = routeSeed.stations[index];
    await client.query(
      `INSERT INTO stations (route_id, name, sequence_index, distance_km)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (route_id, sequence_index) DO UPDATE
         SET name = EXCLUDED.name, distance_km = EXCLUDED.distance_km`,
      [routeId, current.name, index, current.distanceKm],
    );
  }

  for (let index = 0; index < routeSeed.stations.length - 1; index++) {
    await client.query(
      `INSERT INTO segment_fares (route_id, from_sequence_index, rate)
       VALUES ($1, $2, $3)
       ON CONFLICT (route_id, from_sequence_index) DO UPDATE SET rate = EXCLUDED.rate`,
      [routeId, index, REFERENCE_FARE_PER_SEGMENT_LKR],
    );
  }

  for (let number = 1; number <= RESERVED_COACHES; number++) {
    const coachNumber = `R${number}`;
    let coach = (
      await client.query<{ id: number }>(
        'SELECT id FROM coaches WHERE route_id = $1 AND coach_number = $2',
        [routeId, coachNumber],
      )
    ).rows[0];
    if (!coach) {
      coach = (
        await client.query<{ id: number }>(
          `INSERT INTO coaches (route_id, coach_number, type)
           VALUES ($1, $2, 'reserved') RETURNING id`,
          [routeId, coachNumber],
        )
      ).rows[0];
    }

    for (let seatNumber = 1; seatNumber <= SEATS_PER_RESERVED_COACH; seatNumber++) {
      await client.query(
        `INSERT INTO seats (coach_id, seat_number)
         VALUES ($1, $2)
         ON CONFLICT (coach_id, seat_number) DO NOTHING`,
        [coach.id, String(seatNumber)],
      );
    }
  }

  for (let number = 1; number <= UNRESERVED_COACHES; number++) {
    await client.query(
      `INSERT INTO coaches (route_id, coach_number, type)
       VALUES ($1, $2, 'unreserved')
       ON CONFLICT (route_id, coach_number) DO NOTHING`,
      [routeId, `U${number}`],
    );
  }

  for (const departureDate of tripDates) {
    await client.query(
      `INSERT INTO trips (route_id, departure_date, status)
       VALUES ($1, $2, 'scheduled')
       ON CONFLICT (route_id, departure_date) DO NOTHING`,
      [routeId, departureDate],
    );
  }

  console.log(
    `[seed] ${routeSeed.code}: ${routeSeed.stations.length} stations, ${tripDates.length} reference trips`,
  );
}

async function seedLocalUsers(client: PoolClient) {
  if (process.env.SEED_DEMO_USERS !== 'true') {
    console.log('[seed] demo users disabled');
    return;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed demo users in production');
  }

  const users: Array<{ email?: string; password?: string; role: 'admin' | 'passenger' }> = [
    {
      email: process.env.SEED_ADMIN_EMAIL,
      password: process.env.SEED_ADMIN_PASSWORD,
      role: 'admin',
    },
    {
      email: process.env.SEED_PASSENGER_EMAIL,
      password: process.env.SEED_PASSENGER_PASSWORD,
      role: 'passenger',
    },
  ];

  for (const user of users) {
    if (!user.email || !user.password || user.password.length < 12) {
      throw new Error(`A local ${user.role} seed email and password of at least 12 characters are required`);
    }
    const email = user.email.trim().toLowerCase();
    const hash = await bcrypt.hash(user.password, 12);
    await client.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [email, hash, user.role],
    );
    console.log(`[seed] ensured local ${user.role} account ${email}`);
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  const dateFromNow = (days: number) => {
    const value = new Date();
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  };
  const tripDates = [dateFromNow(14), dateFromNow(21)];

  try {
    await client.query('BEGIN');
    for (const routeSeed of ROUTES) await seedRoute(client, routeSeed, tripDates);
    await seedLocalUsers(client);
    await client.query('COMMIT');
    console.log(
      `[seed] complete: ${ROUTES.length} nationwide reference corridors. No live schedule or fare claims are made.`,
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
