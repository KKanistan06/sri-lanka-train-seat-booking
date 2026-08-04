import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '../api/booking';
import { ApiError } from '../api/client';
import { ConfirmationDialog, Notice, NoticeTone } from '../components/Feedback';

const fieldClass =
  'block w-full min-w-0 border border-slate-300 rounded-md px-3 py-2 text-sm bg-white disabled:bg-slate-100';

type FeedbackState = { tone: NoticeTone; title: string; message?: string };

function localDateToday() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function formatScheduleDateTime(value: string) {
  return new Intl.DateTimeFormat('en-LK', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Colombo',
  }).format(new Date(value));
}

export function AdminDashboardPage() {
  const queryClient = useQueryClient();
  const [routeId, setRouteId] = useState<number | ''>('');
  const [tripId, setTripId] = useState('');
  const [selectedSegmentKey, setSelectedSegmentKey] = useState('');
  const [departureDate, setDepartureDate] = useState('');
  const [arrivalDate, setArrivalDate] = useState('');
  const [trainName, setTrainName] = useState('');
  const [departureTime, setDepartureTime] = useState('08:00');
  const [arrivalTime, setArrivalTime] = useState('12:00');
  const [direction, setDirection] = useState<'forward' | 'reverse'>('forward');
  const [scheduleFeedback, setScheduleFeedback] = useState<FeedbackState | null>(null);
  const [tripPendingCancellation, setTripPendingCancellation] = useState<api.Trip | null>(null);
  const [revenuePage, setRevenuePage] = useState(1);
  const [revenuePageSize, setRevenuePageSize] = useState(10);
  const [ticketValue, setTicketValue] = useState('');
  const [ticketFeedback, setTicketFeedback] = useState<FeedbackState | null>(null);

  const routesQuery = useQuery({ queryKey: ['routes'], queryFn: api.listRoutes });
  const summaryQuery = useQuery({ queryKey: ['admin-summary'], queryFn: api.getAdminSummary });
  const auditQuery = useQuery({ queryKey: ['admin-audit'], queryFn: () => api.getAuditLogs(30) });
  const tripsQuery = useQuery({
    queryKey: ['trips', routeId],
    queryFn: () => api.listTrips(routeId as number),
    enabled: routeId !== '',
  });
  const stationsQuery = useQuery({
    queryKey: ['route-stations', routeId],
    queryFn: () => api.listStations(routeId as number),
    enabled: routeId !== '',
  });
  const revenueQuery = useQuery({
    queryKey: ['revenue', routeId, revenuePage, revenuePageSize],
    queryFn: () =>
      api.getRevenue({
        routeId: routeId === '' ? undefined : routeId,
        page: revenuePage,
        pageSize: revenuePageSize,
      }),
    placeholderData: (previous) => previous,
  });
  const occupancyQuery = useQuery({
    queryKey: ['occupancy', tripId],
    queryFn: () => api.getOccupancy(tripId),
    enabled: tripId !== '',
  });

  const createTripMutation = useMutation({
    mutationFn: () =>
      api.createTrip({
        routeId: routeId as number,
        departureDate,
        arrivalDate,
        trainName,
        departureTime,
        arrivalTime,
        direction,
      }),
    onSuccess: async (trip) => {
      setScheduleFeedback({
        tone: 'success',
        title: 'Train scheduled successfully',
        message: `${trip.trainName} will depart ${formatScheduleDateTime(trip.departureAt)} and arrive ${formatScheduleDateTime(trip.arrivalAt)}.`,
      });
      setDepartureDate('');
      setArrivalDate('');
      setTrainName('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['trips', routeId] }),
        queryClient.invalidateQueries({ queryKey: ['admin-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['revenue'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-audit'] }),
      ]);
    },
    onError: (error) => {
      setScheduleFeedback({
        tone: 'error',
        title: 'Unable to schedule train',
        message: error instanceof ApiError ? error.message : 'The train schedule could not be created.',
      });
    },
  });

  const cancelTripMutation = useMutation({
    mutationFn: (selectedTripId: string) => api.cancelTrip(selectedTripId),
    onSuccess: async (result) => {
      setTripPendingCancellation(null);
      setScheduleFeedback({
        tone: 'success',
        title: 'Scheduled train cancelled',
        message: `${result.cancelledBookings} reserved-seat ticket(s) were cancelled. Notification emails are being sent to ${result.cancellationEmailsQueued} affected passenger(s). Separate return schedules remain active.`,
      });
      if (tripId === result.id) setTripId('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['trips', routeId] }),
        queryClient.invalidateQueries({ queryKey: ['admin-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['revenue'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-audit'] }),
        queryClient.invalidateQueries({ queryKey: ['occupancy', result.id] }),
        queryClient.invalidateQueries({ queryKey: ['journey-search'] }),
      ]);
    },
    onError: (error) => {
      setTripPendingCancellation(null);
      setScheduleFeedback({
        tone: 'error',
        title: 'Unable to cancel scheduled train',
        message: error instanceof ApiError ? error.message : 'The scheduled train could not be cancelled.',
      });
    },
  });

  const ticketVerificationMutation = useMutation({
    mutationFn: () => api.verifyTicket(ticketValue),
    onSuccess: () => setTicketFeedback(null),
    onError: (error) =>
      setTicketFeedback({
        tone: 'error',
        title: 'Ticket verification failed',
        message: error instanceof ApiError ? error.message : 'The ticket could not be verified.',
      }),
  });

  const selectedTrip = useMemo(
    () => tripsQuery.data?.find((trip) => trip.id === tripId) ?? null,
    [tripId, tripsQuery.data],
  );

  const occupancyVisual = useMemo(() => {
    const rows = occupancyQuery.data ?? [];
    const routeStations = stationsQuery.data ?? [];
    if (!selectedTrip || rows.length === 0 || routeStations.length < 2) return null;

    const stationsInServiceOrder =
      routeStations[0]?.name === selectedTrip.serviceFrom
        ? routeStations
        : routeStations[routeStations.length - 1]?.name === selectedTrip.serviceFrom
          ? [...routeStations].reverse()
          : routeStations;
    const stationBySequence = new Map(
      routeStations.map((station) => [station.sequenceIndex, station]),
    );
    const serviceOrder = new Map(
      stationsInServiceOrder.map((station, index) => [station.sequenceIndex, index]),
    );

    const seats = new Map<
      string,
      {
        coachNumber: string;
        travelClass: 'first' | 'second' | 'third';
        seatNumber: string;
        bookings: api.OccupancyRow[];
      }
    >();
    for (const row of rows) {
      const key = `${row.coachNumber}:${row.seatNumber}`;
      const seat = seats.get(key) ?? {
        coachNumber: row.coachNumber,
        travelClass: row.travelClass,
        seatNumber: row.seatNumber,
        bookings: [],
      };
      if (row.bookingId) seat.bookings.push(row);
      seats.set(key, seat);
    }

    const bookedJourneyGroups = new Map<
      string,
      {
        key: string;
        from: string;
        to: string;
        originIdx: number;
        destinationIdx: number;
        occupiedSeatKeys: Set<string>;
        bookingIds: Set<string>;
      }
    >();

    for (const [seatKey, seat] of seats) {
      for (const booking of seat.bookings) {
        if (
          !booking.bookingId ||
          booking.originIdx === null ||
          booking.destinationIdx === null
        ) {
          continue;
        }
        const origin = stationBySequence.get(booking.originIdx);
        const destination = stationBySequence.get(booking.destinationIdx);
        if (!origin || !destination) continue;

        const key = `${booking.originIdx}-${booking.destinationIdx}`;
        const group = bookedJourneyGroups.get(key) ?? {
          key,
          from: origin.name,
          to: destination.name,
          originIdx: booking.originIdx,
          destinationIdx: booking.destinationIdx,
          occupiedSeatKeys: new Set<string>(),
          bookingIds: new Set<string>(),
        };
        group.occupiedSeatKeys.add(seatKey);
        group.bookingIds.add(booking.bookingId);
        bookedJourneyGroups.set(key, group);
      }
    }

    const segments = Array.from(bookedJourneyGroups.values())
      .map((group) => ({
        key: group.key,
        from: group.from,
        to: group.to,
        originIdx: group.originIdx,
        destinationIdx: group.destinationIdx,
        occupiedSeats: group.occupiedSeatKeys.size,
        bookingCount: group.bookingIds.size,
        capacity: seats.size,
        occupancyPercent:
          seats.size === 0 ? 0 : (group.occupiedSeatKeys.size / seats.size) * 100,
      }))
      .sort((left, right) => {
        const leftOriginOrder = serviceOrder.get(left.originIdx) ?? Number.MAX_SAFE_INTEGER;
        const rightOriginOrder = serviceOrder.get(right.originIdx) ?? Number.MAX_SAFE_INTEGER;
        if (leftOriginOrder !== rightOriginOrder) return leftOriginOrder - rightOriginOrder;
        const leftDestinationOrder =
          serviceOrder.get(left.destinationIdx) ?? Number.MAX_SAFE_INTEGER;
        const rightDestinationOrder =
          serviceOrder.get(right.destinationIdx) ?? Number.MAX_SAFE_INTEGER;
        return leftDestinationOrder - rightDestinationOrder;
      });

    const coaches = new Map<
      string,
      {
        coachNumber: string;
        travelClass: 'first' | 'second' | 'third';
        seats: Array<{
          seatNumber: string;
          bookings: api.OccupancyRow[];
        }>;
      }
    >();
    for (const seat of seats.values()) {
      const coach = coaches.get(seat.coachNumber) ?? {
        coachNumber: seat.coachNumber,
        travelClass: seat.travelClass,
        seats: [],
      };
      coach.seats.push({ seatNumber: seat.seatNumber, bookings: seat.bookings });
      coaches.set(seat.coachNumber, coach);
    }
    const sortedCoaches = Array.from(coaches.values())
      .map((coach) => ({
        ...coach,
        seats: coach.seats.sort(
          (left, right) => Number(left.seatNumber) - Number(right.seatNumber),
        ),
      }))
      .sort((left, right) => left.coachNumber.localeCompare(right.coachNumber));

    const tripBookedSeats = Array.from(seats.values()).filter(
      (seat) => seat.bookings.length > 0,
    ).length;
    const activeBookingCount = new Set(
      rows.flatMap((row) => (row.bookingId ? [row.bookingId] : [])),
    ).size;
    const peakSegment = segments.reduce<(typeof segments)[number] | null>(
      (peak, segment) =>
        peak === null || segment.occupancyPercent > peak.occupancyPercent ? segment : peak,
      null,
    );

    return {
      capacity: seats.size,
      tripBookedSeats,
      activeBookingCount,
      peakSegment,
      segments,
      coaches: sortedCoaches,
    };
  }, [occupancyQuery.data, selectedTrip, stationsQuery.data]);

  useEffect(() => {
    setSelectedSegmentKey(occupancyVisual?.segments[0]?.key ?? '');
  }, [tripId, occupancyVisual?.segments]);

  const selectedSegment =
    occupancyVisual?.segments.find((segment) => segment.key === selectedSegmentKey) ??
    occupancyVisual?.segments[0] ??
    null;

  const totalRevenue = Number(revenueQuery.data?.totalRevenue ?? 0);
  const today = localDateToday();

  const submitTrip = (event: FormEvent) => {
    event.preventDefault();
    setScheduleFeedback(null);
    if (routeId !== '' && departureDate && arrivalDate) createTripMutation.mutate();
  };

  const requestTripCancellation = (trip: api.Trip) => {
    setScheduleFeedback(null);
    setTripPendingCancellation(trip);
  };

  const closeTicketVerification = () => {
    ticketVerificationMutation.reset();
    setTicketValue('');
    setTicketFeedback(null);
  };

  const closeOccupancyView = () => {
    setTripId('');
    setSelectedSegmentKey('');
  };

  return (
    <main className="max-w-6xl mx-auto px-4 py-8 space-y-7">
      <header>
        <h1 className="text-xl font-semibold text-slate-800">Admin dashboard</h1>
        <p className="text-sm text-slate-500 mt-2">
          Operational views only. Passenger search, booking, and “My bookings” are intentionally not
          available to administrator accounts.
        </p>
      </header>

      {summaryQuery.isError && (
        <p className="text-sm text-red-600">Unable to load the administrative summary.</p>
      )}

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3" aria-label="System totals">
        {[
          ['Routes', summaryQuery.data?.routeCount ?? '—'],
          ['Stations', summaryQuery.data?.stationCount ?? '—'],
          ['Scheduled trips', summaryQuery.data?.scheduledTripCount ?? '—'],
          ['Passengers', summaryQuery.data?.passengerCount ?? '—'],
          ['Confirmed bookings', summaryQuery.data?.confirmedBookingCount ?? '—'],
        ].map(([label, value]) => (
          <div key={label} className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="text-xl font-semibold text-slate-800 mt-1">{value}</p>
          </div>
        ))}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <h2 className="font-medium text-slate-800">Schedule and occupancy</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="min-w-0">
            <label htmlFor="admin-route" className="block text-sm text-slate-600 mb-2">
              Route
            </label>
            <select
              id="admin-route"
              value={routeId}
              onChange={(event) => {
                setRouteId(event.target.value === '' ? '' : Number(event.target.value));
                setTripId('');
                setRevenuePage(1);
                setScheduleFeedback(null);
              }}
              className={fieldClass}
            >
              <option value="">Select a route…</option>
              {routesQuery.data?.map((route) => (
                <option key={route.id} value={route.id}>
                  {route.name}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="admin-trip" className="block text-sm text-slate-600 mb-2">
              Trip for occupancy
            </label>
            <select
              id="admin-trip"
              value={tripId}
              onChange={(event) => setTripId(event.target.value)}
              disabled={routeId === ''}
              className={fieldClass}
            >
              <option value="">Select a trip…</option>
              {tripsQuery.data?.map((trip) => (
                <option key={trip.id} value={trip.id}>
                  {trip.trainName} — {trip.serviceFrom} to {trip.serviceTo} —{' '}
                  {formatScheduleDateTime(trip.departureAt)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <form onSubmit={submitTrip} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="min-w-0">
              <label htmlFor="departure-date" className="block text-sm text-slate-600 mb-2">
                Departure date
              </label>
              <input
                id="departure-date"
                type="date"
                min={today}
                required
                value={departureDate}
                onChange={(event) => {
                  const nextDate = event.target.value;
                  setDepartureDate(nextDate);
                  setArrivalDate((current) => (!current || current < nextDate ? nextDate : current));
                  setScheduleFeedback(null);
                }}
                className={fieldClass}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="arrival-date" className="block text-sm text-slate-600 mb-2">
                Arrival date
              </label>
              <input
                id="arrival-date"
                type="date"
                min={departureDate || today}
                required
                value={arrivalDate}
                onChange={(event) => {
                  setArrivalDate(event.target.value);
                  setScheduleFeedback(null);
                }}
                className={fieldClass}
              />
              <p className="mt-1 text-xs text-slate-500">
                Select the following date when the train arrives after midnight.
              </p>
            </div>
            <div className="min-w-0">
              <label htmlFor="train-name" className="block text-sm text-slate-600 mb-2">
                Train name
              </label>
              <input id="train-name" required maxLength={120} value={trainName} onChange={(event) => setTrainName(event.target.value)} className={fieldClass} />
            </div>
            <div className="min-w-0">
              <label htmlFor="departure-time" className="block text-sm text-slate-600 mb-2">
                Starting-point departure time
              </label>
              <input id="departure-time" type="time" required value={departureTime} onChange={(event) => setDepartureTime(event.target.value)} className={fieldClass} />
            </div>
            <div className="min-w-0">
              <label htmlFor="arrival-time" className="block text-sm text-slate-600 mb-2">
                Destination arrival time
              </label>
              <input id="arrival-time" type="time" required value={arrivalTime} onChange={(event) => setArrivalTime(event.target.value)} className={fieldClass} />
            </div>
            <div className="min-w-0">
              <label htmlFor="direction" className="block text-sm text-slate-600 mb-2">
                Direction
              </label>
              <select id="direction" value={direction} onChange={(event) => setDirection(event.target.value as 'forward' | 'reverse')} className={fieldClass}>
                <option value="forward">Route start → route end</option>
                <option value="reverse">Route end → route start</option>
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={routeId === '' || !departureDate || !arrivalDate || !trainName || createTripMutation.isPending}
            className="bg-rail-600 hover:bg-rail-500 disabled:opacity-50 text-white rounded-md px-4 py-2 text-sm font-medium"
          >
            {createTripMutation.isPending ? 'Creating…' : 'Create trip'}
          </button>
        </form>
        {scheduleFeedback && (
          <Notice tone={scheduleFeedback.tone} title={scheduleFeedback.title} onDismiss={() => setScheduleFeedback(null)}>
            {scheduleFeedback.message}
          </Notice>
        )}

        {routeId !== '' && (
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-slate-700">Train schedules</h3>
            {tripsQuery.isLoading ? (
              <p className="text-sm text-slate-500">Loading schedules…</p>
            ) : tripsQuery.data?.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-4">Train</th>
                      <th className="py-2 pr-4">From</th>
                      <th className="py-2 pr-4">To</th>
                      <th className="py-2 pr-4">Departure</th>
                      <th className="py-2 pr-4">Arrival</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tripsQuery.data.map((trip) => (
                      <tr key={trip.id} className="border-b border-slate-100">
                        <td className="py-2 pr-4">
                          <span className="font-medium text-slate-800">{trip.trainName}</span>
                          <span className="block text-xs text-slate-500">{trip.serviceCode ?? 'No service code'}</span>
                        </td>
                        <td className="py-2 pr-4">{trip.serviceFrom}</td>
                        <td className="py-2 pr-4">{trip.serviceTo}</td>
                        <td className="py-2 pr-4">{formatScheduleDateTime(trip.departureAt)}</td>
                        <td className="py-2 pr-4">{formatScheduleDateTime(trip.arrivalAt)}</td>
                        <td className="py-2 pr-4">
                          <span
                            className={
                              trip.status === 'scheduled'
                                ? 'inline-flex rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700'
                                : trip.status === 'cancelled'
                                  ? 'inline-flex rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700'
                                  : 'inline-flex rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600'
                            }
                          >
                            {trip.status.charAt(0).toUpperCase() + trip.status.slice(1)}
                          </span>
                        </td>
                        <td className="py-2 text-right">
                          {trip.status === 'scheduled' && new Date(trip.departureAt).getTime() > Date.now() ? (
                            <button
                              type="button"
                              onClick={() => requestTripCancellation(trip)}
                              disabled={cancelTripMutation.isPending}
                              className="rounded-md border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                            >
                              {cancelTripMutation.isPending && cancelTripMutation.variables === trip.id
                                ? 'Cancelling…'
                                : 'Cancel trip'}
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">No schedules are configured for this route.</p>
            )}
          </div>
        )}

        {tripId === '' ? (
          <p className="text-sm text-slate-500">Select a trip to view reserved-seat occupancy.</p>
        ) : occupancyQuery.isLoading || stationsQuery.isLoading ? (
          <p className="text-sm text-slate-500">Loading occupancy…</p>
        ) : occupancyQuery.isError || stationsQuery.isError ? (
          <Notice tone="error" title="Unable to load occupancy">
            The reserved-seat occupancy information could not be loaded.
          </Notice>
        ) : !occupancyVisual ? (
          <p className="text-sm text-slate-500">No reserved-seat configuration is available for this trip.</p>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="font-medium text-slate-800">Reserved-seat occupancy</h3>
                <p className="mt-1 text-sm text-slate-500">
                  {selectedTrip?.trainName} · {selectedTrip?.serviceFrom} → {selectedTrip?.serviceTo}
                </p>
              </div>
              <button
                type="button"
                onClick={closeOccupancyView}
                className="self-start rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Close occupancy view
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Reserved capacity</p>
                <p className="mt-1 text-xl font-semibold text-slate-800">{occupancyVisual.capacity}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Seats sold on trip</p>
                <p className="mt-1 text-xl font-semibold text-slate-800">{occupancyVisual.tripBookedSeats}</p>
                <p className="text-xs text-slate-500">{occupancyVisual.activeBookingCount} active ticket(s)</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Selected booked journey</p>
                <p className="mt-1 text-xl font-semibold text-slate-800">
                  {selectedSegment?.occupancyPercent.toFixed(0) ?? '0'}%
                </p>
                <p className="text-xs text-slate-500">
                  {selectedSegment
                    ? `${selectedSegment.occupiedSeats} booked · ${selectedSegment.capacity - selectedSegment.occupiedSeats} other seats`
                    : 'No active reserved-seat bookings'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Busiest booked journey</p>
                <p className="mt-1 text-xl font-semibold text-slate-800">
                  {occupancyVisual.peakSegment?.occupancyPercent.toFixed(0) ?? '0'}%
                </p>
                <p
                  className="truncate text-xs text-slate-500"
                  title={occupancyVisual.peakSegment
                    ? `${occupancyVisual.peakSegment.from} to ${occupancyVisual.peakSegment.to}`
                    : undefined}
                >
                  {occupancyVisual.peakSegment
                    ? `${occupancyVisual.peakSegment.from} → ${occupancyVisual.peakSegment.to}`
                    : 'No booked journey'}
                </p>
              </div>
            </div>

            {!selectedSegment ? (
              <Notice tone="info" title="No reserved-seat bookings">
                This train has no active reserved-seat bookings, so there are no booked station pairs to display.
              </Notice>
            ) : (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.5fr)]">
                <div className="rounded-lg border border-slate-200 p-4">
                  <h4 className="text-sm font-medium text-slate-800">Booked station pairs</h4>
                  <p className="mt-1 text-xs text-slate-500">
                    Only actual passenger origin-to-destination bookings are shown. Intermediate station legs are omitted.
                  </p>
                  <div className="mt-3 max-h-[430px] space-y-2 overflow-y-auto pr-1">
                    {occupancyVisual.segments.map((segment) => {
                      const active = segment.key === selectedSegment.key;
                      const barClass =
                        segment.occupancyPercent >= 80
                          ? 'bg-red-500'
                          : segment.occupancyPercent >= 50
                            ? 'bg-amber-500'
                            : 'bg-emerald-500';
                      return (
                        <button
                          type="button"
                          key={segment.key}
                          onClick={() => setSelectedSegmentKey(segment.key)}
                          className={`w-full rounded-md border p-3 text-left transition ${
                            active
                              ? 'border-rail-500 bg-rail-50 ring-1 ring-rail-200'
                              : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3 text-xs">
                            <span className="font-medium text-slate-700">{segment.from} → {segment.to}</span>
                            <span className="whitespace-nowrap font-semibold text-slate-700">
                              {segment.occupancyPercent.toFixed(0)}%
                            </span>
                          </div>
                          <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${barClass}`}
                              style={{ width: `${segment.occupancyPercent}%` }}
                            />
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            {segment.occupiedSeats} seat(s) · {segment.bookingCount} active ticket(s)
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-4 rounded-lg border border-slate-200 p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h4 className="text-sm font-medium text-slate-800">Seat map</h4>
                      <p className="mt-1 text-sm text-slate-600">{selectedSegment.from} → {selectedSegment.to}</p>
                    </div>
                    <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-emerald-300 bg-emerald-100" />Not booked for this journey</span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-red-300 bg-red-100" />Booked for this journey</span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-amber-300 bg-amber-100" />Booked for another journey</span>
                    </div>
                  </div>

                  <div className="space-y-4">
                    {occupancyVisual.coaches.map((coach) => (
                      <div key={coach.coachNumber} className="rounded-md border border-slate-200 bg-slate-50 p-3">
                        <div className="mb-3 flex items-center justify-between gap-3">
                          <p className="font-medium text-slate-800">Coach {coach.coachNumber}</p>
                          <span className="rounded-full bg-white px-2 py-1 text-xs capitalize text-slate-600 ring-1 ring-slate-200">
                            {coach.travelClass} class
                          </span>
                        </div>
                        <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
                          {coach.seats.map((seat) => {
                            const occupiedHere = seat.bookings.some(
                              (booking) =>
                                booking.originIdx === selectedSegment.originIdx &&
                                booking.destinationIdx === selectedSegment.destinationIdx,
                            );
                            const bookedElsewhere = !occupiedHere && seat.bookings.length > 0;
                            const statusClass = occupiedHere
                              ? 'border-red-300 bg-red-100 text-red-800'
                              : bookedElsewhere
                                ? 'border-amber-300 bg-amber-100 text-amber-800'
                                : 'border-emerald-300 bg-emerald-100 text-emerald-800';
                            const statusText = occupiedHere
                              ? 'Booked for selected station pair'
                              : bookedElsewhere
                                ? 'Booked for another station pair'
                                : 'Not booked on this trip';
                            return (
                              <div
                                key={seat.seatNumber}
                                title={`${coach.coachNumber}-${seat.seatNumber}: ${statusText}`}
                                className={`flex aspect-square min-h-9 items-center justify-center rounded-md border text-xs font-semibold ${statusClass}`}
                                aria-label={`Seat ${coach.coachNumber}-${seat.seatNumber}: ${statusText}`}
                              >
                                {seat.seatNumber}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h2 className="font-medium text-slate-800">Train-wise revenue</h2>
          <p className="text-sm text-slate-500 mt-1">
            Filtered total from confirmed seat bookings: LKR {totalRevenue.toFixed(2)}
          </p>
        </div>
        {revenueQuery.isError && (
          <p className="text-sm text-red-600">Unable to load train-wise revenue.</p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-4">Train</th>
                <th className="py-2 pr-4">Direction</th>
                <th className="py-2 pr-4">Departure</th>
                <th className="py-2 pr-4">Reservations</th>
                <th className="py-2 pr-4">Seats sold</th>
                <th className="py-2">Revenue (LKR)</th>
              </tr>
            </thead>
            <tbody>
              {revenueQuery.isLoading ? (
                <tr><td colSpan={6} className="py-4 text-slate-500">Loading revenue…</td></tr>
              ) : revenueQuery.data?.items.length === 0 ? (
                <tr><td colSpan={6} className="py-4 text-slate-500">No confirmed booking revenue is available.</td></tr>
              ) : revenueQuery.data?.items.map((row) => (
                <tr key={row.tripId} className="border-b border-slate-100">
                  <td className="py-2 pr-4">
                    <span className="font-medium text-slate-800">{row.trainName}</span>
                    <span className="block text-xs text-slate-500">{row.serviceCode ?? row.routeName}</span>
                  </td>
                  <td className="py-2 pr-4">{row.serviceFrom} → {row.serviceTo}</td>
                  <td className="py-2 pr-4">{formatScheduleDateTime(row.departureAt)}</td>
                  <td className="py-2 pr-4">{row.reservationsCount}</td>
                  <td className="py-2 pr-4">{row.seatsSold}</td>
                  <td className="py-2">{row.revenue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {revenueQuery.data && (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-sm">
            <div className="flex items-center gap-2">
              <label htmlFor="revenue-page-size" className="text-slate-600">Rows per page</label>
              <select
                id="revenue-page-size"
                value={revenuePageSize}
                onChange={(event) => {
                  setRevenuePageSize(Number(event.target.value));
                  setRevenuePage(1);
                }}
                className="border border-slate-300 rounded-md px-2 py-1 bg-white"
              >
                {[10, 20, 50].map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
              <span className="text-slate-500">{revenueQuery.data.total} trains</span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={revenuePage <= 1 || revenueQuery.isFetching}
                onClick={() => setRevenuePage((page) => Math.max(1, page - 1))}
                className="border border-slate-300 rounded-md px-3 py-1 disabled:opacity-50"
              >
                Previous
              </button>
              <span className="text-slate-600">
                Page {revenueQuery.data.page} of {Math.max(1, revenueQuery.data.totalPages)}
              </span>
              <button
                type="button"
                disabled={
                  revenueQuery.data.totalPages === 0 ||
                  revenuePage >= revenueQuery.data.totalPages ||
                  revenueQuery.isFetching
                }
                onClick={() => setRevenuePage((page) => page + 1)}
                className="border border-slate-300 rounded-md px-3 py-1 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h2 className="font-medium text-slate-800">Ticket verification and refund lookup</h2>
          <p className="text-sm text-slate-500 mt-1">
            Scan or paste the signed QR value from a reserved-seat ticket. Verification identifies one physical seat booking and calculates refund eligibility without claiming that money was automatically returned.
          </p>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setTicketFeedback(null);
            ticketVerificationMutation.reset();
            if (ticketValue.trim()) ticketVerificationMutation.mutate();
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <input
            value={ticketValue}
            onChange={(event) => {
              setTicketValue(event.target.value);
              ticketVerificationMutation.reset();
              setTicketFeedback(null);
            }}
            required
            placeholder="Scan signed QR or enter ticket UUID"
            className={`${fieldClass} flex-1 font-mono`}
          />
          <button
            type="submit"
            disabled={ticketVerificationMutation.isPending}
            className="rounded-md bg-rail-600 px-4 py-2 text-sm font-medium text-white hover:bg-rail-500 disabled:opacity-50"
          >
            {ticketVerificationMutation.isPending ? 'Verifying…' : 'Verify ticket'}
          </button>
        </form>
        {ticketFeedback && (
          <Notice tone={ticketFeedback.tone} title={ticketFeedback.title} onDismiss={() => setTicketFeedback(null)}>
            {ticketFeedback.message}
          </Notice>
        )}
        {ticketVerificationMutation.data && (
          <div className="rounded-md border border-slate-200 p-4 text-sm space-y-2">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="font-medium text-slate-800">Valid reserved-seat ticket</p>
              <div className="flex items-center gap-2">
                <span className={ticketVerificationMutation.data.journey.bookingStatus === 'confirmed'
                ? 'inline-flex self-start rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700'
                : 'inline-flex self-start rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700'}>
                  {ticketVerificationMutation.data.journey.bookingStatus}
                </span>
                <button
                  type="button"
                  onClick={closeTicketVerification}
                  className="rounded-md border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
              </div>
            </div>
            <p><strong>Passenger:</strong> {ticketVerificationMutation.data.passenger.name} · {ticketVerificationMutation.data.passenger.email}</p>
            <p><strong>Journey:</strong> {ticketVerificationMutation.data.journey.trainName} · {ticketVerificationMutation.data.journey.from} to {ticketVerificationMutation.data.journey.to}</p>
            <p><strong>Departure:</strong> {formatScheduleDateTime(ticketVerificationMutation.data.journey.departureAt)}</p>
            <p><strong>Seat:</strong> {ticketVerificationMutation.data.seat.coachNumber}-{ticketVerificationMutation.data.seat.seatNumber} · {ticketVerificationMutation.data.seat.travelClass} class</p>
            <p><strong>Ticket:</strong> <span className="font-mono break-all">{ticketVerificationMutation.data.ticketCode}</span></p>
            <p><strong>Verified using:</strong> {ticketVerificationMutation.data.verificationMethod === 'signed_qr' ? 'signed QR payload' : 'unique ticket code'}</p>
            <div className="border-t border-slate-100 pt-2">
              <p><strong>Refund eligibility:</strong> {ticketVerificationMutation.data.refund.percentage}% · LKR {ticketVerificationMutation.data.refund.eligibleAmount}</p>
              <p className="text-xs text-slate-500 mt-1">{ticketVerificationMutation.data.refund.note}</p>
            </div>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <h2 className="font-medium text-slate-800">Recent audit log</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-4">Time</th>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Entity</th>
                <th className="py-2">Entity ID</th>
              </tr>
            </thead>
            <tbody>
              {auditQuery.data?.map((row) => (
                <tr key={row.id} className="border-b border-slate-100">
                  <td className="py-2 pr-4">{new Date(row.createdAt).toLocaleString()}</td>
                  <td className="py-2 pr-4">{row.action}</td>
                  <td className="py-2 pr-4">{row.entityType}</td>
                  <td className="py-2 break-all">{row.entityId ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>


      <ConfirmationDialog
        open={tripPendingCancellation !== null}
        title="Cancel scheduled train?"
        confirmLabel="Cancel scheduled train"
        cancelLabel="Keep schedule"
        destructive
        busy={cancelTripMutation.isPending}
        onCancel={() => {
          if (!cancelTripMutation.isPending) setTripPendingCancellation(null);
        }}
        onConfirm={() => {
          if (tripPendingCancellation) cancelTripMutation.mutate(tripPendingCancellation.id);
        }}
      >
        {tripPendingCancellation ? (
          <>
            <p>
              <strong>{tripPendingCancellation.trainName}</strong> from{' '}
              {tripPendingCancellation.serviceFrom} to {tripPendingCancellation.serviceTo} departs{' '}
              {formatScheduleDateTime(tripPendingCancellation.departureAt)}.
            </p>
            <p>
              Only reserved-seat tickets on this schedule will be cancelled and notified by email.
              Separately scheduled return trains remain active. This action cannot be undone.
            </p>
          </>
        ) : null}
      </ConfirmationDialog>
    </main>
  );
}