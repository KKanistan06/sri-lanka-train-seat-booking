import { Navigate, Route, Routes } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { SearchPage } from './pages/SearchPage';
import { MyBookingsPage } from './pages/MyBookingsPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { useAuth } from './hooks/useAuth';

function SessionLoading() {
  return <p className="max-w-5xl mx-auto px-4 py-10 text-sm text-slate-500">Checking session…</p>;
}

function PassengerOnly({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'passenger') return <Navigate to="/admin" replace />;
  return children;
}

function AdminOnly({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'admin') return <Navigate to="/" replace />;
  return children;
}

function GuestOnly({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (user) return <Navigate to={user.role === 'admin' ? '/admin' : '/'} replace />;
  return children;
}

function Home() {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (user?.role === 'admin') return <Navigate to="/admin" replace />;
  return <SearchPage />;
}

function Fallback() {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  return <Navigate to={user?.role === 'admin' ? '/admin' : '/'} replace />;
}

export function App() {
  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route
          path="/login"
          element={
            <GuestOnly>
              <LoginPage />
            </GuestOnly>
          }
        />
        <Route
          path="/register"
          element={
            <GuestOnly>
              <RegisterPage />
            </GuestOnly>
          }
        />
        <Route
          path="/my-bookings"
          element={
            <PassengerOnly>
              <MyBookingsPage />
            </PassengerOnly>
          }
        />
        <Route
          path="/admin"
          element={
            <AdminOnly>
              <AdminDashboardPage />
            </AdminOnly>
          }
        />
        <Route path="*" element={<Fallback />} />
      </Routes>
    </div>
  );
}
