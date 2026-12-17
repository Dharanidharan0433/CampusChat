import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

// Load root .env if present (safe no-op in production where env vars are injected)
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_DOMAIN: z.string().optional().default(''),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),

  REQUIRE_EMAIL_VERIFICATION: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  SERVE_WEB_DIST: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 chars'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 chars'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(14),
  PLATFORM_ADMIN_BOOTSTRAP_TOKEN: z.string().optional().default(''),
  PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT: z.string().optional().default(''),

  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(15728640),
  S3_BUCKET: z.string().optional().default(''),
  S3_REGION: z.string().optional().default('auto'),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  S3_PUBLIC_BASE_URL: z.string().optional().default(''),

  EMAIL_DRIVER: z.enum(['console', 'smtp', 'resend', 'brevo']).default('console'),
  EMAIL_FROM: z.string().default('noreply@campuschat.example'),
  RESEND_API_KEY: z.string().optional().default(''),
  BREVO_API_KEY: z.string().optional().default(''),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),

  SMS_DRIVER: z.enum(['disabled', 'console', 'msg91', 'twilio', 'webhook', 'firebase']).default('console'),
  SMS_OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  MSG91_AUTH_KEY: z.string().optional().default(''),
  MSG91_TEMPLATE_ID: z.string().optional().default(''),
  MSG91_SENDER_ID: z.string().optional().default(''),
  TWILIO_ACCOUNT_SID: z.string().optional().default(''),
  TWILIO_AUTH_TOKEN: z.string().optional().default(''),
  TWILIO_FROM_NUMBER: z.string().optional().default(''),
  SMS_WEBHOOK_URL: z.string().optional().default(''),
  SMS_WEBHOOK_SECRET: z.string().optional().default(''),
  FIREBASE_PROJECT_ID: z.string().optional().default(''),
  HIBP_RANGE_API_URL: z.string().optional().default(''),
  PASSWORD_BREACH_CHECK_ONLINE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment variables');
}

const raw = parsed.data;

if (raw.NODE_ENV === 'production') {
  if (raw.JWT_ACCESS_SECRET.includes('replace-with') || raw.JWT_ACCESS_SECRET.length < 32) {
    throw new Error('Production JWT_ACCESS_SECRET must be a strong 32+ character secret');
  }
  if (raw.JWT_REFRESH_SECRET.includes('replace-with') || raw.JWT_REFRESH_SECRET.length < 32) {
    throw new Error('Production JWT_REFRESH_SECRET must be a strong 32+ character secret');
  }
  if (!raw.COOKIE_SECURE) {
    throw new Error('Production COOKIE_SECURE must be true for HTTPS cookies');
  }
  const prodOrigins = raw.APP_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
  if (
    prodOrigins.length === 0 ||
    prodOrigins.some((o) => !o.startsWith('https://') || o.includes('localhost') || o.includes('127.0.0.1'))
  ) {
    throw new Error('Production APP_ORIGIN must specify non-localhost https:// origin(s)');
  }
  if (raw.EMAIL_DRIVER === 'console') {
    throw new Error('Production EMAIL_DRIVER cannot be console; configure resend or smtp');
  }
  if (raw.EMAIL_DRIVER === 'resend') {
    if (!raw.RESEND_API_KEY) {
      throw new Error('Production EMAIL_DRIVER=resend requires RESEND_API_KEY');
    }
    if (!raw.EMAIL_FROM || raw.EMAIL_FROM.includes('.example') || raw.EMAIL_FROM.endsWith('@resend.dev')) {
      throw new Error('Production EMAIL_DRIVER=resend requires a verified custom domain EMAIL_FROM');
    }
  }
  if (raw.EMAIL_DRIVER === 'brevo') {
    if (!raw.BREVO_API_KEY) {
      throw new Error('Production EMAIL_DRIVER=brevo requires BREVO_API_KEY');
    }
    if (!raw.EMAIL_FROM || raw.EMAIL_FROM.includes('.example')) {
      throw new Error('Production EMAIL_DRIVER=brevo requires a verified sender EMAIL_FROM');
    }
  }
  if (raw.EMAIL_DRIVER === 'smtp' && (!raw.SMTP_HOST || !raw.SMTP_USER || !raw.SMTP_PASS)) {
    throw new Error('Production EMAIL_DRIVER=smtp requires SMTP_HOST, SMTP_USER, and SMTP_PASS');
  }
  if (raw.STORAGE_DRIVER === 's3' && (!raw.S3_BUCKET || !raw.S3_ACCESS_KEY_ID || !raw.S3_SECRET_ACCESS_KEY)) {
    throw new Error('Production STORAGE_DRIVER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY');
  }
  if (raw.SMS_DRIVER === 'console') {
    throw new Error('Production SMS_DRIVER cannot be console; configure disabled, msg91, twilio, webhook, or firebase');
  }
}

export const env = {
  ...raw,
  REQUIRE_EMAIL_VERIFICATION: raw.REQUIRE_EMAIL_VERIFICATION ?? true,
  SERVE_WEB_DIST: raw.SERVE_WEB_DIST ?? raw.NODE_ENV === 'production',
};

export const allowedOrigins = env.APP_ORIGIN.split(',')
  .map((o) => o.trim())
  .filter(Boolean);
