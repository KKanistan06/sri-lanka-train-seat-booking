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
const DEFAULT_REFERENCE_TRIP_COUNT = 10;

const NETWORK_REPORT_SOURCE =
  'https://www.railway.gov.lk/web/images/pdf/admin%20report_2023.pdf';
const STATION_DIRECTORY_SOURCE =
  'https://www.railway.gov.lk/web/index.php?Itemid=191&id=165&lang=en&option=com_content&view=article';
const RESERVATION_TIMETABLE_SOURCE =
  'https://www.railway.gov.lk/web/images/pdf/seat_reservation_info.pdf';
const TRAIN_CONSIST_TIMETABLE_SOURCE =
  'https://www.railway.gov.lk/web/images/pdf/srsf_8171/bidding%20document%20_%20slr%20website.pdf';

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

interface ServiceSeed {
  serviceCode: string;
  trainName: string;
  direction: 'forward' | 'reverse';
  departureTime: string;
  arrivalTime: string;
  arrivalDayOffset?: number;
  operatingDays?: number[];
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
    name: 'Kelani Valley Line: Colombo Fort - Avissawella',
    stations: [
      station('Colombo Fort', 0),
      station('Maradana', 2),
      station('Baseline Road', 6),
      station('Cotta Road', 7),
      station('Narahenpita', 10),
      station('Kirulapone', 11),
      station('Nugegoda', 13),
      station('Maharagama', 18),
      station('Kottawa', 23),
      station('Homagama', 29),
      station('Godagama', 32),
      station('Meegoda', 34),
      station('Padukka', 39),
      station('Waga', 48),
      station('Kosgama', 53),
      station('Puwakpitiya', 59),
      station('Avissawella', 63),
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

/**
 * Named services and endpoint times transcribed from Sri Lanka Railways'
 * published reservation and train-consist timetables. Only services whose complete route
 * endpoints match a configured corridor are seeded. Intermediate times are
 * reference estimates between the official endpoint times; a live deployment
 * must replace them with the approved operational schedule feed.
 */
const SERVICES_BY_ROUTE: Record<string, ServiceSeed[]> = {
  MAIN: [
    {
      serviceCode: '1005',
      trainName: 'Podi Menike',
      direction: 'forward',
      departureTime: '05:55',
      arrivalTime: '16:06',
    },
    {
      serviceCode: '1006',
      trainName: 'Podi Menike',
      direction: 'reverse',
      departureTime: '08:30',
      arrivalTime: '18:57',
    },
  ],
  NORTHERN: [
    {
      serviceCode: '4077',
      trainName: 'Yal Devi',
      direction: 'forward',
      departureTime: '05:45',
      arrivalTime: '11:52',
    },
    {
      serviceCode: '4078',
      trainName: 'Yal Devi',
      direction: 'reverse',
      departureTime: '12:35',
      arrivalTime: '18:39',
    },
  ],
  BATTICALOA: [
    {
      serviceCode: '6011',
      trainName: 'Udaya Devi',
      direction: 'forward',
      departureTime: '06:30',
      arrivalTime: '14:45',
    },
    {
      serviceCode: '6012',
      trainName: 'Udaya Devi',
      direction: 'reverse',
      departureTime: '06:10',
      arrivalTime: '15:15',
    },
  ],
  TRINCOMALEE: [
    {
      serviceCode: '7083',
      trainName: 'Night Mail',
      direction: 'forward',
      departureTime: '19:00',
      arrivalTime: '05:30',
      arrivalDayOffset: 1,
    },
    {
      serviceCode: '7084',
      trainName: 'Night Mail',
      direction: 'reverse',
      departureTime: '19:00',
      arrivalTime: '03:15',
      arrivalDayOffset: 1,
    },
  ],
  COAST: [
    {
      serviceCode: '8005',
      trainName: 'Beliatta Service',
      direction: 'forward',
      departureTime: '14:15',
      arrivalTime: '18:46',
    },
    {
      serviceCode: '8057',
      trainName: 'Galu Kumari',
      direction: 'reverse',
      departureTime: '05:20',
      arrivalTime: '09:38',
    },
  ],
  KV: [
    {
      serviceCode: '9255',
      trainName: 'Sithawaka Odyssey',
      direction: 'forward',
      departureTime: '07:15',
      arrivalTime: '09:23',
      operatingDays: [0],
    },
    {
      serviceCode: '9655',
      trainName: 'Sithawaka Odyssey',
      direction: 'reverse',
      departureTime: '17:25',
      arrivalTime: '19:40',
      operatingDays: [0],
    },
  ],
  TALAIMANNAR: [
    {
      serviceCode: '5003',
      trainName: 'Talaimannar Intercity',
      direction: 'forward',
      departureTime: '15:45',
      arrivalTime: '22:21',
    },
    {
      serviceCode: '5004',
      trainName: 'Talaimannar Intercity',
      direction: 'reverse',
      departureTime: '04:10',
      arrivalTime: '10:21',
    },
  ],
  PUTTALAM: [
    {
      serviceCode: '425',
      trainName: 'Puttalam Service',
      direction: 'forward',
      departureTime: '17:25',
      arrivalTime: '21:21',
    },
    {
      serviceCode: '808',
      trainName: 'Puttalam Service',
      direction: 'reverse',
      departureTime: '05:50',
      arrivalTime: '08:10',
    },
  ],
};


interface PlannedTrip {
  routeCode: string;
  departureDate: string;
  service: ServiceSeed;
}

/**
 * Keep the default database small and useful for assessment/demo flows.
 * Ten future trip instances cover every corridor that has a published
 * service, while retaining both directions for the Northern and Puttalam
 * examples used by the acceptance tests.
 */
const DEFAULT_SERVICE_PLAN: Array<{ routeCode: string; serviceCode: string }> = [
  { routeCode: 'MAIN', serviceCode: '1005' },
  { routeCode: 'NORTHERN', serviceCode: '4077' },
  { routeCode: 'NORTHERN', serviceCode: '4078' },
  { routeCode: 'BATTICALOA', serviceCode: '6011' },
  { routeCode: 'TRINCOMALEE', serviceCode: '7083' },
  { routeCode: 'COAST', serviceCode: '8005' },
  { routeCode: 'KV', serviceCode: '9255' },
  { routeCode: 'TALAIMANNAR', serviceCode: '5003' },
  { routeCode: 'PUTTALAM', serviceCode: '425' },
  { routeCode: 'PUTTALAM', serviceCode: '808' },
];

function dateFromNow(days: number): string {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function nextOperatingDate(service: ServiceSeed): string {
  for (let daysAhead = 1; daysAhead <= 14; daysAhead++) {
    const candidate = dateFromNow(daysAhead);
    if (operatesOn(service, candidate)) return candidate;
  }
  throw new Error(`No operating date found for service ${service.serviceCode}`);
}

function buildDefaultTripPlan(): PlannedTrip[] {
  const planned = DEFAULT_SERVICE_PLAN.map(({ routeCode, serviceCode }) => {
    const service = (SERVICES_BY_ROUTE[routeCode] ?? []).find(
      (candidate) => candidate.serviceCode === serviceCode,
    );
    if (!service) {
      throw new Error(`Default service ${routeCode}/${serviceCode} is not configured`);
    }
    return {
      routeCode,
      departureDate: nextOperatingDate(service),
      service,
    };
  });

  if (planned.length !== DEFAULT_REFERENCE_TRIP_COUNT) {
    throw new Error(
      `Expected ${DEFAULT_REFERENCE_TRIP_COUNT} default trips, received ${planned.length}`,
    );
  }
  return planned;
}

function configuredReferenceServicePairs(): Array<{ routeCode: string; serviceCode: string }> {
  return Object.entries(SERVICES_BY_ROUTE).flatMap(([routeCode, services]) =>
    services.map((service) => ({ routeCode, serviceCode: service.serviceCode })),
  );
}

async function pruneUnbookedUpcomingReferenceTrips(client: PoolClient) {
  const publishedServices = configuredReferenceServicePairs();
  const valuesSql = publishedServices
    .map((_, index) => `($${index * 2 + 1}::text, $${index * 2 + 2}::text)`)
    .join(', ');
  const values = publishedServices.flatMap((service) => [
    service.routeCode,
    service.serviceCode,
  ]);

  const result = await client.query(
    `WITH published(route_code, service_code) AS (
       VALUES ${valuesSql}
     )
     DELETE FROM trips t
     USING routes r
     WHERE t.route_id = r.id
       AND r.is_reference_data = true
       AND t.status = 'scheduled'
       AND t.departure_date >= CURRENT_DATE
       AND EXISTS (
         SELECT 1
         FROM published p
         WHERE p.route_code = r.code
           AND p.service_code = t.service_code
       )
       AND NOT EXISTS (
         SELECT 1 FROM bookings b WHERE b.trip_id = t.id
       )`,
    values,
  );
  if ((result.rowCount ?? 0) > 0) {
    console.log(`[seed] removed ${result.rowCount} unbooked future reference schedules`);
  }
}

async function pruneUnexpectedUnbookedUpcomingReferenceTrips(
  client: PoolClient,
  plannedTrips: PlannedTrip[],
) {
  const publishedServices = configuredReferenceServicePairs();
  const expectedValuesSql = plannedTrips
    .map((_, index) =>
      `($${index * 3 + 1}::text, $${index * 3 + 2}::text, $${index * 3 + 3}::date)`,
    )
    .join(', ');
  const publishedParameterOffset = plannedTrips.length * 3;
  const publishedValuesSql = publishedServices
    .map((_, index) =>
      `($${publishedParameterOffset + index * 2 + 1}::text, ` +
      `$${publishedParameterOffset + index * 2 + 2}::text)`,
    )
    .join(', ');
  const expectedValues = plannedTrips.flatMap((trip) => [
    trip.routeCode,
    trip.service.serviceCode,
    trip.departureDate,
  ]);
  const publishedValues = publishedServices.flatMap((service) => [
    service.routeCode,
    service.serviceCode,
  ]);

  const result = await client.query(
    `WITH expected(route_code, service_code, departure_date) AS (
       VALUES ${expectedValuesSql}
     ),
     published(route_code, service_code) AS (
       VALUES ${publishedValuesSql}
     )
     DELETE FROM trips t
     USING routes r
     WHERE t.route_id = r.id
       AND r.is_reference_data = true
       AND t.status = 'scheduled'
       AND t.departure_date >= CURRENT_DATE
       AND EXISTS (
         SELECT 1
         FROM published p
         WHERE p.route_code = r.code
           AND p.service_code = t.service_code
       )
       AND NOT EXISTS (
         SELECT 1 FROM bookings b WHERE b.trip_id = t.id
       )
       AND NOT EXISTS (
         SELECT 1
         FROM expected e
         WHERE e.route_code = r.code
           AND e.service_code = t.service_code
           AND e.departure_date = t.departure_date
       )`,
    [...expectedValues, ...publishedValues],
  );

  if ((result.rowCount ?? 0) > 0) {
    console.log(
      `[seed] removed ${result.rowCount} unexpected unbooked future reference schedules`,
    );
  }
}

async function upsertRoute(client: PoolClient, routeSeed: RouteSeed): Promise<number> {
  const dataSource = [
    NETWORK_REPORT_SOURCE,
    STATION_DIRECTORY_SOURCE,
    ...(SERVICES_BY_ROUTE[routeSeed.code]?.length
      ? [RESERVATION_TIMETABLE_SOURCE, TRAIN_CONSIST_TIMETABLE_SOURCE]
      : []),
  ].join(' | ');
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
        [routeSeed.name, routeSeed.code, dataSource],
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
        dataSource,
      ],
    );
  }

