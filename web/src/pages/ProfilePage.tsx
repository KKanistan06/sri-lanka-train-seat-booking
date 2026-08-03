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
    mutationFn: api.cancelReservation,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reservations'] }),
        queryClient.invalidateQueries({ queryKey: ['availability'] }),
      ]);
    },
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

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <h2 className="font-medium text-slate-800">Booking details</h2>
        {reservationsQuery.isLoading ? (
          <p className="text-sm text-slate-500">Loading reservations…</p>
        ) : reservationsQuery.data?.length === 0 ? (
          <p className="text-sm text-slate-500">No reservations yet.</p>
        ) : (
          <div className="space-y-4">
            {reservationsQuery.data?.map((reservation) => (
              <article key={reservation.id} className="border border-slate-200 rounded-md p-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-slate-800">Reservation {reservation.id}</p>
                    <p className="text-xs text-slate-500">{reservation.passengerCount} passenger(s) · LKR {reservation.totalFare}</p>
                    <p className="text-xs text-slate-500">
                      Confirmation email: {emailDeliveryLabel(reservation)}
                    </p>
                  </div>
                  <span className="text-sm capitalize">{reservation.status}</span>
                </div>
                {reservation.journeys.map((journey, index) => (
                  <div key={journey.tripId} className="text-sm text-slate-600 border-t border-slate-100 pt-3">
                    <p className="font-medium text-slate-700">{index === 0 ? 'Outbound' : 'Return'} · {journey.trainName}</p>
                    <p>{journey.departureDate}: {journey.from} to {journey.to}</p>
                    <p>{classLabel(journey.travelClass)} · Seats {journey.seats.map((seat) => `${seat.coachNumber}-${seat.seatNumber}`).join(', ')}</p>
                  </div>
                ))}
                {reservation.status === 'confirmed' && (
                  <button type="button" disabled={cancelMutation.isPending} onClick={() => { if (window.confirm('Cancel this complete reservation?')) cancelMutation.mutate(reservation.id); }} className="border border-red-300 text-red-700 rounded-md px-3 py-1 text-sm">
                    Cancel reservation
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
        {cancelMutation.isError && <p className="text-sm text-red-600">Unable to cancel the reservation.</p>}
      </section>
    </main>
  );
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
