import { AdminService } from '../src/admin/admin.service';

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
    const service = new AdminService({ query } as any);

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
