import { FormEvent, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '../api/booking';
import { ApiError } from '../api/client';

const fieldClass =
  'block w-full min-w-0 border border-slate-300 rounded-md px-3 py-2 text-sm bg-white disabled:bg-slate-100';

export function AdminDashboardPage() {
  const queryClient = useQueryClient();
  const [routeId, setRouteId] = useState<number | ''>('');
  const [tripId, setTripId] = useState('');
  const [departureDate, setDepartureDate] = useState('');
  const [trainName, setTrainName] = useState('');
  const [departureTime, setDepartureTime] = useState('08:00');
  const [direction, setDirection] = useState<'forward' | 'reverse'>('forward');
  const [scheduleMessage, setScheduleMessage] = useState<string | null>(null);

  const routesQuery = useQuery({ queryKey: ['routes'], queryFn: api.listRoutes });
  const summaryQuery = useQuery({ queryKey: ['admin-summary'], queryFn: api.getAdminSummary });
  const auditQuery = useQuery({ queryKey: ['admin-audit'], queryFn: () => api.getAuditLogs(30) });
  const tripsQuery = useQuery({
    queryKey: ['trips', routeId],
    queryFn: () => api.listTrips(routeId as number),
    enabled: routeId !== '',
  });
  const revenueQuery = useQuery({
    queryKey: ['revenue', routeId],
    queryFn: () => api.getRevenue(routeId === '' ? undefined : routeId),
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
        trainName,
        departureTime,
        direction,
      }),
    onSuccess: async () => {
      setScheduleMessage('Trip created.');
      setDepartureDate('');
      setTrainName('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['trips', routeId] }),
        queryClient.invalidateQueries({ queryKey: ['admin-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['revenue'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-audit'] }),
      ]);
    },
    onError: (error) => {
      setScheduleMessage(error instanceof ApiError ? error.message : 'Unable to create trip.');
    },
  });

  const occupancyByCoach = useMemo(() => {
    const result = new Map<string, { seats: Set<string>; occupied: Set<string> }>();
    for (const row of occupancyQuery.data ?? []) {
      const current = result.get(row.coachNumber) ?? {
        seats: new Set<string>(),
        occupied: new Set<string>(),
      };
      current.seats.add(row.seatNumber);
      if (row.bookingId) current.occupied.add(row.seatNumber);
      result.set(row.coachNumber, current);
    }
    return Array.from(result.entries()).map(([coachNumber, values]) => ({
      coachNumber,
      totalSeats: values.seats.size,
      occupiedSeats: values.occupied.size,
    }));
  }, [occupancyQuery.data]);

  const totalRevenue = (revenueQuery.data ?? []).reduce(
    (total, row) => total + Number(row.revenue),
    0,
  );
  const today = new Date().toISOString().slice(0, 10);

  const submitTrip = (event: FormEvent) => {
    event.preventDefault();
    setScheduleMessage(null);
    if (routeId !== '' && departureDate) createTripMutation.mutate();
  };

  return (
    <main className="max-w-5xl mx-auto px-4 py-8 space-y-7">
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

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <h2 className="font-medium text-slate-800">Network catalogue</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-4">Code</th>
                <th className="py-2 pr-4">Route</th>
                <th className="py-2 pr-4">Stations</th>
                <th className="py-2 pr-4">Future trips</th>
                <th className="py-2">Data status</th>
              </tr>
            </thead>
            <tbody>
              {summaryQuery.data?.routes.map((route) => (
                <tr key={route.routeId} className="border-b border-slate-100">
                  <td className="py-2 pr-4">{route.code ?? '—'}</td>
                  <td className="py-2 pr-4">{route.routeName}</td>
                  <td className="py-2 pr-4">{route.stationCount}</td>
                  <td className="py-2 pr-4">{route.scheduledTripCount}</td>
                  <td className="py-2">{route.isReferenceData ? 'Reference' : 'Operational'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
                setScheduleMessage(null);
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
                  {trip.departureDate} — {trip.trainName} ({trip.status})
                </option>
              ))}
            </select>
          </div>
        </div>

        <form onSubmit={submitTrip} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="min-w-0">
            <label htmlFor="departure-date" className="block text-sm text-slate-600 mb-2">
              New trip departure date
            </label>
            <input
              id="departure-date"
              type="date"
              min={today}
              required
              value={departureDate}
              onChange={(event) => setDepartureDate(event.target.value)}
              className={fieldClass}
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="train-name" className="block text-sm text-slate-600 mb-2">
              Train name
            </label>
            <input id="train-name" required maxLength={120} value={trainName} onChange={(event) => setTrainName(event.target.value)} className={fieldClass} />
          </div>
          <div className="min-w-0">
            <label htmlFor="departure-time" className="block text-sm text-slate-600 mb-2">
              Starting time
            </label>
            <input id="departure-time" type="time" required value={departureTime} onChange={(event) => setDepartureTime(event.target.value)} className={fieldClass} />
          </div>
          <div className="min-w-0">
            <label htmlFor="direction" className="block text-sm text-slate-600 mb-2">
              Direction
            </label>
            <select id="direction" value={direction} onChange={(event) => setDirection(event.target.value as 'forward' | 'reverse')} className={fieldClass}>
              <option value="forward">Forward</option>
              <option value="reverse">Reverse</option>
            </select>
          </div>
          </div>
          <button
            type="submit"
            disabled={routeId === '' || !departureDate || !trainName || createTripMutation.isPending}
            className="bg-rail-600 hover:bg-rail-500 disabled:opacity-50 text-white rounded-md px-4 py-2 text-sm font-medium"
          >
            {createTripMutation.isPending ? 'Creating…' : 'Create trip'}
          </button>
        </form>
        {scheduleMessage && <p className="text-sm text-slate-600">{scheduleMessage}</p>}

        {tripId === '' ? (
          <p className="text-sm text-slate-500">Select a trip to view reserved-seat occupancy.</p>
        ) : occupancyQuery.isLoading ? (
          <p className="text-sm text-slate-500">Loading occupancy…</p>
        ) : occupancyQuery.isError ? (
          <p className="text-sm text-red-600">Unable to load occupancy.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-2 pr-4">Coach</th>
                  <th className="py-2 pr-4">Seats with bookings</th>
                  <th className="py-2">Configured seats</th>
                </tr>
              </thead>
              <tbody>
                {occupancyByCoach.map((row) => (
                  <tr key={row.coachNumber} className="border-b border-slate-100">
                    <td className="py-2 pr-4">{row.coachNumber}</td>
                    <td className="py-2 pr-4">{row.occupiedSeats}</td>
                    <td className="py-2">{row.totalSeats}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h2 className="font-medium text-slate-800">Revenue</h2>
          <p className="text-sm text-slate-500 mt-1">
            Selected route total, confirmed bookings only: LKR {totalRevenue.toFixed(2)}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-4">Route</th>
                <th className="py-2 pr-4">Departure</th>
                <th className="py-2 pr-4">Bookings</th>
                <th className="py-2">Revenue (LKR)</th>
              </tr>
            </thead>
            <tbody>
              {revenueQuery.data?.map((row) => (
                <tr key={`${row.routeId}-${row.departureDate}`} className="border-b border-slate-100">
                  <td className="py-2 pr-4">{row.routeName}</td>
                  <td className="py-2 pr-4">{row.departureDate}</td>
                  <td className="py-2 pr-4">{row.bookingsCount}</td>
                  <td className="py-2">{row.revenue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
    </main>
  );
}
