import { validateEnvironment } from '../src/config/environment';

const base = {
  DATABASE_URL: 'postgres://booking:password@postgres:5432/booking',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  OTP_PEPPER: 'c'.repeat(32),
  CORS_ORIGIN: 'https://booking.example.com',
};

describe('email environment validation', () => {
  it('rejects production capture mode because it cannot reach passenger inboxes', () => {
    expect(() =>
      validateEnvironment({
        ...base,
        NODE_ENV: 'production',
        EMAIL_DELIVERY_ENABLED: 'true',
        EMAIL_DELIVERY_MODE: 'capture',
        SMTP_VERIFY_ON_STARTUP: 'true',
        SMTP_HOST: 'mailpit',
        SMTP_PORT: '1025',
        SMTP_FROM: 'no-reply@railway.local',
      }),
    ).toThrow('EMAIL_DELIVERY_MODE must be smtp in production');
  });

  it('accepts TLS-protected live SMTP production configuration', () => {
    expect(
      validateEnvironment({
        ...base,
        NODE_ENV: 'production',
        EMAIL_DELIVERY_ENABLED: 'true',
        EMAIL_DELIVERY_MODE: 'smtp',
        SMTP_VERIFY_ON_STARTUP: 'true',
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_SECURE: 'false',
        SMTP_REQUIRE_TLS: 'true',
        SMTP_USER: 'sender@example.com',
        SMTP_PASSWORD: 'provider-secret',
        SMTP_FROM: 'Sri Lanka Rail Booking <sender@example.com>',
      }).EMAIL_DELIVERY_MODE,
    ).toBe('smtp');
  });

  it('rejects incomplete SMTP credentials', () => {
    expect(() =>
      validateEnvironment({
        ...base,
        EMAIL_DELIVERY_ENABLED: 'true',
        EMAIL_DELIVERY_MODE: 'smtp',
        SMTP_HOST: 'smtp.example.com',
        SMTP_FROM: 'sender@example.com',
        SMTP_USER: 'sender@example.com',
      }),
    ).toThrow('SMTP_USER and SMTP_PASSWORD must either both be set or both be omitted');
  });

  it('rejects local administrator provisioning in production', () => {
    expect(() =>
      validateEnvironment({
        ...base,
        NODE_ENV: 'production',
        EMAIL_DELIVERY_ENABLED: 'true',
        EMAIL_DELIVERY_MODE: 'smtp',
        SMTP_VERIFY_ON_STARTUP: 'true',
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_REQUIRE_TLS: 'true',
        SMTP_FROM: 'sender@example.com',
        SEED_ADMIN_ACCOUNT: 'true',
      }),
    ).toThrow('SEED_ADMIN_ACCOUNT must be false in production');
  });
});
