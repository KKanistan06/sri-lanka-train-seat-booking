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
  trainName: string;
  serviceCode: string | null;
  serviceFrom: string;
  serviceTo: string;
  departureAt: string;
  arrivalAt: string;
}

export interface CancelTripResult extends Trip {
  status: 'cancelled';
  cancelledReservations: number;
  fullyCancelledReservations: number;
  partiallyCancelledReservations: number;
  cancelledBookings: number;
  cancellationEmailsQueued: number;
}

export interface SeatAvailability {
  seatId: number;
  coachNumber: string;
  seatNumber: string;
  travelClass: 'first' | 'second' | 'third';
  available: boolean;
}

export interface AvailabilityResponse {
  fare: number;
  seats: SeatAvailability[];
}

export interface JourneyOption {
  tripId: string;
  routeId: number;
  routeName: string;
  trainName: string;
  serviceCode: string | null;
  serviceFrom: string;
  serviceTo: string;
  serviceDepartureAt: string;
  serviceArrivalAt: string;
  departureDate: string;
  departs: string;
  arrives: string;
  from: string;
  to: string;
  originIndex: number;
  destinationIndex: number;
  travelClass: 'first' | 'second' | 'third';
  available: number;
  price: number;
  isReferenceData: boolean;
}

export interface JourneySearchResponse {
  outbound: JourneyOption[];
  return: JourneyOption[] | null;
}

export interface Reservation {
  id: string;
  status: 'confirmed' | 'partially_cancelled' | 'cancelled';
  passengerCount: number;
  totalFare: string;
  createdAt: string;
  cancelledAt: string | null;
  emailDelivery: {
    status: 'not_requested' | 'disabled' | 'pending' | 'retrying' | 'accepted' | 'failed';
    mode: 'capture' | 'smtp';
    attempts: number;
    acceptedAt: string | null;
  };
  journeys: Array<{
    tripId: string;
    trainName: string;
    departureDate: string;
    departs: string;
    arrives: string;
    from: string;
    to: string;
    travelClass: 'first' | 'second' | 'third';
    farePerSeat: string;
    status: 'confirmed' | 'cancelled';
    tripStatus: 'scheduled' | 'departed' | 'cancelled';
    cancelledAt: string | null;
    cancellationSource: 'passenger' | 'trip' | null;
    seats: Array<{ bookingId: string; ticketCode: string; coachNumber: string; seatNumber: string }>;
  }>;
}

export interface Profile {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  emailVerified: boolean;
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
  ticketCode: string;
}

export interface OccupancyRow {
  coachNumber: string;
  travelClass: 'first' | 'second' | 'third';
  seatNumber: string;
  bookingId: string | null;
  originIdx: number | null;
  destinationIdx: number | null;
  fare: string | null;
}

export interface RevenueRow {
  tripId: string;
  routeId: number;
  routeName: string;
  trainName: string;
  serviceCode: string | null;
  serviceFrom: string;
  serviceTo: string;
  departureAt: string;
  status: 'scheduled' | 'departed' | 'cancelled';
  revenue: string;
  reservationsCount: number;
  seatsSold: number;
}

export interface RevenuePage {
  items: RevenueRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalRevenue: string;
}

export interface AdminSummary {
  routeCount: number;
  stationCount: number;
  scheduledTripCount: number;
  passengerCount: number;
  confirmedBookingCount: number;
}


