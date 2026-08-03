import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

export function Navbar() {
  const { user, loading, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <nav className="bg-rail-700 text-white">
      <div className="max-w-5xl mx-auto px-4 py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link to={user?.role === 'admin' ? '/admin' : '/'} className="font-semibold tracking-tight">
          Sri Lanka Rail Seat Booking
        </Link>

        {!loading && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            {user?.role === 'admin' ? (
              <Link to="/admin" className="hover:text-rail-100">
                Admin dashboard
              </Link>
            ) : (
              <>
                <Link to="/" className="hover:text-rail-100">
                  Search
                </Link>
                {user?.role === 'passenger' && (
                  <Link to="/my-bookings" className="hover:text-rail-100">
                    My bookings
                  </Link>
                )}
              </>
            )}

            {user ? (
              <>
                <span className="text-rail-100 break-all">{user.email}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await logout();
                    navigate('/login');
                  }}
                  className="bg-rail-600 hover:bg-rail-500 px-3 py-1 rounded-md"
                >
                  Log out
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className="hover:text-rail-100">
                  Log in
                </Link>
                <Link to="/register" className="bg-rail-600 hover:bg-rail-500 px-3 py-1 rounded-md">
                  Register
                </Link>
              </>
            )}
          </div>
        )}
      </div>
    </nav>
  );
}