  return route.id;
}

function serviceDateTime(date: string, time: string, dayOffset = 0): Date {
  const value = new Date(`${date}T${time}:00+05:30`);
  value.setUTCDate(value.getUTCDate() + dayOffset);
  return value;
}

function operatesOn(service: ServiceSeed, date: string): boolean {
  if (!service.operatingDays) return true;
  return service.operatingDays.includes(serviceDateTime(date, '12:00').getUTCDay());
}

async function seedScheduledTrip(
  client: PoolClient,
  routeId: number,
  departureDate: string,
  service: ServiceSeed,
) {
  const tripResult = await client.query<{ id: string }>(
    `INSERT INTO trips (route_id, departure_date, status, train_name, service_code)
     VALUES ($1, $2, 'scheduled', $3, $4)
     ON CONFLICT (route_id, departure_date, service_code)
       WHERE service_code IS NOT NULL
     DO UPDATE SET train_name = EXCLUDED.train_name, status = 'scheduled'
     RETURNING id`,
    [routeId, departureDate, service.trainName, service.serviceCode],
  );
  const tripId = tripResult.rows[0].id;

  const stationRows = await client.query<{ id: number; sequence_index: number }>(
    `SELECT id, sequence_index FROM stations WHERE route_id = $1 ORDER BY sequence_index`,
    [routeId],
  );
  const orderedStations =
    service.direction === 'forward' ? stationRows.rows : [...stationRows.rows].reverse();
  const serviceDeparture = serviceDateTime(departureDate, service.departureTime);
  const serviceArrival = serviceDateTime(
    departureDate,
    service.arrivalTime,
    service.arrivalDayOffset ?? 0,
  );
  if (serviceArrival.getTime() <= serviceDeparture.getTime()) {
    throw new Error(`Service ${service.serviceCode} must arrive after it departs`);
  }
  const durationMs = serviceArrival.getTime() - serviceDeparture.getTime();

  for (let stopOrder = 0; stopOrder < orderedStations.length; stopOrder++) {
    const current = orderedStations[stopOrder];
    const progress = stopOrder / Math.max(1, orderedStations.length - 1);
    const arrival = new Date(serviceDeparture.getTime() + Math.round(durationMs * progress));
    const isFirst = stopOrder === 0;
    const isLast = stopOrder === orderedStations.length - 1;
    const departure = isFirst || isLast ? arrival : new Date(arrival.getTime() + 2 * 60_000);
    await client.query(
      `INSERT INTO trip_stop_times (
         trip_id, station_id, stop_order, scheduled_arrival, scheduled_departure
       ) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (trip_id, station_id) DO UPDATE SET
         stop_order = EXCLUDED.stop_order,
         scheduled_arrival = EXCLUDED.scheduled_arrival,
         scheduled_departure = EXCLUDED.scheduled_departure`,
      [tripId, current.id, stopOrder, arrival.toISOString(), departure.toISOString()],
    );
  }
}

