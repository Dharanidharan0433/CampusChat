import { env } from '../config/env.js';
import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../lib/errors.js';
import { ACCESS_COOKIE_NAME, verifyAccessToken } from '../lib/jwt.js';
import { prisma } from '../lib/prisma.js';

export function isVerificationRequired(): boolean {
  if (process.env.REQUIRE_EMAIL_VERIFICATION === 'false') return false;
  if (process.env.REQUIRE_EMAIL_VERIFICATION === 'true') return true;
  return env.REQUIRE_EMAIL_VERIFICATION;
}

export function isUserVerificationSatisfied(user: {
  email?: string | null;
  emailVerifiedAt?: Date | null;
  phoneVerifiedAt?: Date | null;
}): boolean {
  // Email verification is mandatory for every account that has an email address.
  // Phone verification never substitutes for email ownership on email-registered accounts.
  if (user.email) {
    return Boolean(user.emailVerifiedAt);
  }
  return Boolean(user.phoneVerifiedAt);
}

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  phoneNumber: string | null;
  phoneVerifiedAt: Date | null;
  username: string;
  displayName: string;
  academicRole: string;
  platformRole: string;
  isVerifiedFaculty: boolean;
  emailVerifiedAt: Date | null;
  sessionId: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthenticatedUser;
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME] as string | undefined;
  const authHeader = req.headers.authorization;
  const bearerToken =
    !cookieToken && authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : undefined;

  const token = cookieToken || bearerToken;
  if (!token) {
    throw new UnauthorizedError('Missing authentication token');
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw new UnauthorizedError('Invalid or expired access token', 'TOKEN_EXPIRED');
  }

  const [user, session] = await Promise.all([
    prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        phoneNumber: true,
        phoneVerifiedAt: true,
        username: true,
        displayName: true,
        academicRole: true,
        platformRole: true,
        isVerifiedFaculty: true,
        emailVerifiedAt: true,
        isSuspended: true,
      },
    }),
    prisma.session.findUnique({
      where: { id: payload.sessionId },
      select: { id: true, revokedAt: true, expiresAt: true, lastUsedAt: true },
    }),
  ]);

  if (!user || user.isSuspended) {
    throw new UnauthorizedError('Account unavailable or suspended');
  }

  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    throw new UnauthorizedError('Session has been revoked or expired', 'SESSION_REVOKED');
  }

  // Throttle session lastUsedAt updates (every 60s) so Linked Devices always show accurate timestamps
  if (!session.lastUsedAt || Date.now() - session.lastUsedAt.getTime() > 60_000) {
    void prisma.session
      .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
  }

  req.user = {
    id: user.id,
    email: user.email,
    phoneNumber: user.phoneNumber,
    phoneVerifiedAt: user.phoneVerifiedAt,
    username: user.username,
    displayName: user.displayName,
    academicRole: user.academicRole,
    platformRole: user.platformRole,
    isVerifiedFaculty: user.isVerifiedFaculty,
    emailVerifiedAt: user.emailVerifiedAt,
    sessionId: session.id,
  };

  next();
}

export function requireVerifiedEmail(req: Request, _res: Response, next: NextFunction): void {
  const mustVerify = isVerificationRequired();

  if (mustVerify && (!req.user || !isUserVerificationSatisfied(req.user))) {
    throw new UnauthorizedError(
      'Please verify your email address before continuing',
      'EMAIL_NOT_VERIFIED',
      req.user?.email ? { email: req.user.email } : undefined,
    );
  }
  next();
}
