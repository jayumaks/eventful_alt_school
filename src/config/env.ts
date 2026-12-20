import 'dotenv/config';

const bool = (v: string | undefined, d: boolean) => (v === undefined ? d : v === 'true');
const num = (v: string | undefined, d: number) => (v ? Number(v) : d);

/** Central, typed access to environment configuration. */
export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isTest: process.env.NODE_ENV === 'test',
  port: num(process.env.PORT, 3000),
  appUrl: (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  dbType: (process.env.DB_TYPE ?? 'sqlite') as 'sqlite' | 'postgres',
  sqlitePath: process.env.SQLITE_PATH ?? 'eventful.sqlite',
  databaseUrl: process.env.DATABASE_URL,
  redisUrl: process.env.REDIS_URL || undefined,
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  qrSecret: process.env.QR_SECRET ?? 'dev-qr-secret',
  paystackSecret: process.env.PAYSTACK_SECRET_KEY ?? '',
  paystackBaseUrl: process.env.PAYSTACK_BASE_URL ?? 'https://api.paystack.co',
  smtp: {
    host: process.env.SMTP_HOST || undefined,
    port: num(process.env.SMTP_PORT, 587),
    user: process.env.SMTP_USER || undefined,
    pass: process.env.SMTP_PASS || undefined,
    from: process.env.MAIL_FROM ?? 'Eventful <no-reply@eventful.app>',
  },
  rateLimit: {
    windowMs: num(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    max: num(process.env.RATE_LIMIT_MAX, 300),
    authMax: num(process.env.AUTH_RATE_LIMIT_MAX, 20),
  },
  enableScheduler: bool(process.env.ENABLE_SCHEDULER, true),
};

if (env.nodeEnv === 'production' && (env.jwtSecret === 'dev-secret' || env.qrSecret === 'dev-qr-secret')) {
  throw new Error('JWT_SECRET and QR_SECRET must be set in production');
}
