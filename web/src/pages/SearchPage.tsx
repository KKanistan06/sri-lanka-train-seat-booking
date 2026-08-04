import { FormEvent, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import * as api from '../api/booking';
import { ApiError } from '../api/client';
import { SeatGrid } from '../components/SeatGrid';
import { useAuth } from '../hooks/useAuth';
import { Notice, NoticeTone } from '../components/Feedback';

const fieldClass =
  'block w-full min-w-0 border border-slate-300 rounded-md px-3 py-2 text-sm bg-white disabled:bg-slate-100';

function formatJourneyDateTime(value: string) {
  return new Intl.DateTimeFormat('en-LK', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Colombo',
  }).format(new Date(value));
}

function formatServiceStart(value: string) {
  return new Intl.DateTimeFormat('en-LK', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Colombo',
  }).format(new Date(value));
}

function classLabel(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)} class`;
}

function localDateToday() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

type BookingFeedback = {
  tone: NoticeTone;
  title: string;
  message: string;
};

function reservationConfirmationFeedback(reservation: api.Reservation): BookingFeedback {
  switch (reservation.emailDelivery.status) {
    case 'accepted':
      return {
        tone: 'success',
        title: 'Booking confirmed',
        message: 'Your reserved-seat ticket and QR code have been sent to your verified email.',
      };
    case 'pending':
    case 'retrying':
      return {
        tone: 'warning',
        title: 'Booking confirmed',
        message: 'Your seats are reserved. The confirmation email is still being processed.',
      };
    case 'failed':
    case 'disabled':
      return {
        tone: 'warning',
        title: 'Booking confirmed',
        message: 'Your seats are reserved, but the confirmation email could not be sent. The booking remains available in your passenger profile.',
      };
    default:
      return {
        tone: 'info',
        title: 'Booking confirmed',
        message: 'Your seats are reserved. You can view the booking in your passenger profile.',
      };
  }
}

function JourneyTable({
  title,
  options,
  passengers,
  selected,
  onSelect,
}: {
  title: string;
  options: api.JourneyOption[];
  passengers: number;
  selected: api.JourneyOption | null;
  onSelect: (option: api.JourneyOption) => void;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <h2 className="font-medium text-slate-800">{title}</h2>
      {options.length === 0 ? (
        <p className="text-sm text-slate-500">No scheduled trains match this journey.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-2 pr-4">Train name</th>
                <th className="py-2 pr-4">Segment departs</th>
                <th className="py-2 pr-4">Segment arrives</th>
                <th className="py-2 pr-4">Class</th>
                <th className="py-2 pr-4">Available</th>
                <th className="py-2 pr-4">Price</th>
                <th className="py-2">Selection</th>
              </tr>
            </thead>
            <tbody>
              {options.map((option) => {
                const chosen =
                  selected?.tripId === option.tripId &&
                  selected.travelClass === option.travelClass;
                return (
                  <tr
                    key={`${option.tripId}-${option.travelClass}`}
                    className="border-b border-slate-100"
                  >
                    <td className="py-3 pr-4">
                      <span className="font-medium text-slate-800">{option.trainName}</span>
                      <span className="block text-xs text-slate-500">
                        {option.serviceFrom} → {option.serviceTo}
                      </span>
                      <span className="block text-xs text-slate-500">
                        {option.serviceCode ? `${option.serviceCode} · ` : ''}Starts{' '}
                        {formatServiceStart(option.serviceDepartureAt)}
                      </span>
                    </td>
                    <td className="py-3 pr-4">{formatJourneyDateTime(option.departs)}</td>
                    <td className="py-3 pr-4">{formatJourneyDateTime(option.arrives)}</td>
                    <td className="py-3 pr-4">{classLabel(option.travelClass)}</td>
                    <td className="py-3 pr-4">{option.available}</td>
                    <td className="py-3 pr-4">LKR {option.price.toFixed(2)}</td>
                    <td className="py-3">
                      <button
                        type="button"
                        disabled={option.available < passengers}
                        onClick={() => onSelect(option)}
                        className="border border-rail-300 text-rail-700 disabled:text-slate-400 disabled:border-slate-200 rounded-md px-3 py-1"
                      >
                        {option.available < passengers ? 'Not enough seats' : chosen ? 'Selected' : 'Select'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function SearchPage() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const today = localDateToday();
  const [date, setDate] = useState(today);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [passengers, setPassengers] = useState(1);
  const [returnEnabled, setReturnEnabled] = useState(false);
  const [returnDate, setReturnDate] = useState(today);
  const [results, setResults] = useState<api.JourneySearchResponse | null>(null);
  const [selectedOutbound, setSelectedOutbound] = useState<api.JourneyOption | null>(null);
  const [selectedReturn, setSelectedReturn] = useState<api.JourneyOption | null>(null);
  const [outboundSeats, setOutboundSeats] = useState<number[]>([]);
  const [returnSeats, setReturnSeats] = useState<number[]>([]);
  const [bookingFeedback, setBookingFeedback] = useState<BookingFeedback | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reservationError, setReservationError] = useState<string | null>(null);
  const [reservationAttemptKey, setReservationAttemptKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (!bookingFeedback) return;
    const timeout = window.setTimeout(() => setBookingFeedback(null), 8_000);
    return () => window.clearTimeout(timeout);
  }, [bookingFeedback]);

  const resetReservationAttempt = () => {
    setReservationAttemptKey(crypto.randomUUID());
    setReservationError(null);
    setBookingFeedback(null);
  };

  const clearSearchSelection = () => {
    setResults(null);
    setSelectedOutbound(null);
    setSelectedReturn(null);
    setOutboundSeats([]);
    setReturnSeats([]);
    resetReservationAttempt();
  };

  const stationsQuery = useQuery({
    queryKey: ['network-stations'],
    queryFn: api.listNetworkStations,
  });

  const searchMutation = useMutation({
    mutationFn: () =>
      api.searchJourneys({
        date,
        from,
        to,
        passengers,
        returnDate: returnEnabled ? returnDate : undefined,
      }),
    onSuccess: (response) => {
      setResults(response);
      setSelectedOutbound(null);
      setSelectedReturn(null);
      setOutboundSeats([]);
      setReturnSeats([]);
      setBookingFeedback(null);
      setError(null);
      setReservationError(null);
      setReservationAttemptKey(crypto.randomUUID());
    },
    onError: (failure) => {
      setResults(null);
      setError(failure instanceof ApiError ? failure.message : 'Unable to search for trains.');
    },
  });

  const outboundAvailability = useQuery({
    queryKey: [
      'availability',
      selectedOutbound?.tripId,
      selectedOutbound?.originIndex,
      selectedOutbound?.destinationIndex,
      selectedOutbound?.travelClass,
    ],
    queryFn: () =>
      api.getAvailability(
        selectedOutbound!.tripId,
        selectedOutbound!.originIndex,
        selectedOutbound!.destinationIndex,
        selectedOutbound!.travelClass,
      ),
    enabled: Boolean(selectedOutbound),
  });

  const returnAvailability = useQuery({
    queryKey: [
      'availability',
      selectedReturn?.tripId,
      selectedReturn?.originIndex,
      selectedReturn?.destinationIndex,
      selectedReturn?.travelClass,
    ],
    queryFn: () =>
      api.getAvailability(
        selectedReturn!.tripId,
        selectedReturn!.originIndex,
        selectedReturn!.destinationIndex,
        selectedReturn!.travelClass,
      ),
    enabled: Boolean(selectedReturn),
  });

  const reservationMutation = useMutation({
    mutationFn: () =>
      api.createReservation({
        passengerCount: passengers,
        idempotencyKey: reservationAttemptKey,
        journeys: [
          {
            tripId: selectedOutbound!.tripId,
            origin: selectedOutbound!.originIndex,
            destination: selectedOutbound!.destinationIndex,
            travelClass: selectedOutbound!.travelClass,
            seatIds: outboundSeats,
          },
          ...(selectedReturn
            ? [
                {
                  tripId: selectedReturn.tripId,
                  origin: selectedReturn.originIndex,
                  destination: selectedReturn.destinationIndex,
                  travelClass: selectedReturn.travelClass,
                  seatIds: returnSeats,
                },
              ]
            : []),
        ],
      }),
    onSuccess: async (reservation) => {
      setBookingFeedback(reservationConfirmationFeedback(reservation));
      setReservationError(null);
      setReservationAttemptKey(crypto.randomUUID());
      setOutboundSeats([]);
      setReturnSeats([]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['availability'] }),
        queryClient.invalidateQueries({ queryKey: ['reservations'] }),
      ]);
    },
    onError: (failure) => {
      if (failure instanceof ApiError && failure.status === 401) {
        navigate('/login');
      } else {
        setReservationError(
          failure instanceof ApiError
            ? failure.message
            : 'Reservation failed. No seats were booked.',
        );
      }
      queryClient.invalidateQueries({ queryKey: ['availability'] });
    },
  });

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (from === to) {
      setError('Choose two different stations.');
      return;
    }
    searchMutation.mutate();
  };

  const seatsReady =
    Boolean(selectedOutbound) &&
    outboundSeats.length === passengers &&
    (!returnEnabled || (Boolean(selectedReturn) && returnSeats.length === passengers));
  const estimatedTotal =
    passengers * ((selectedOutbound?.price ?? 0) + (selectedReturn?.price ?? 0));
  const eligibleReturnOptions = (results?.return ?? []).filter(
    (option) =>
      !selectedOutbound ||
      new Date(option.departs).getTime() > new Date(selectedOutbound.arrives).getTime(),
  );

  return (
    <main className="max-w-5xl mx-auto px-4 py-8 space-y-7">
      <header>
        <h1 className="text-xl font-semibold text-slate-800">Find scheduled trains</h1>
        <p className="text-sm text-slate-500 mt-2">
          Search by station and date, choose up to five passengers, then select the same number of seats.
        </p>
      </header>

      <form onSubmit={submitSearch} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="min-w-0">
            <label htmlFor="travel-date" className="block text-sm text-slate-600 mb-2">Date</label>
            <input id="travel-date" type="date" min={today} required value={date} onChange={(event) => { const nextDate = event.target.value; setDate(nextDate); if (returnDate < nextDate) setReturnDate(nextDate); clearSearchSelection(); }} className={fieldClass} />
          </div>
          <div className="min-w-0">
            <label htmlFor="from-station" className="block text-sm text-slate-600 mb-2">From</label>
            <select id="from-station" required value={from} onChange={(event) => { setFrom(event.target.value); clearSearchSelection(); }} className={fieldClass}>
              <option value="">Choose station</option>
              {stationsQuery.data?.map((station) => <option key={station.name} value={station.name}>{station.name}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="to-station" className="block text-sm text-slate-600 mb-2">To</label>
            <select id="to-station" required value={to} onChange={(event) => { setTo(event.target.value); clearSearchSelection(); }} className={fieldClass}>
              <option value="">Choose station</option>
              {stationsQuery.data?.map((station) => <option key={station.name} value={station.name}>{station.name}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="passengers" className="block text-sm text-slate-600 mb-2">Number of passengers</label>
            <select id="passengers" value={passengers} onChange={(event) => { setPassengers(Number(event.target.value)); clearSearchSelection(); }} className={fieldClass}>
              {[1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count}</option>)}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 items-end">
          <label className="flex items-center gap-3 text-sm text-slate-700 py-2">
            <input type="checkbox" checked={returnEnabled} onChange={(event) => { setReturnEnabled(event.target.checked); clearSearchSelection(); }} />
            Return journey
          </label>
          {returnEnabled && (
            <div className="min-w-0">
              <label htmlFor="return-date" className="block text-sm text-slate-600 mb-2">Return date</label>
              <input id="return-date" type="date" min={date} required value={returnDate} onChange={(event) => { setReturnDate(event.target.value); clearSearchSelection(); }} className={fieldClass} />
            </div>
          )}
        </div>
        <button type="submit" disabled={searchMutation.isPending || stationsQuery.isLoading} className="bg-rail-600 hover:bg-rail-500 disabled:opacity-50 text-white rounded-md px-4 py-2 text-sm font-medium">
          {searchMutation.isPending ? 'Searching…' : 'Search trains'}
        </button>
      </form>

      {bookingFeedback && (
        <Notice
          tone={bookingFeedback.tone}
          title={bookingFeedback.title}
          onDismiss={() => setBookingFeedback(null)}
        >
          {bookingFeedback.message}
        </Notice>
      )}

      {error && (
        <Notice tone="error" title="Unable to search" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}

      {results && (
        <>
          <JourneyTable title="Outbound trains" options={results.outbound} passengers={passengers} selected={selectedOutbound} onSelect={(option) => { setSelectedOutbound(option); setOutboundSeats([]); if (selectedReturn && new Date(selectedReturn.departs).getTime() <= new Date(option.arrives).getTime()) { setSelectedReturn(null); setReturnSeats([]); } resetReservationAttempt(); }} />
          {returnEnabled && <JourneyTable title="Return trains" options={eligibleReturnOptions} passengers={passengers} selected={selectedReturn} onSelect={(option) => { setSelectedReturn(option); setReturnSeats([]); resetReservationAttempt(); }} />}
        </>
      )}

      {selectedOutbound && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <h2 className="font-medium text-slate-800">Outbound seats — {selectedOutbound.trainName}</h2>
          {outboundAvailability.isLoading ? <p className="text-sm text-slate-500">Loading seats…</p> : outboundAvailability.data ? (
            <SeatGrid seats={outboundAvailability.data.seats} selectedSeatIds={outboundSeats} requiredSelection={passengers} onChange={(seats) => { setOutboundSeats(seats); resetReservationAttempt(); }} bookingInFlight={reservationMutation.isPending} />
          ) : <p className="text-sm text-red-600">Unable to load outbound seats.</p>}
        </section>
      )}

      {selectedReturn && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <h2 className="font-medium text-slate-800">Return seats — {selectedReturn.trainName}</h2>
          {returnAvailability.isLoading ? <p className="text-sm text-slate-500">Loading seats…</p> : returnAvailability.data ? (
            <SeatGrid seats={returnAvailability.data.seats} selectedSeatIds={returnSeats} requiredSelection={passengers} onChange={(seats) => { setReturnSeats(seats); resetReservationAttempt(); }} bookingInFlight={reservationMutation.isPending} />
          ) : <p className="text-sm text-red-600">Unable to load return seats.</p>}
        </section>
      )}

      {selectedOutbound && (!returnEnabled || selectedReturn) && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <p className="text-sm text-slate-600">Estimated total: <span className="font-semibold">LKR {estimatedTotal.toFixed(2)}</span></p>
          {reservationError && (
            <Notice tone="error" title="Reservation failed" onDismiss={() => setReservationError(null)}>
              {reservationError}
            </Notice>
          )}
          <button
            type="button"
            disabled={!seatsReady || reservationMutation.isPending}
            onClick={() => {
              if (!user) navigate('/login');
              else if (user.role !== 'passenger') navigate('/admin');
              else reservationMutation.mutate();
            }}
            className="bg-rail-600 hover:bg-rail-500 disabled:opacity-50 text-white rounded-md px-4 py-2 text-sm font-medium"
          >
            {reservationMutation.isPending ? 'Confirming…' : user ? 'Confirm reservation' : 'Log in to reserve'}
          </button>
          <p className="text-xs text-slate-500">All selected seats are committed together. If one seat conflicts, none are booked.</p>
        </section>
      )}

      {results && [...results.outbound, ...(results.return ?? [])].some((option) => option.isReferenceData) && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
          Reference environment: schedules, consists, and fares shown here are test data, not live Sri Lanka Railways inventory.
        </p>
      )}
    </main>
  );
}