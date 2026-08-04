import { TripsService } from '../src/trips/trips.service';

describe('TripsService schedule management', () => {
  it('returns the full directional service and starting-point departure time', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [
        {
          id: 'a6676f70-69d0-4c8b-a7f9-a0dd208198eb',
          route_id: 4,
          departure_date: '2026-08-10',
          status: 'scheduled',
          train_name: 'Yal Devi',
          service_code: '4077',
          service_from: 'Colombo Fort',
          service_to: 'Kankesanthurai',
          departure_at: '2026-08-10T00:15:00.000Z',
          arrival_at: '2026-08-10T08:42:00.000Z',
        },
      ],
    });
    const service = new TripsService({} as any, { query } as any, {} as any);

    const result = await service.listTrips(4);

    expect(result).toEqual([
      {
        id: 'a6676f70-69d0-4c8b-a7f9-a0dd208198eb',
        routeId: 4,
        departureDate: '2026-08-10',
        status: 'scheduled',
        trainName: 'Yal Devi',
        serviceCode: '4077',
        serviceFrom: 'Colombo Fort',
        serviceTo: 'Kankesanthurai',
        departureAt: '2026-08-10T00:15:00.000Z',
        arrivalAt: '2026-08-10T08:42:00.000Z',
      },
    ]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('origin_stop.stop_order = 0'), [4]);
  });

  it('cancels a future schedule and every reservation affected by that trip', async () => {
    const tripId = 'a6676f70-69d0-4c8b-a7f9-a0dd208198eb';
    const reservationId = '2e006796-0417-4afd-844c-17f141089b90';
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: tripId,
            route_id: 4,
            departure_date: '2099-08-10',
            status: 'scheduled',
            train_name: 'Yal Devi',
            service_code: '4077',
            service_from: 'Colombo Fort',
            service_to: 'Kankesanthurai',
            departure_at: '2099-08-10T00:15:00.000Z',
            arrival_at: '2099-08-10T08:42:00.000Z',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ reservation_id: reservationId }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 3 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });
    const release = jest.fn();
    const pool = { connect: jest.fn().mockResolvedValue({ query, release }) };
    const service = new TripsService({} as any, pool as any, {} as any);

    const result = await service.cancelTrip(tripId);

    expect(result).toMatchObject({
      id: tripId,
      status: 'cancelled',
      cancelledReservations: 1,
      cancelledBookings: 3,
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE OF t'), [tripId]);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('(trip_id = $1 OR reservation_id = ANY($2::uuid[]))'),
      [tripId, [reservationId]],
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE trips SET status = 'cancelled'"),
      [tripId],
    );
    expect(release).toHaveBeenCalled();
  });
});