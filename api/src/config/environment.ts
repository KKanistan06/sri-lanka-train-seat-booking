const MIN_SECRET_LENGTH = 32;

function booleanValue(config: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = String(config[key] ?? fallback).trim().toLowerCase();
  if (value !== 'true' && value !== 'false') {
    throw new Error(`${key} must be either true or false`);
  }
  return value === 'true';
}

function required(config: Record<string, unknown>, key: string): string {
  const value = String(config[key] ?? '').trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

/** Fail fast on unsafe or incomplete production configuration. */
export function validateEnvironment(config: Record<string, unknown>) {
  const nodeEnv = String(config.NODE_ENV ?? 'development');
  const databaseUrl = required(config, 'DATABASE_URL');
  const accessSecret = required(config, 'JWT_ACCESS_SECRET');
  const refreshSecret = required(config, 'JWT_REFRESH_SECRET');
  const otpPepper = required(config, 'OTP_PEPPER');
  const configuredTicketSecret = String(config.TICKET_SIGNING_SECRET ?? '').trim();
  const ticketSigningSecret = configuredTicketSecret || otpPepper;

  if (accessSecret.length < MIN_SECRET_LENGTH || refreshSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(`JWT secrets must each contain at least ${MIN_SECRET_LENGTH} characters`);
  }
  if (accessSecret === refreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
  }
  if (otpPepper.length < MIN_SECRET_LENGTH) {
    throw new Error(`OTP_PEPPER must contain at least ${MIN_SECRET_LENGTH} characters`);
  }
  if (otpPepper === accessSecret || otpPepper === refreshSecret) {
    throw new Error('OTP_PEPPER must be different from both JWT secrets');
  }
  if (configuredTicketSecret && configuredTicketSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(`TICKET_SIGNING_SECRET must contain at least ${MIN_SECRET_LENGTH} characters`);
  }

  for (const key of ['JWT_ACCESS_EXPIRES', 'JWT_REFRESH_EXPIRES']) {
    const value = String(config[key] ?? (key === 'JWT_ACCESS_EXPIRES' ? '15m' : '7d'));
    if (!/^[1-9]\d*[smhd]$/.test(value)) {
      throw new Error(`${key} must use a positive duration such as 15m or 7d`);
    }
  }

  const corsOrigin = String(config.CORS_ORIGIN ?? 'http://localhost:5173').trim();
  if (!corsOrigin) throw new Error('CORS_ORIGIN must contain at least one allowed origin');
  const origins = corsOrigin.split(',').map((origin) => origin.trim());
  if (origins.some((origin) => origin === '*' || !/^https?:\/\//.test(origin))) {
    throw new Error('CORS_ORIGIN must contain explicit HTTP(S) origins and cannot use a wildcard');
  }

  const poolMax = Number(config.DB_POOL_MAX ?? 10);
  if (!Number.isInteger(poolMax) || poolMax < 1 || poolMax > 100) {
    throw new Error('DB_POOL_MAX must be an integer from 1 to 100');
  }

  const emailDeliveryEnabled = booleanValue(config, 'EMAIL_DELIVERY_ENABLED', false);
  const emailDeliveryMode = String(config.EMAIL_DELIVERY_MODE ?? 'capture').trim();
  if (!['capture', 'smtp'].includes(emailDeliveryMode)) {
    throw new Error('EMAIL_DELIVERY_MODE must be either capture or smtp');
  }
  const smtpVerifyOnStartup = booleanValue(config, 'SMTP_VERIFY_ON_STARTUP', true);
  const smtpSecure = booleanValue(config, 'SMTP_SECURE', false);
  const smtpRequireTls = booleanValue(config, 'SMTP_REQUIRE_TLS', nodeEnv === 'production');
  const seedAdminAccount = booleanValue(config, 'SEED_ADMIN_ACCOUNT', false);

  if (emailDeliveryEnabled) {
    const smtpHost = required(config, 'SMTP_HOST');
    const smtpFrom = required(config, 'SMTP_FROM');
    if (/\r|\n/.test(`${smtpHost}${smtpFrom}`)) {
      throw new Error('SMTP_HOST and SMTP_FROM cannot contain line breaks');
    }
    if (!/^.+<[^<>\s]+@[^<>\s]+>$|^[^<>\s]+@[^<>\s]+$/.test(smtpFrom)) {
      throw new Error('SMTP_FROM must be an email address or a name followed by an email address');
    }

    const smtpPort = Number(config.SMTP_PORT ?? 587);
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65_535) {
      throw new Error('SMTP_PORT must be an integer from 1 to 65535');
    }

    const smtpUser = String(config.SMTP_USER ?? '').trim();
    const smtpPassword = String(config.SMTP_PASSWORD ?? '');
    if (Boolean(smtpUser) !== Boolean(smtpPassword)) {
      throw new Error('SMTP_USER and SMTP_PASSWORD must either both be set or both be omitted');
    }
  }

  if (nodeEnv === 'production') {
    if (!config.CORS_ORIGIN) {
      throw new Error('CORS_ORIGIN must be explicitly configured in production');
    }
    if (/replace_with|change_me|development/i.test(`${accessSecret} ${refreshSecret} ${otpPepper} ${ticketSigningSecret}`)) {
      throw new Error('Placeholder authentication secrets are not permitted in production');
    }
    if (seedAdminAccount) {
      throw new Error('SEED_ADMIN_ACCOUNT must be false in production');
    }
    if (!emailDeliveryEnabled) {
      throw new Error('EMAIL_DELIVERY_ENABLED must be true in production');
    }
    if (emailDeliveryMode !== 'smtp') {
      throw new Error('EMAIL_DELIVERY_MODE must be smtp in production');
    }
    if (!smtpVerifyOnStartup) {
      throw new Error('SMTP_VERIFY_ON_STARTUP must be true in production');
    }
    const smtpFrom = required(config, 'SMTP_FROM');
    if (/\.local(?:>|$)/i.test(smtpFrom)) {
      throw new Error('SMTP_FROM cannot use a .local domain in production');
    }
    if (!smtpSecure && !smtpRequireTls) {
      throw new Error('Production SMTP must use implicit TLS or require STARTTLS');
    }
  }

  return {
    ...config,
    NODE_ENV: nodeEnv,
    DATABASE_URL: databaseUrl,
    JWT_ACCESS_SECRET: accessSecret,
    JWT_REFRESH_SECRET: refreshSecret,
    OTP_PEPPER: otpPepper,
    TICKET_SIGNING_SECRET: ticketSigningSecret,
    CORS_ORIGIN: corsOrigin,
    DB_POOL_MAX: String(poolMax),
    EMAIL_DELIVERY_ENABLED: String(emailDeliveryEnabled),
    EMAIL_DELIVERY_MODE: emailDeliveryMode,
    SMTP_VERIFY_ON_STARTUP: String(smtpVerifyOnStartup),
    SMTP_SECURE: String(smtpSecure),
    SMTP_REQUIRE_TLS: String(smtpRequireTls),
    SEED_ADMIN_ACCOUNT: String(seedAdminAccount),
  };
}
