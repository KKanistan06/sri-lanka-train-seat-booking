import { TripsService } from '../src/trips/trips.service';

describe('TripsService schedule projection', () => {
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
});