async function seedRoute(client: PoolClient, routeSeed: RouteSeed, plannedTrips: PlannedTrip[]) {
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
    const travelClass = number === 1 ? 'first' : number === 2 ? 'second' : 'third';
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
    await client.query('UPDATE coaches SET travel_class = $2 WHERE id = $1', [
      coach.id,
      travelClass,
    ]);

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
      `INSERT INTO coaches (route_id, coach_number, type, travel_class)
       VALUES ($1, $2, 'unreserved', 'third')
       ON CONFLICT (route_id, coach_number) DO UPDATE SET travel_class = 'third'`,
      [routeId, `U${number}`],
    );
  }

  const routeTrips = plannedTrips.filter((trip) => trip.routeCode === routeSeed.code);
  for (const trip of routeTrips) {
    await seedScheduledTrip(client, routeId, trip.departureDate, trip.service);
  }
  const scheduledTripCount = routeTrips.length;

  console.log(
    `[seed] ${routeSeed.code}: ${routeSeed.stations.length} stations, ${scheduledTripCount} scheduled trips`,
  );
}

async function seedAdminAccount(client: PoolClient) {
  if (process.env.SEED_ADMIN_ACCOUNT !== 'true') {
    console.log('[seed] local administrator provisioning disabled');
    return;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed a local administrator in production');
  }

  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password || password.length < 12) {
    throw new Error('A local administrator email and password of at least 12 characters are required');
  }
  const hash = await bcrypt.hash(password, 12);
  await client.query(
    `INSERT INTO users (
       email, password_hash, role, first_name, last_name, email_verified_at
     ) VALUES ($1, $2, 'admin', 'System', 'Administrator', now())
     ON CONFLICT ((lower(email))) DO UPDATE SET
       password_hash = EXCLUDED.password_hash,
       role = 'admin',
       first_name = EXCLUDED.first_name,
       last_name = EXCLUDED.last_name,
       disabled_at = NULL,
       email_verified_at = now(),
       auth_version = users.auth_version + 1`,
    [email, hash],
  );
  console.log(`[seed] ensured local administrator account ${email}`);
}

