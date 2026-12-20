import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { ServiceUnavailableError, UnauthorizedError } from './errors.js';

export interface SmsDispatchPayload {
  phoneNumber: string;
  code: string;
  purpose: string;
  ttlSeconds: number;
}

const recentTestOtps = new Map<string, string>();
let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

/** Generate cryptographically uniform 6-digit OTP code. */
export function generateOtpCode(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

/** Hash OTP scoped to phone number and purpose so codes cannot be replayed across contexts. */
export function hashOtpCode(phoneNumber: string, purpose: string, code: string): string {
  return crypto
    .createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(`${phoneNumber}:${purpose}:${code}`)
    .digest('hex');
}

export function getLastTestOtp(phoneNumber: string): string | undefined {
  if (env.NODE_ENV !== 'test') return undefined;
  return recentTestOtps.get(phoneNumber);
}

/** Dispatch real SMS OTP via configured provider; blocks console fallback in production. */
export async function sendSmsOtp(payload: SmsDispatchPayload): Promise<{ provider: string }> {
  const driver = process.env.SMS_DRIVER || env.SMS_DRIVER;

  if (driver === 'disabled') {
    throw new ServiceUnavailableError(
      'Phone SMS OTP is not configured for this environment yet',
      'PHONE_OTP_UNAVAILABLE',
    );
  }

  if (driver === 'console') {
    if (env.NODE_ENV === 'production') {
      throw new ServiceUnavailableError(
        'Console SMS driver is strictly prohibited in production',
        'PHONE_OTP_UNAVAILABLE',
      );
    }
    if (env.NODE_ENV === 'test') {
      recentTestOtps.set(payload.phoneNumber, payload.code);
    }
    console.info(
      `[CampusChat DEV SMS] To=${payload.phoneNumber} Purpose=${payload.purpose} Code=${payload.code} (expires in ${payload.ttlSeconds}s)`,
    );
    return { provider: 'console' };
  }

  if (driver === 'msg91') {
    if (!env.MSG91_AUTH_KEY || !env.MSG91_TEMPLATE_ID) {
      throw new ServiceUnavailableError('MSG91 credentials are incomplete', 'PHONE_OTP_UNAVAILABLE');
    }
    const mobile = payload.phoneNumber.replace(/^\+/, '');
    const res = await fetch('https://control.msg91.com/api/v5/otp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        authkey: env.MSG91_AUTH_KEY,
      },
      body: JSON.stringify({
        template_id: env.MSG91_TEMPLATE_ID,
        mobile,
        otp: payload.code,
        ...(env.MSG91_SENDER_ID ? { sender: env.MSG91_SENDER_ID } : {}),
        otp_expiry: Math.max(1, Math.round(payload.ttlSeconds / 60)),
      }),
    });
    if (!res.ok) {
      throw new ServiceUnavailableError('SMS gateway delivery failed', 'SMS_DELIVERY_FAILED');
    }
    return { provider: 'msg91' };
  }

  if (driver === 'twilio') {
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM_NUMBER) {
      throw new ServiceUnavailableError('Twilio SMS credentials are incomplete', 'PHONE_OTP_UNAVAILABLE');
    }
    const form = new URLSearchParams({
      To: payload.phoneNumber,
      From: env.TWILIO_FROM_NUMBER,
      Body: `Your CampusChat verification code is ${payload.code}. Expires in ${Math.round(payload.ttlSeconds / 60)} minutes.`,
    });
    const authHeader = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      },
    );
    if (!res.ok) {
      throw new ServiceUnavailableError('Twilio SMS delivery failed', 'SMS_DELIVERY_FAILED');
    }
    return { provider: 'twilio' };
  }

  if (driver === 'webhook') {
    const webhookUrl = process.env.SMS_WEBHOOK_URL || env.SMS_WEBHOOK_URL;
    if (!webhookUrl) {
      throw new ServiceUnavailableError('SMS_WEBHOOK_URL is not configured', 'PHONE_OTP_UNAVAILABLE');
    }
    const body = JSON.stringify({
      phoneNumber: payload.phoneNumber,
      code: payload.code,
      purpose: payload.purpose,
      ttlSeconds: payload.ttlSeconds,
      sentAt: new Date().toISOString(),
    });
    const signature = crypto
      .createHmac('sha256', env.SMS_WEBHOOK_SECRET || env.JWT_ACCESS_SECRET)
      .update(body)
      .digest('hex');

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CampusChat-Signature': signature,
      },
      body,
    });
    if (!res.ok) {
      throw new ServiceUnavailableError('Webhook SMS gateway rejected request', 'SMS_DELIVERY_FAILED');
    }
    return { provider: 'webhook' };
  }

  throw new ServiceUnavailableError(
    'Selected SMS driver requires client-verified Firebase Phone ID tokens',
    'USE_FIREBASE_PHONE_FLOW',
  );
}

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedGoogleCerts && cachedGoogleCerts.expiresAt > now) {
    return cachedGoogleCerts.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
  );
  if (!res.ok) {
    throw new UnauthorizedError('Failed to fetch Firebase verification certificates');
  }
  const cacheControl = res.headers.get('cache-control') ?? '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await res.json()) as Record<string, string>;
  cachedGoogleCerts = { certs, expiresAt: now + maxAgeSec * 1000 };
  return certs;
}

/** Verify a genuine Google-signed Firebase Auth Phone ID token using public RS256 certificates. */
export async function verifyFirebasePhoneIdToken(idToken: string): Promise<{
  uid: string;
  phoneNumber: string;
}> {
  if (!env.FIREBASE_PROJECT_ID) {
    throw new ServiceUnavailableError('FIREBASE_PROJECT_ID is not configured', 'PHONE_OTP_UNAVAILABLE');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new UnauthorizedError('Malformed Firebase ID token');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) {
    throw new UnauthorizedError('Malformed Firebase ID token');
  }
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    phone_number?: string;
    firebase?: { sign_in_provider?: string };
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new UnauthorizedError('Unsupported Firebase token header');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new UnauthorizedError('Unknown Firebase signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(certPem, Buffer.from(signatureB64, 'base64url'))) {
    throw new UnauthorizedError('Invalid Firebase token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== env.FIREBASE_PROJECT_ID ||
    payload.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}` ||
    !payload.sub ||
    !payload.exp ||
    payload.exp <= nowSec
  ) {
    throw new UnauthorizedError('Invalid or expired Firebase ID token claims');
  }
  if (!payload.phone_number || payload.firebase?.sign_in_provider !== 'phone') {
    throw new UnauthorizedError('Firebase token does not carry a verified phone number claim');
  }

  return { uid: payload.sub, phoneNumber: payload.phone_number };
}
