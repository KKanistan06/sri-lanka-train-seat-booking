import { FormEvent, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import * as api from '../api/booking';
import { ApiError } from '../api/client';
import { useAuth } from '../hooks/useAuth';

const fieldClass = 'block w-full min-w-0 border border-slate-300 rounded-md px-3 py-2 text-sm';

export function ProfilePage() {
  const { logout } = useAuth();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const profileQuery = useQuery({ queryKey: ['profile'], queryFn: api.getProfile });
  const reservationsQuery = useQuery({ queryKey: ['reservations'], queryFn: api.listReservations });
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [cancellationMessage, setCancellationMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!profileQuery.data) return;
    setFirstName(profileQuery.data.firstName);
    setLastName(profileQuery.data.lastName);
    setPhone(profileQuery.data.phone ?? '');
  }, [profileQuery.data]);

  const updateMutation = useMutation({
    mutationFn: () => api.updateProfile({ firstName, lastName, phone: phone || undefined }),
    onSuccess: async () => {
      setProfileMessage('Profile updated.');
      await queryClient.invalidateQueries({ queryKey: ['profile'] });
    },
    onError: (error) =>
      setProfileMessage(error instanceof ApiError ? error.message : 'Unable to update profile.'),
  });

  const passwordMutation = useMutation({
    mutationFn: () => api.changePassword(currentPassword, newPassword),
    onSuccess: async () => {
      setPasswordMessage('Password changed. Please log in again.');
      await logout();
      navigate('/login');
    },
    onError: (error) =>
      setPasswordMessage(error instanceof ApiError ? error.message : 'Unable to change password.'),
  });

  const cancelMutation = useMutation({
    mutationFn: ({ reservationId, tripId }: { reservationId: string; tripId: string }) =>
      api.cancelReservationJourney(reservationId, tripId),
    onSuccess: async () => {
      setCancellationMessage('Selected journey cancelled. Any separately scheduled return journey remains active.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reservations'] }),
        queryClient.invalidateQueries({ queryKey: ['availability'] }),
        queryClient.invalidateQueries({ queryKey: ['journey-search'] }),
      ]);
    },
    onError: (error) =>
      setCancellationMessage(
        error instanceof ApiError ? error.message : 'Unable to cancel the reservation.',
      ),
  });

  const submitProfile = (event: FormEvent) => {
    event.preventDefault();
    setProfileMessage(null);
    updateMutation.mutate();
  };

  const submitPassword = (event: FormEvent) => {
    event.preventDefault();
    setPasswordMessage(null);
    passwordMutation.mutate();
  };

  const requestCancellation = (
    reservation: api.Reservation,
    journey: api.Reservation['journeys'][number],
  ) => {
    const confirmed = window.confirm(
      `Cancel only ${journey.from} to ${journey.to} on ${formatScheduleDateTime(journey.departs)}?\n\nAll seats for this scheduled journey will be released. Any separately scheduled return journey remains active. This action cannot be undone.`,
    );
    if (!confirmed) return;
    setCancellationMessage(null);
    cancelMutation.mutate({ reservationId: reservation.id, tripId: journey.tripId });
  };

  const reservations = reservationsQuery.data ?? [];
  const now = Date.now();
  const upcomingReservations = reservations.filter((reservation) =>
    reservation.journeys.some(
      (journey) => journey.status === 'confirmed' && new Date(journey.departs).getTime() > now,
    ),
  );
  const pastReservations = reservations.filter((reservation) =>
    !upcomingReservations.includes(reservation) &&
    reservation.journeys.some((journey) => journey.status === 'confirmed'),
  );
  const cancelledReservations = reservations.filter((reservation) =>
    reservation.journeys.every((journey) => journey.status === 'cancelled'),
  );

  return (
    <main className="max-w-4xl mx-auto px-4 py-8 space-y-7">
      <header>
        <h1 className="text-xl font-semibold text-slate-800">Passenger profile</h1>
        <p className="text-sm text-slate-500 mt-2">Manage personal details, password, and reservations.</p>
      </header>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <h2 className="font-medium text-slate-800">Personal details</h2>
        {profileQuery.isLoading ? <p className="text-sm text-slate-500">Loading profile…</p> : (
          <form onSubmit={submitProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="min-w-0">
                <label htmlFor="profile-first-name" className="block text-sm text-slate-600 mb-2">First name</label>
                <input id="profile-first-name" required maxLength={80} value={firstName} onChange={(event) => setFirstName(event.target.value)} className={fieldClass} />
              </div>
              <div className="min-w-0">
                <label htmlFor="profile-last-name" className="block text-sm text-slate-600 mb-2">Last name</label>
                <input id="profile-last-name" required maxLength={80} value={lastName} onChange={(event) => setLastName(event.target.value)} className={fieldClass} />
              </div>
              <div className="min-w-0">
                <label htmlFor="profile-email" className="block text-sm text-slate-600 mb-2">Verified email</label>
                <input id="profile-email" disabled value={profileQuery.data?.email ?? ''} className={`${fieldClass} bg-slate-100`} />
              </div>
              <div className="min-w-0">
                <label htmlFor="profile-phone" className="block text-sm text-slate-600 mb-2">Phone</label>
                <input id="profile-phone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className={fieldClass} />
              </div>
            </div>
            {profileMessage && <p className="text-sm text-slate-600">{profileMessage}</p>}
            <button type="submit" disabled={updateMutation.isPending} className="bg-rail-600 hover:bg-rail-500 disabled:opacity-50 text-white rounded-md px-4 py-2 text-sm font-medium">
              {updateMutation.isPending ? 'Updating…' : 'Update profile'}
            </button>
          </form>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <h2 className="font-medium text-slate-800">Change password</h2>
        <form onSubmit={submitPassword} className="space-y-4 max-w-lg">
          <div>
            <label htmlFor="current-password" className="block text-sm text-slate-600 mb-2">Current password</label>
            <input id="current-password" type="password" required maxLength={72} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="new-password" className="block text-sm text-slate-600 mb-2">New password</label>
            <input id="new-password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className={fieldClass} />
          </div>
          {passwordMessage && <p className="text-sm text-slate-600">{passwordMessage}</p>}
          <button type="submit" disabled={passwordMutation.isPending} className="bg-rail-600 hover:bg-rail-500 disabled:opacity-50 text-white rounded-md px-4 py-2 text-sm font-medium">
            {passwordMutation.isPending ? 'Changing…' : 'Change password'}
          </button>
        </form>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-6">
        <div>
          <h2 className="font-medium text-slate-800">Booking details</h2>
          <p className="text-sm text-slate-500 mt-1">
            Active, completed, and cancelled reservations are kept separate.
          </p>
        </div>

        {cancellationMessage && (
          <p className={cancelMutation.isError ? 'text-sm text-red-600' : 'text-sm text-slate-600'}>
            {cancellationMessage}
          </p>
        )}

        {reservationsQuery.isLoading ? (
          <p className="text-sm text-slate-500">Loading reservations…</p>
        ) : reservations.length === 0 ? (
          <p className="text-sm text-slate-500">No reservations yet.</p>
        ) : (
          <div className="space-y-7">
            <ReservationSection
              title="Upcoming bookings"
              emptyMessage="No upcoming bookings."
              reservations={upcomingReservations}
              onCancelJourney={requestCancellation}
              cancellingKey={
                cancelMutation.isPending && cancelMutation.variables
                  ? `${cancelMutation.variables.reservationId}:${cancelMutation.variables.tripId}`
                  : undefined
              }
            />
            <ReservationSection
              title="Past bookings"
              emptyMessage="No past bookings."
              reservations={pastReservations}
            />
            <ReservationSection
              title="Cancelled bookings"
              emptyMessage="No cancelled bookings."
              reservations={cancelledReservations}
            />
          </div>
        )}
      </section>
    </main>
  );
}

function ReservationSection({
  title,
  emptyMessage,
  reservations,
  onCancelJourney,
  cancellingKey,
}: {
  title: string;
  emptyMessage: string;
  reservations: api.Reservation[];
  onCancelJourney?: (
    reservation: api.Reservation,
    journey: api.Reservation['journeys'][number],
  ) => void;
  cancellingKey?: string;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-slate-700">{title}</h3>
        <span className="text-xs text-slate-500">{reservations.length}</span>
      </div>
      {reservations.length === 0 ? (
        <p className="text-sm text-slate-500">{emptyMessage}</p>
      ) : (
        <div className="space-y-4">
          {reservations.map((reservation) => (
            <ReservationCard
              key={reservation.id}
              reservation={reservation}
              onCancelJourney={onCancelJourney}
              cancellingKey={cancellingKey}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ReservationCard({
  reservation,
  onCancelJourney,
  cancellingKey,
}: {
  reservation: api.Reservation;
  onCancelJourney?: (
    reservation: api.Reservation,
    journey: api.Reservation['journeys'][number],
  ) => void;
  cancellingKey?: string;
}) {
  return (
    <article className="border border-slate-200 rounded-md p-4 space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm font-medium text-slate-800">Reservation {reservation.id}</p>
          <p className="text-xs text-slate-500">
            {reservation.passengerCount} passenger(s) · LKR {reservation.totalFare}
          </p>
          <p className="text-xs text-slate-500">
            Confirmation email: {emailDeliveryLabel(reservation)}
          </p>
          {reservation.cancelledAt && (
            <p className="text-xs text-slate-500">
              Cancelled {formatScheduleDateTime(reservation.cancelledAt)}
            </p>
          )}
        </div>
        <span
          className={
            reservation.status === 'cancelled'
              ? 'inline-flex self-start rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700'
              : reservation.status === 'partially_cancelled'
                ? 'inline-flex self-start rounded-full bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700'
                : onCancelJourney
                  ? 'inline-flex self-start rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700'
                  : 'inline-flex self-start rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600'
          }
        >
          {reservation.status === 'cancelled'
            ? 'Cancelled'
            : reservation.status === 'partially_cancelled'
              ? 'Partially cancelled'
              : onCancelJourney
                ? 'Upcoming'
                : 'Past'}
        </span>
      </div>

      {reservation.journeys.map((journey, index) => {
        const canCancel =
          Boolean(onCancelJourney) &&
          journey.status === 'confirmed' &&
          new Date(journey.departs).getTime() > Date.now();
        const cancelling = cancellingKey === `${reservation.id}:${journey.tripId}`;
        return (
          <div key={journey.tripId} className="text-sm text-slate-600 border-t border-slate-100 pt-3 space-y-2">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="font-medium text-slate-700">
                  {index === 0 ? 'Outbound' : 'Return'} · {journey.trainName}
                </p>
                <p>
                  {formatScheduleDateTime(journey.departs)} · {journey.from} to {journey.to}
                </p>
                <p>{classLabel(journey.travelClass)}</p>
              </div>
              <span
                className={
                  journey.status === 'cancelled'
                    ? 'inline-flex self-start rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700'
                    : 'inline-flex self-start rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700'
                }
              >
                {journey.status === 'cancelled' ? 'Cancelled' : 'Confirmed'}
              </span>
            </div>
            <div className="space-y-1">
              {journey.seats.map((seat) => (
                <p key={seat.bookingId} className="text-xs">
                  Seat {seat.coachNumber}-{seat.seatNumber} · Ticket{' '}
                  <span className="font-mono break-all">{seat.ticketCode}</span>
                </p>
              ))}
            </div>
            {journey.status === 'cancelled' && (
              <p className="text-xs text-red-700">
                {journey.cancellationSource === 'trip'
                  ? 'Cancelled because this scheduled train was cancelled. The ticket code remains the refund reference.'
                  : 'Cancelled by the passenger.'}
              </p>
            )}
            {canCancel && onCancelJourney && (
              <button
                type="button"
                disabled={cancelling}
                onClick={() => onCancelJourney(reservation, journey)}
                className="border border-red-300 text-red-700 hover:bg-red-50 rounded-md px-3 py-1.5 text-sm disabled:opacity-50"
              >
                {cancelling ? 'Cancelling…' : `Cancel ${index === 0 ? 'outbound' : 'return'} journey`}
              </button>
            )}
          </div>
        );
      })}
    </article>
  );
}


function formatScheduleDateTime(value: string) {
  return new Intl.DateTimeFormat('en-LK', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Colombo',
  }).format(new Date(value));
}

function classLabel(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)} class`;
}

function emailDeliveryLabel(reservation: api.Reservation): string {
  if (reservation.emailDelivery.status === 'accepted') {
    return reservation.emailDelivery.mode === 'capture'
      ? 'available in the local SMTP inbox'
      : 'accepted by the SMTP provider';
  }
  const labels: Record<api.Reservation['emailDelivery']['status'], string> = {
    not_requested: 'not requested',
    disabled: 'disabled in this environment',
    pending: 'waiting to send',
    retrying: 'retry scheduled',
    accepted: 'accepted by the SMTP provider',
    failed: 'delivery failed',
  };
  return labels[reservation.emailDelivery.status];
}
