import { apiRequest } from './client';

export interface Route {
  id: number;
  name: string;
  code: string | null;
  dataSource: string | null;
  isReferenceData: boolean;
}

export interface Station {
  id: number;
  routeId: number;
  name: string;
  sequenceIndex: number;
  distanceKm: number | null;
}

export interface Trip {
  id: string;
  routeId: number;
  departureDate: string;
  status: 'scheduled' | 'departed' | 'cancelled';
}

export interface SeatAvailability {
  seatId: number;
  coachNumber: string;
  seatNumber: string;
  available: boolean;
}

export interface AvailabilityResponse {
  fare: number;
  seats: SeatAvailability[];
}

export interface Booking {
  id: string;
  fare: string;
  status: 'confirmed' | 'cancelled';
  createdAt: string;
  cancelledAt: string | null;
  departureDate: string;
  seatNumber: string;
  coachNumber: string;
  originName: string;
  destinationName: string;
  originIdx: number;
  destinationIdx: number;
}

export interface OccupancyRow {
  coachNumber: string;
  seatNumber: string;
  bookingId: string | null;
  originIdx: number | null;
  destinationIdx: number | null;
  fare: string | null;
}

export interface RevenueRow {
  routeId: number;
  routeName: string;
  departureDate: string;
  revenue: string;
  bookingsCount: number;
}

export interface AdminSummary {
  routeCount: number;
  stationCount: number;
  scheduledTripCount: number;
  passengerCount: number;
  confirmedBookingCount: number;
  routes: Array<{
    routeId: number;
    code: string | null;
    routeName: string;
    stationCount: number;
    scheduledTripCount: number;
    isReferenceData: boolean;
  }>;
}

export interface AuditLog {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export const listRoutes = () => apiRequest<Route[]>('/routes', { auth: false });

export const listStations = (routeId: number) =>
  apiRequest<Station[]>(`/routes/${routeId}/stations`, { auth: false });

export const listTrips = (routeId: number) =>
  apiRequest<Trip[]>(`/trips?routeId=${routeId}`, { auth: false });

export const getAvailability = (tripId: string, origin: number, destination: number) =>
  apiRequest<AvailabilityResponse>(
    `/trips/${tripId}/availability?origin=${origin}&destination=${destination}`,
    { auth: false },
  );

export const bookSeat = (
  tripId: string,
  input: { seatId: number; origin: number; destination: number },
) =>
  apiRequest<Booking>(`/trips/${tripId}/bookings`, {
    method: 'POST',
    body: { ...input, idempotencyKey: crypto.randomUUID() },
  });

export const listMyBookings = () => apiRequest<Booking[]>('/bookings/me');

export const cancelBooking = (bookingId: string) =>
  apiRequest<Booking>(`/bookings/${bookingId}`, { method: 'DELETE' });

export const getOccupancy = (tripId: string) =>
  apiRequest<OccupancyRow[]>(`/admin/trips/${tripId}/occupancy`);

export const getRevenue = (routeId?: number) =>
  apiRequest<RevenueRow[]>(`/admin/revenue${routeId ? `?routeId=${routeId}` : ''}`);

export const getAdminSummary = () => apiRequest<AdminSummary>('/admin/summary');

export const getAuditLogs = (limit = 30) =>
  apiRequest<AuditLog[]>(`/admin/audit-logs?limit=${limit}`);

export const createTrip = (routeId: number, departureDate: string) =>
  apiRequest<Trip>('/trips', { method: 'POST', body: { routeId, departureDate } });
