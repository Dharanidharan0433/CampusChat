import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { allowedOrigins } from '../config/env.js';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js';
import {
  ACCESS_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  verifyRefreshToken,
} from '../lib/jwt.js';
import { resolveAuthenticatedAccessToken } from './auth.js';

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
 * Cookie-less native mobile requests are exempted ONLY when authenticated via
 * a verified Authorization Bearer JWT (never by X-Auth-Mode header alone), or
 * on /api/v1/auth/refresh when presenting a valid non-cookie refreshToken.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  void (async () => {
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

    if (!hasAuthCookie && !csrfCookie) {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        const token = authHeader.slice('Bearer '.length).trim();
        const verifiedUser = token ? await resolveAuthenticatedAccessToken(token) : null;
        if (!verifiedUser) {
          throw new UnauthorizedError('Invalid or expired access token', 'TOKEN_EXPIRED');
        }
        req.user = verifiedUser;
        next();
        return;
      }

      if (
        req.path === '/api/v1/auth/refresh' &&
        typeof req.body?.refreshToken === 'string' &&
        req.body.refreshToken.length > 0
      ) {
        try {
          verifyRefreshToken(req.body.refreshToken);
          next();
          return;
        } catch {
          throw new UnauthorizedError('Invalid or expired refresh token', 'TOKEN_EXPIRED');
        }
      }
    }

    const csrfHeader = req.headers['x-csrf-token'];
    const headerToken = Array.isArray(csrfHeader) ? csrfHeader[0] : csrfHeader;

    if (hasAuthCookie || csrfCookie) {
      if (!csrfCookie || !headerToken || !constantTimeEquals(csrfCookie, headerToken)) {
        throw new ForbiddenError(
          'Your session security check expired. Please try again.',
          'CSRF_TOKEN_INVALID',
        );
      }
    }

    next();
  })().catch(next);
}
