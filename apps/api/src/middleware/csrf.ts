import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { allowedOrigins } from '../config/env.js';
import { ForbiddenError } from '../lib/errors.js';
import { ACCESS_COOKIE_NAME, CSRF_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../lib/jwt.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const PUBLIC_AUTH_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/forgot-password',
  '/api/v1/auth/reset-password',
  '/api/v1/auth/verify-email',
  '/api/v1/auth/email/request-otp',
  '/api/v1/auth/email/verify-otp',
  '/api/v1/auth/email/change-pending',
  '/api/v1/auth/phone/request-otp',
  '/api/v1/auth/phone/verify-otp',
  '/api/v1/auth/phone/firebase',
  '/api/v1/auth/phone/recover',
]);

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Enforces Origin verification on browser requests and Double-Submit CSRF token
 * verification for all cookie-authenticated mutations.
 * Cookie-less native mobile requests authenticated via Authorization: Bearer are exempt
 * from CSRF cookies without relaxing web cookie enforcement.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  const origin = req.headers.origin;
  if (origin && !allowedOrigins.includes(origin)) {
    throw new ForbiddenError('Origin not allowed', 'CSRF_ORIGIN_MISMATCH');
  }

  if (PUBLIC_AUTH_PATHS.has(req.path)) {
    next();
    return;
  }

  const hasAuthCookie = Boolean(req.cookies?.[ACCESS_COOKIE_NAME] || req.cookies?.[REFRESH_COOKIE_NAME]);
  const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;

  // Native Bearer-token requests with zero cookies bypass browser CSRF checks safely
  const isPureBearerRequest =
    !hasAuthCookie &&
    !csrfCookie &&
    (req.headers.authorization?.startsWith('Bearer ') || req.headers['x-auth-mode'] === 'bearer');

  if (isPureBearerRequest) {
    next();
    return;
  }

  const csrfHeader = req.headers['x-csrf-token'];
  const headerToken = Array.isArray(csrfHeader) ? csrfHeader[0] : csrfHeader;

  if (hasAuthCookie || csrfCookie) {
    if (!csrfCookie || !headerToken || !constantTimeEquals(csrfCookie, headerToken)) {
      throw new ForbiddenError('Invalid or missing CSRF token', 'CSRF_TOKEN_INVALID');
    }
  }

  next();
}
