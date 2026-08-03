import { SeatAvailability } from '../api/booking';

interface Props {
  seats: SeatAvailability[];
  selectedSeatIds: number[];
  requiredSelection: number;
  onChange: (seatIds: number[]) => void;
  bookingInFlight: boolean;
}

/**
 * Groups seats by coach and renders each as a small grid, colored by
 * availability for the currently searched leg. Unavailable seats are still
 * shown (not hidden) -- they overlap the currently selected leg. Showing
 * that state reinforces the segment-booking model for a user
 * unfamiliar with it, rather than making it look like the seat simply
 * doesn't exist. See README.md, "Segment-aware seat selection".
 */
export function SeatGrid({
  seats,
  selectedSeatIds,
  requiredSelection,
  onChange,
  bookingInFlight,
}: Props) {
  const byCoach = new Map<string, SeatAvailability[]>();
  for (const seat of seats) {
    const list = byCoach.get(seat.coachNumber) ?? [];
    list.push(seat);
    byCoach.set(seat.coachNumber, list);
  }

  return (
    <div className="space-y-6">
      <p aria-live="polite" className="text-sm text-slate-600">
        Selected {selectedSeatIds.length} of {requiredSelection} seats
      </p>
      {Array.from(byCoach.entries()).map(([coachNumber, coachSeats]) => (
        <div key={coachNumber}>
          <h3 className="text-sm font-medium text-slate-500 mb-2">Coach {coachNumber}</h3>
          <div className="grid grid-cols-6 sm:grid-cols-8 gap-2">
            {coachSeats.map((seat) => {
              const isSelected = selectedSeatIds.includes(seat.seatId);
              const base =
                'aspect-square rounded-md text-xs font-medium flex items-center justify-center border transition-colors';

              let classes = base;
              if (!seat.available) {
                classes += ' bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed';
              } else if (isSelected) {
                classes += ' bg-rail-600 text-white border-rail-700';
              } else {
                classes += ' bg-white text-rail-700 border-rail-200 hover:bg-rail-50 cursor-pointer';
              }

              return (
                <button
                  key={seat.seatId}
                  type="button"
                  disabled={!seat.available || bookingInFlight}
                  aria-pressed={isSelected}
                  aria-label={`Coach ${coachNumber}, seat ${seat.seatNumber}: ${
                    seat.available ? (isSelected ? 'selected' : 'available') : 'unavailable for this segment'
                  }`}
                  onClick={() => {
                    if (isSelected) {
                      onChange(selectedSeatIds.filter((seatId) => seatId !== seat.seatId));
                    } else if (selectedSeatIds.length < requiredSelection) {
                      onChange([...selectedSeatIds, seat.seatId]);
                    }
                  }}
                  className={classes}
                  title={
                    seat.available
                      ? `Seat ${seat.seatNumber} — available for this leg`
                      : `Seat ${seat.seatNumber} — already booked for an overlapping leg`
                  }
                >
                  {bookingInFlight && isSelected ? '…' : seat.seatNumber}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      <div className="flex items-center gap-4 text-xs text-slate-500 pt-2">
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded bg-white border border-rail-200" />
          Available
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded bg-rail-600" />
          Selected
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded bg-slate-100 border border-slate-200" />
          Booked for this leg
        </span>
      </div>
    </div>
  );
}
