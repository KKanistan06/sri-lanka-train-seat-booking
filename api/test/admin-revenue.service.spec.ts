import { AdminService } from '../src/admin/admin.service';

describe('AdminService occupancy', () => {
  it('returns reserved seats with class and every confirmed segment booking', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ route_id: 4 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            coach_number: 'R1',
            travel_class: 'first',
            seat_number: '1',
            booking_id: '11111111-1111-4111-8111-111111111111',
            origin_idx: 3,
            destination_idx: 0,
            fare: '300.00',
          },
          {
            coach_number: 'R1',
            travel_class: 'first',
            seat_number: '2',
            booking_id: null,
            origin_idx: null,
            destination_idx: null,
            fare: null,
          },
        ],
      });
    const service = new AdminService({ query } as any, {} as any);

    await expect(service.getOccupancy('33333333-3333-4333-8333-333333333333')).resolves.toEqual([
      {
        coachNumber: 'R1',
        travelClass: 'first',
        seatNumber: '1',
        bookingId: '11111111-1111-4111-8111-111111111111',
        originIdx: 3,
        destinationIdx: 0,
        fare: '300.00',
      },
      {
        coachNumber: 'R1',
        travelClass: 'first',
        seatNumber: '2',
        bookingId: null,
        originIdx: null,
        destinationIdx: null,
        fare: null,
      },
    ]);
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('COALESCE(b.origin_sequence_index, lower(b.leg))'),
      ['33333333-3333-4333-8333-333333333333', 4],
    );
  });
});


describe('AdminService train-wise revenue', () => {
  it('returns bounded server-side pagination with train direction and totals', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ total: '12', total_revenue: '4500.00' }] })
      .mockResolvedValueOnce({
        rows: [
          {
            trip_id: '5c4ec18f-cc38-4c56-8544-38d80262a91a',
            route_id: 4,
            route_name: 'Northern Corridor: Colombo Fort - Kankesanthurai',
            train_name: 'Yal Devi',
            service_code: '4077',
            service_from: 'Colombo Fort',
            service_to: 'Kankesanthurai',
            departure_at: '2026-08-10T00:15:00.000Z',
            status: 'scheduled',
            revenue: '1500.00',
            reservations_count: '2',
            seats_sold: '5',
          },
        ],
      });
    const service = new AdminService({ query } as any, {} as any);

    const result = await service.getRevenue({ page: 2, pageSize: 5, routeId: 4 });

    expect(result).toEqual({
      items: [
        expect.objectContaining({
          trainName: 'Yal Devi',
          serviceFrom: 'Colombo Fort',
          serviceTo: 'Kankesanthurai',
          reservationsCount: 2,
          seatsSold: 5,
        }),
      ],
      page: 2,
      pageSize: 5,
      total: 12,
      totalPages: 3,
      totalRevenue: '4500.00',
    });
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('LIMIT $4 OFFSET $5'),
      [4, null, null, 5, 5],
    );
  });
});

describe('AdminService ticket verification', () => {
  it('uses a cancelled reserved-seat ticket as a refund reference without claiming payment was returned', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [{
        booking_id: '11111111-1111-4111-8111-111111111111',
        reservation_id: '22222222-2222-4222-8222-222222222222',
        ticket_code: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        booking_status: 'cancelled',
        fare: '1200.00',
        cancelled_at: '2026-08-01T00:00:00.000Z',
        cancellation_source: 'trip',
        email: 'passenger@example.com',
        first_name: 'Test',
        last_name: 'Passenger',
        coach_number: 'R2',
        travel_class: 'second',
        seat_number: '1',
        trip_id: '33333333-3333-4333-8333-333333333333',
        train_name: 'Udarata Menike',
        service_code: '1005',
        trip_status: 'cancelled',
        from_name: 'Colombo Fort',
        to_name: 'Kandy',
        departure_at: '2026-08-10T02:00:00.000Z',
      }],
    });
    const tickets = {
      resolve: jest.fn().mockReturnValue({
        ticketCode: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        method: 'signed_qr',
      }),
    };
    const service = new AdminService({ query } as any, tickets as any);

    const result = await service.verifyTicket('signed-ticket-value');

    expect(result).toMatchObject({
      valid: true,
      verificationMethod: 'signed_qr',
      journey: { bookingStatus: 'cancelled', cancellationSource: 'trip' },
      refund: {
        policy: 'railway_cancellation',
        percentage: 100,
        eligibleAmount: '1200.00',
        automaticRefundProcessed: false,
      },
    });
  });
});