export const REFERENCE_RESET_STATEMENTS = [
  'DELETE FROM notification_outbox',
  'DELETE FROM bookings',
  'DELETE FROM reservations',
  'DELETE FROM refresh_sessions',
  'DELETE FROM email_verification_challenges',
  'DELETE FROM audit_logs',
  "DELETE FROM users WHERE role = 'passenger'",
  'DELETE FROM trip_stop_times',
  'DELETE FROM trips',
  'DELETE FROM seats',
  'DELETE FROM coaches',
  'DELETE FROM segment_fares',
  'DELETE FROM stations',
  'DELETE FROM routes',
] as const;

async function resetReferenceData(client: PoolClient) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Reference-data reset is disabled in production');
  }
  if (process.env.CONFIRM_REFERENCE_RESET !== 'RESET_REFERENCE_DATA') {
    throw new Error(
      'Set CONFIRM_REFERENCE_RESET=RESET_REFERENCE_DATA to confirm the local data reset',
    );
  }

  // Order follows foreign-key dependencies. Administrator users are retained;
  // all passenger, reservation, notification, audit and timetable state is removed.
  for (const statement of REFERENCE_RESET_STATEMENTS) {
    await client.query(statement);
  }
  console.log('[seed] removed previous passenger and reference timetable data');
}

export async function seedDatabase(options: { reset?: boolean } = {}) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  const plannedTrips = buildDefaultTripPlan();

  try {
    await client.query('BEGIN');
    if (options.reset) await resetReferenceData(client);
    await pruneUnbookedUpcomingReferenceTrips(client);
    for (const routeSeed of ROUTES) await seedRoute(client, routeSeed, plannedTrips);
    // Run a second, plan-aware cleanup after every configured route has been
    // marked as reference data. This removes schedules left by older seed
    // versions while preserving any trip that already has passenger bookings.
    await pruneUnexpectedUnbookedUpcomingReferenceTrips(client, plannedTrips);
    await seedAdminAccount(client);
    await client.query('COMMIT');
    console.log(
      `[seed] complete: ${ROUTES.length} nationwide corridors, ${Object.values(SERVICES_BY_ROUTE).flat().length} published service definitions, and ${plannedTrips.length} default scheduled trips. Intermediate stop times and fares remain reference data.`,
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  seedDatabase().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}