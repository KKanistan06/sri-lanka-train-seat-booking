import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as api from '../api/booking';

export function MyBookingsPage() {
  const queryClient = useQueryClient();
  const bookingsQuery = useQuery({ queryKey: ['my-bookings'], queryFn: api.listMyBookings });

  const cancelMutation = useMutation({
    mutationFn: (bookingId: string) => api.cancelBooking(bookingId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['my-bookings'] }),
  });

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <h1 className="text-xl font-semibold text-slate-800 mb-6">My bookings</h1>

      {bookingsQuery.isLoading && <p className="text-sm text-slate-500">Loading…</p>}

      {bookingsQuery.data?.length === 0 && (
        <p className="text-sm text-slate-500">No bookings yet — go search a trip to book a seat.</p>
      )}

      <div className="space-y-3">
        {bookingsQuery.data?.map((b) => (
          <div
            key={b.id}
            className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <p className="font-medium text-slate-800">
                {b.originName} &rarr; {b.destinationName}
              </p>
              <p className="text-sm text-slate-500">
                {b.departureDate} · Coach {b.coachNumber}, Seat {b.seatNumber} · LKR {b.fare}
              </p>
              <p
                className={
                  b.status === 'confirmed'
                    ? 'text-xs text-rail-600 mt-1'
                    : 'text-xs text-slate-400 mt-1'
                }
              >
                {b.status === 'confirmed' ? 'Confirmed' : 'Cancelled'}
              </p>
            </div>
            {b.status === 'confirmed' && (
              <button
                onClick={() => cancelMutation.mutate(b.id)}
                disabled={cancelMutation.isPending}
                className="text-sm text-red-600 border border-red-200 hover:bg-red-50 rounded-md px-3 py-1.5 disabled:opacity-50"
              >
                Cancel
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
