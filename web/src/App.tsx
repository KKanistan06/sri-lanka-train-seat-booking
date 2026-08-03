import { Redirect, Route, Switch } from 'wouter';
import { Navbar } from './components/Navbar';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { SearchPage } from './pages/SearchPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { ProfilePage } from './pages/ProfilePage';
import { useAuth } from './hooks/useAuth';

function SessionLoading() {
  return <p className="max-w-5xl mx-auto px-4 py-10 text-sm text-slate-500">Checking session…</p>;
}

function PassengerOnly({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (!user) return <Redirect to="/login" replace />;
  if (user.role !== 'passenger') return <Redirect to="/admin" replace />;
  return children;
}

function AdminOnly({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (!user) return <Redirect to="/login" replace />;
  if (user.role !== 'admin') return <Redirect to="/" replace />;
  return children;
}

function GuestOnly({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (user) return <Redirect to={user.role === 'admin' ? '/admin' : '/'} replace />;
  return children;
}

function Home() {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (user?.role === 'admin') return <Redirect to="/admin" replace />;
  return <SearchPage />;
}

function Fallback() {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  return <Redirect to={user?.role === 'admin' ? '/admin' : '/'} replace />;
}

export function App() {
  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />
      <Switch>
        <Route path="/">
          <Home />
        </Route>
        <Route path="/login">
          <GuestOnly>
            <LoginPage />
          </GuestOnly>
        </Route>
        <Route path="/register">
          <GuestOnly>
            <RegisterPage />
          </GuestOnly>
        </Route>
        <Route path="/profile">
          <PassengerOnly>
            <ProfilePage />
          </PassengerOnly>
        </Route>
        <Route path="/my-bookings">
          <PassengerOnly>
            <Redirect to="/profile" replace />
          </PassengerOnly>
        </Route>
        <Route path="/admin">
          <AdminOnly>
            <AdminDashboardPage />
          </AdminOnly>
        </Route>
        <Route>
          <Fallback />
        </Route>
      </Switch>
    </div>
  );
}
