import { FormEvent, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { resendVerification } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import { Notice } from '../components/Feedback';

const fieldClass = 'w-full min-w-0 border border-slate-300 rounded-md px-3 py-2 text-sm';

function acceptedMessage(email: string): string {
  return `A verification code was sent for ${email}. Check your configured email inbox.`;
}

export function RegisterPage() {
  const { requestRegistration, verifyEmail } = useAuth();
  const [, navigate] = useLocation();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [verificationPending, setVerificationPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const requestCode = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const pending = await requestRegistration({
        firstName,
        lastName,
        email,
        phone: phone || undefined,
        password,
      });
      setEmail(pending.email);
      setVerificationPending(true);
      setMessage(acceptedMessage(pending.email));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to start registration');
    } finally {
      setSubmitting(false);
    }
  };

  const completeRegistration = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await verifyEmail(email, otp);
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto my-12 bg-white border border-slate-200 rounded-lg p-6">
      <h1 className="text-lg font-semibold mb-5">Create passenger account</h1>
      {!verificationPending ? (
        <form onSubmit={requestCode} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="min-w-0">
              <label htmlFor="first-name" className="block text-sm text-slate-600 mb-1">
                First name
              </label>
              <input
                id="first-name"
                required
                maxLength={80}
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
                className={fieldClass}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="last-name" className="block text-sm text-slate-600 mb-1">
                Last name
              </label>
              <input
                id="last-name"
                required
                maxLength={80}
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
                className={fieldClass}
              />
            </div>
          </div>
          <div>
            <label htmlFor="register-email" className="block text-sm text-slate-600 mb-1">
              Email
            </label>
            <input
              id="register-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="phone" className="block text-sm text-slate-600 mb-1">
              Phone (optional)
            </label>
            <input
              id="phone"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="register-password" className="block text-sm text-slate-600 mb-1">
              Password
            </label>
            <input
              id="register-password"
              type="password"
              required
              minLength={12}
              maxLength={72}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={fieldClass}
            />
            <p className="text-xs text-slate-400 mt-1">Use 12 to 72 characters.</p>
          </div>
          {error && (
            <Notice tone="error" title="Registration could not continue" onDismiss={() => setError(null)}>
              {error}
            </Notice>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-rail-600 hover:bg-rail-500 disabled:opacity-60 text-white rounded-md py-2 text-sm font-medium"
          >
            {submitting ? 'Sending code…' : 'Send verification code'}
          </button>
        </form>
      ) : (
        <form onSubmit={completeRegistration} className="space-y-4">
          {message && (
            <Notice tone="success" title="Verification code sent" onDismiss={() => setMessage(null)}>
              {message}
            </Notice>
          )}
          <div>
            <label htmlFor="otp" className="block text-sm text-slate-600 mb-1">
              Verification code
            </label>
            <input
              id="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              pattern="[0-9]{6}"
              maxLength={6}
              value={otp}
              onChange={(event) => setOtp(event.target.value.replace(/\D/g, ''))}
              className={fieldClass}
            />
          </div>
          {error && (
            <Notice tone="error" title="Verification failed" onDismiss={() => setError(null)}>
              {error}
            </Notice>
          )}
          <button
            type="submit"
            disabled={submitting || otp.length !== 6}
            className="w-full bg-rail-600 hover:bg-rail-500 disabled:opacity-60 text-white rounded-md py-2 text-sm font-medium"
          >
            {submitting ? 'Verifying…' : 'Verify and create account'}
          </button>
          <button
            type="button"
            disabled={submitting}
            className="w-full border border-slate-300 rounded-md py-2 text-sm"
            onClick={async () => {
              setError(null);
              setSubmitting(true);
              try {
                const pending = await resendVerification(email);
                setMessage(acceptedMessage(email));
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'Unable to resend code');
              } finally {
                setSubmitting(false);
              }
            }}
          >
            {submitting ? 'Sending…' : 'Resend code'}
          </button>
        </form>
      )}
      <p className="text-xs text-slate-500 mt-4">
        Already have an account?{' '}
        <Link to="/login" className="text-rail-600 underline">
          Log in
        </Link>
      </p>
    </div>
  );
}