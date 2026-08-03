import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import * as api from '../api/booking';
import { ApiError } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import { SeatGrid } from '../components/SeatGrid';

const fieldClass =
  'block w-full min-w-0 border border-slate-300 rounded-md px-3 py-2 text-sm bg-white disabled:bg-slate-100';

export function SearchPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [routeId, setRouteId] = useState<number | ''>('');
  const [tripId, setTripId] = useState('');
  const [origin, setOrigin] = useState<number | ''>('');
  const [destination, setDestination] = useState<number | ''>('');
  const [selectedSeatId, setSelectedSeatId] = useState<number | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [confirmedMessage, setConfirmedMessage] = useState<string | null>(null);

  const routesQuery = useQuery({ queryKey: ['routes'], queryFn: api.listRoutes });
  const selectedRoute = routesQuery.data?.find((route) => route.id === routeId);
  const stationsQuery = useQuery({
    queryKey: ['stations', routeId],
    queryFn: () => api.listStations(routeId as number),
    enabled: routeId !== '',
  });
  const tripsQuery = useQuery({
    queryKey: ['trips', routeId],
    queryFn: () => api.listTrips(routeId as number),
    enabled: routeId !== '',
  });
  const today = new Date().toISOString().slice(0, 10);
  const scheduledTrips = (tripsQuery.data ?? []).filter(
    (trip) => trip.status === 'scheduled' && trip.departureDate >= today,
  );

  const resetJourney = () => {
    setTripId('');
    setOrigin('');
    setDestination('');
    setSelectedSeatId(null);
    setConflictMessage(null);
    setConfirmedMessage(null);
  };

  const canSearch = tripId !== '' && origin !== '' && destination !== '' && origin < destination;
  const availabilityQuery = useQuery({
    queryKey: ['availability', tripId, origin, destination],
    queryFn: () => api.getAvailability(tripId, origin as number, destination as number),
    enabled: canSearch,
  });

  const bookingMutation = useMutation({
    mutationFn: (seatId: number) =>
      api.bookSeat(tripId, {
        seatId,
        origin: origin as number,
        destination: destination as number,
      }),
    onMutate: () => {
      setConflictMessage(null);
      setConfirmedMessage(null);
    },
    onSuccess: (booking) => {
      setConfirmedMessage(
        `Booked seat ${booking.seatNumber} in coach ${booking.coachNumber}, ${booking.originName} to ${booking.destinationName}, for LKR ${booking.fare}.`,
      );
      setSelectedSeatId(null);
      queryClient.invalidateQueries({ queryKey: ['availability', tripId, origin, destination] });
      queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        setConflictMessage('That seat is no longer available for this leg. Choose another seat.');
      } else if (error instanceof ApiError && error.status === 401) {
        navigate('/login');
      } else {
        setConflictMessage(error instanceof ApiError ? error.message : 'Booking failed. Try again.');
      }
      queryClient.invalidateQueries({ queryKey: ['availability', tripId, origin, destination] });
      setSelectedSeatId(null);
    },
  });

  const destinationOptions = useMemo(() => {
    if (!stationsQuery.data || origin === '') return stationsQuery.data ?? [];
    return stationsQuery.data.filter((current) => current.sequenceIndex > origin);
  }, [stationsQuery.data, origin]);

  return (
    <main className="max-w-4xl mx-auto px-4 py-8 space-y-7">
      <header>
        <h1 className="text-xl font-semibold text-slate-800">Find and book a seat</h1>
        <p className="text-sm text-slate-500 mt-2">
          Select a railway corridor, trip, origin, and destination. Availability is calculated for
          that exact segment.
        </p>
      </header>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="min-w-0">
            <label htmlFor="route" className="block text-sm text-slate-600 mb-2">
              Railway corridor
            </label>
            <select
              id="route"
              value={routeId}
              onChange={(event) => {
                setRouteId(event.target.value === '' ? '' : Number(event.target.value));
                resetJourney();
              }}
              className={fieldClass}
            >
              <option value="">Select a corridor…</option>
              {routesQuery.data?.map((route) => (
                <option key={route.id} value={route.id}>
                  {route.name}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="trip" className="block text-sm text-slate-600 mb-2">
              Departure date
            </label>
            <select
              id="trip"
              value={tripId}
              onChange={(event) => {
                setTripId(event.target.value);
                setSelectedSeatId(null);
                setConflictMessage(null);
                setConfirmedMessage(null);
              }}
              disabled={routeId === '' || tripsQuery.isLoading}
              className={fieldClass}
            >
              <option value="">Select a trip…</option>
              {scheduledTrips.map((trip) => (
                <option key={trip.id} value={trip.id}>
                  {trip.departureDate}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="origin" className="block text-sm text-slate-600 mb-2">
              From
            </label>
            <select
              id="origin"
              value={origin}
              onChange={(event) => {
                setOrigin(event.target.value === '' ? '' : Number(event.target.value));
                setDestination('');
                setSelectedSeatId(null);
              }}
              disabled={routeId === '' || stationsQuery.isLoading}
              className={fieldClass}
            >
              <option value="">Origin station…</option>
              {stationsQuery.data?.map((current) => (
                <option key={current.id} value={current.sequenceIndex}>
                  {current.name}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="destination" className="block text-sm text-slate-600 mb-2">
              To
            </label>
            <select
              id="destination"
              value={destination}
              onChange={(event) => {
                setDestination(event.target.value === '' ? '' : Number(event.target.value));
                setSelectedSeatId(null);
              }}
              disabled={origin === ''}
              className={fieldClass}
            >
              <option value="">Destination station…</option>
              {destinationOptions.map((current) => (
                <option key={current.id} value={current.sequenceIndex}>
                  {current.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {routeId !== '' && !tripsQuery.isLoading && scheduledTrips.length === 0 && (
          <p className="text-sm text-amber-700">No scheduled trips are available for this corridor.</p>
        )}
        {selectedRoute?.isReferenceData && (
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
            Reference environment: trip dates, consists, seats, and fares are test data, not live Sri
            Lanka Railways inventory.
          </p>
        )}
        {(routesQuery.isError || stationsQuery.isError || tripsQuery.isError) && (
          <p className="text-sm text-red-600">Unable to load route data. Please try again.</p>
        )}
      </section>

      {canSearch && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          {availabilityQuery.isLoading && <p className="text-sm text-slate-500">Loading seats…</p>}
          {availabilityQuery.isError && (
            <p className="text-sm text-red-600">
              {availabilityQuery.error instanceof ApiError
                ? availabilityQuery.error.message
                : 'Unable to load availability.'}
            </p>
          )}

          {availabilityQuery.data && (
            <>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
                <h2 className="font-medium text-slate-800">Seats for this segment</h2>
                <span className="text-sm text-slate-600">
                  Fare: <span className="font-semibold">LKR {availabilityQuery.data.fare}</span>
                </span>
              </div>

              {conflictMessage && (
                <p className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-md px-3 py-2">
                  {conflictMessage}
                </p>
              )}
              {confirmedMessage && (
                <p className="text-sm bg-rail-50 border border-rail-100 text-rail-700 rounded-md px-3 py-2">
                  {confirmedMessage}
                </p>
              )}

              <SeatGrid
                seats={availabilityQuery.data.seats}
                selectedSeatId={selectedSeatId}
                onSelect={setSelectedSeatId}
                bookingInFlightSeatId={bookingMutation.isPending ? selectedSeatId : null}
              />

              <button
                type="button"
                disabled={!selectedSeatId || bookingMutation.isPending}
                onClick={() => {
                  if (!user) {
                    navigate('/login');
                    return;
                  }
                  if (user.role !== 'passenger') {
                    navigate('/admin');
                    return;
                  }
                  if (selectedSeatId) bookingMutation.mutate(selectedSeatId);
                }}
                className="bg-rail-600 hover:bg-rail-500 disabled:opacity-50 text-white rounded-md px-4 py-2 text-sm font-medium"
              >
                {bookingMutation.isPending ? 'Booking…' : user ? 'Book selected seat' : 'Log in to book'}
              </button>
            </>
          )}
        </section>
      )}
    </main>
  );
}
