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
    const service = new TripsService({} as any, { query } as any, {} as any, {} as any);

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

  it('stores an overnight schedule with an explicit next-day arrival date', async () => {
    const tripId = 'a6676f70-69d0-4c8b-a7f9-a0dd208198eb';
    const where = jest.fn().mockResolvedValue([{ id: 4 }]);
    const from = jest.fn().mockReturnValue({ where });
    const db = { select: jest.fn().mockReturnValue({ from }) };
    const query = jest.fn().mockResolvedValue({
      rows: [
        { id: 10, name: 'Colombo Fort' },
        { id: 11, name: 'Badulla' },
      ],
    });
    const clientQuery = jest
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: tripId,
          route_id: 4,
          departure_date: '2099-08-04',
          status: 'scheduled',
          train_name: 'Night Mail',
          service_code: 'ADMIN-NIGHT',
        }],
      })
      .mockResolvedValue({ rows: [] });
    const release = jest.fn();
    const pool = {
      query,
      connect: jest.fn().mockResolvedValue({ query: clientQuery, release }),
    };
    const service = new TripsService(db as any, pool as any, {} as any, {} as any);

    const result = await service.createTrip({
      routeId: 4,
      departureDate: '2099-08-04',
      arrivalDate: '2099-08-05',
      trainName: 'Night Mail',
      serviceCode: 'ADMIN-NIGHT',
      departureTime: '20:00',
      arrivalTime: '05:00',
      direction: 'forward',
    });

    expect(result.departureAt).toBe('2099-08-04T14:30:00.000Z');
    expect(result.arrivalAt).toBe('2099-08-04T23:30:00.000Z');
    const stopInserts = clientQuery.mock.calls.filter(([sql]) =>
      String(sql).includes('INSERT INTO trip_stop_times'),
    );
    expect(stopInserts).toHaveLength(2);
    expect((stopInserts[0][1][3] as Date).toISOString()).toBe('2099-08-04T14:30:00.000Z');
    expect((stopInserts[1][1][3] as Date).toISOString()).toBe('2099-08-04T23:30:00.000Z');
    expect(release).toHaveBeenCalled();
  });

  it('rejects an arrival date and time that is not after departure', async () => {
    const service = new TripsService({} as any, {} as any, {} as any, {} as any);

    await expect(service.createTrip({
      routeId: 4,
      departureDate: '2099-08-04',
      arrivalDate: '2099-08-04',
      trainName: 'Invalid Night Mail',
      departureTime: '20:00',
      arrivalTime: '05:00',
      direction: 'forward',
    })).rejects.toThrow('Arrival must be after departure');
  });

  it('searches overnight journeys by the passenger segment departure date', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [] });
    const service = new TripsService({} as any, { query } as any, {} as any, {} as any);

    await service.searchJourneys({
      date: '2099-08-05',
      from: 'Kandy',
      to: 'Badulla',
      passengers: 1,
    });

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("(origin_stop.scheduled_departure AT TIME ZONE 'Asia/Colombo')::date = $1::date"),
      ['2099-08-05', 'Kandy', 'Badulla'],
    );
  });

  it('cancels only the selected schedule and queues reserved-passenger notifications', async () => {
    const tripId = 'a6676f70-69d0-4c8b-a7f9-a0dd208198eb';
    const reservationId = '2e006796-0417-4afd-844c-17f141089b90';
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{
          id: tripId, route_id: 4, departure_date: '2099-08-10', status: 'scheduled',
          train_name: 'Yal Devi', service_code: '4077', service_from: 'Colombo Fort',
          service_to: 'Kankesanthurai', departure_at: '2099-08-10T00:15:00.000Z',
          arrival_at: '2099-08-10T08:42:00.000Z',
        }],
      })
      .mockResolvedValueOnce({
        rows: [{
          booking_id: '11111111-1111-4111-8111-111111111111',
          reservation_id: reservationId, recipient_email: 'passenger@example.com',
          ticket_code: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', coach_number: 'R2',
          seat_number: '1', from_name: 'Colombo Fort', to_name: 'Kandy',
          passenger_departure_at: '2099-08-10T00:15:00.000Z',
        }],
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // booking update
      .mockResolvedValueOnce({ rows: [{ status: 'partially_cancelled' }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // trip update
      .mockResolvedValueOnce({ rows: [] }); // COMMIT
    const release = jest.fn();
    const pool = { connect: jest.fn().mockResolvedValue({ query, release }) };
    const outbox = { queueTripCancellation: jest.fn(), kick: jest.fn() };
    const service = new TripsService({} as any, pool as any, {} as any, outbox as any);

    const result = await service.cancelTrip(tripId);

    expect(result).toMatchObject({
      id: tripId, status: 'cancelled', cancelledReservations: 1,
      fullyCancelledReservations: 0, partiallyCancelledReservations: 1,
      cancelledBookings: 1, cancellationEmailsQueued: 1,
    });
    expect(outbox.queueTripCancellation).toHaveBeenCalledWith(
      expect.anything(),
      'passenger@example.com',
      reservationId,
      expect.objectContaining({ tripId, reservationId, seats: [expect.objectContaining({ seatNumber: '1' })] }),
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("c.type = 'reserved'"),
      [tripId],
    );
    const bookingUpdate = query.mock.calls.find(([sql]) => String(sql).includes('UPDATE bookings'));
    expect(bookingUpdate?.[0]).toContain('WHERE trip_id = $1');
    expect(bookingUpdate?.[0]).not.toContain('reservation_id = ANY');
    expect(bookingUpdate?.[1]).toEqual([tripId]);
    expect(outbox.kick).toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
  });
});