export interface TicketVerification {
  valid: true;
  ticketCode: string;
  verificationMethod: 'signed_qr' | 'ticket_code';
  bookingId: string;
  reservationId: string | null;
  passenger: { name: string; email: string };
  seat: { coachNumber: string; seatNumber: string; travelClass: string };
  journey: {
    tripId: string;
    trainName: string;
    serviceCode: string | null;
    from: string;
    to: string;
    departureAt: string;
    bookingStatus: 'confirmed' | 'cancelled';
    tripStatus: 'scheduled' | 'departed' | 'cancelled';
    cancellationSource: 'passenger' | 'trip' | null;
    cancelledAt: string | null;
  };
  refund: {
    policy: 'not_applicable' | 'passenger_cancellation' | 'railway_cancellation';
    percentage: number;
    fare: string;
    eligibleAmount: string;
    automaticRefundProcessed: false;
    note: string;
  };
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

export const listNetworkStations = () =>
  apiRequest<Array<{ name: string }>>('/stations', { auth: false });

export const listStations = (routeId: number) =>
  apiRequest<Station[]>(`/routes/${routeId}/stations`, { auth: false });

export const listTrips = (routeId: number) =>
  apiRequest<Trip[]>(`/trips?routeId=${routeId}`, { auth: false });

export const searchJourneys = (input: {
  date: string;
  from: string;
  to: string;
  passengers: number;
  returnDate?: string;
}) => {
  const query = new URLSearchParams({
    date: input.date,
    from: input.from,
    to: input.to,
    passengers: String(input.passengers),
  });
  if (input.returnDate) query.set('returnDate', input.returnDate);
  return apiRequest<JourneySearchResponse>(`/trips/search?${query}`, { auth: false });
};

export const cancelTrip = (tripId: string) =>
  apiRequest<CancelTripResult>(`/trips/${tripId}/cancel`, { method: 'PATCH' });

export const getAvailability = (
  tripId: string,
  origin: number,
  destination: number,
  travelClass?: 'first' | 'second' | 'third',
) =>
  apiRequest<AvailabilityResponse>(
    `/trips/${tripId}/availability?origin=${origin}&destination=${destination}${travelClass ? `&travelClass=${travelClass}` : ''}`,
    { auth: false },
  );

export const createReservation = (input: {
  passengerCount: number;
  idempotencyKey: string;
  journeys: Array<{
    tripId: string;
    origin: number;
    destination: number;
    travelClass: 'first' | 'second' | 'third';
    seatIds: number[];
  }>;
}) =>
  apiRequest<Reservation>('/reservations', {
    method: 'POST',
    body: input,
  });

export const listReservations = () => apiRequest<Reservation[]>('/reservations/me');

export const cancelReservationJourney = (reservationId: string, tripId: string) =>
  apiRequest<Reservation>(`/reservations/${reservationId}/trips/${tripId}`, { method: 'DELETE' });

export const cancelReservation = (reservationId: string) =>
  apiRequest<Reservation>(`/reservations/${reservationId}`, { method: 'DELETE' });

export const getProfile = () => apiRequest<Profile>('/profile');

export const updateProfile = (input: { firstName: string; lastName: string; phone?: string }) =>
  apiRequest<Profile>('/profile', { method: 'PATCH', body: input });

export const changePassword = (currentPassword: string, newPassword: string) =>
  apiRequest<void>('/profile/password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  });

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

export const getRevenue = (input: {
  routeId?: number;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}) => {
  const query = new URLSearchParams({
    page: String(input.page),
    pageSize: String(input.pageSize),
  });
  if (input.routeId) query.set('routeId', String(input.routeId));
  if (input.from) query.set('from', input.from);
  if (input.to) query.set('to', input.to);
  return apiRequest<RevenuePage>(`/admin/revenue?${query}`);
};

export const getAdminSummary = () => apiRequest<AdminSummary>('/admin/summary');

export const verifyTicket = (scannedValue: string) =>
  apiRequest<TicketVerification>('/admin/tickets/verify', {
    method: 'POST',
    body: { scannedValue },
  });

export const getAuditLogs = (limit = 30) =>
  apiRequest<AuditLog[]>(`/admin/audit-logs?limit=${limit}`);

export const createTrip = (input: {
  routeId: number;
  departureDate: string;
  arrivalDate: string;
  trainName: string;
  departureTime: string;
  arrivalTime: string;
  direction: 'forward' | 'reverse';
}) => apiRequest<Trip>('/trips', { method: 'POST', body: input });