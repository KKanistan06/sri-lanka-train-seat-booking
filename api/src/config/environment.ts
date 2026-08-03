const MIN_SECRET_LENGTH = 32;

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

  if (accessSecret.length < MIN_SECRET_LENGTH || refreshSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(`JWT secrets must each contain at least ${MIN_SECRET_LENGTH} characters`);
  }
  if (accessSecret === refreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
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

  if (nodeEnv === 'production') {
    if (!config.CORS_ORIGIN) {
      throw new Error('CORS_ORIGIN must be explicitly configured in production');
    }
    if (/replace_with|change_me|development/i.test(`${accessSecret} ${refreshSecret}`)) {
      throw new Error('Placeholder JWT secrets are not permitted in production');
    }
    if (String(config.SEED_DEMO_USERS ?? 'false') === 'true') {
      throw new Error('SEED_DEMO_USERS must be false in production');
    }
  }

  return {
    ...config,
    NODE_ENV: nodeEnv,
    DATABASE_URL: databaseUrl,
    JWT_ACCESS_SECRET: accessSecret,
    JWT_REFRESH_SECRET: refreshSecret,
    CORS_ORIGIN: corsOrigin,
  };
}
