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

const AUTH_CACHE_TTL_MS = 15_000;
const LAST_USED_UPDATE_INTERVAL_MS = 300_000;

interface CachedAuthEntry {
  user: Omit<AuthenticatedUser, 'sessionId'> & { isSuspended: boolean };
  sessionId: string;
  sessionExpiresAtMs: number;
  lastUsedAtMs: number;
  cachedAtMs: number;
}

const sessionAuthCache = new Map<string, CachedAuthEntry>();

export function invalidateAuthCacheForSession(sessionId: string): void {
  sessionAuthCache.delete(sessionId);
}

export function invalidateAuthCacheForUser(userId: string): void {
  for (const [sid, entry] of sessionAuthCache.entries()) {
    if (entry.user.id === userId) {
      sessionAuthCache.delete(sid);
    }
  }
}

export async function resolveAuthenticatedAccessToken(token: string): Promise<AuthenticatedUser | null> {
  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return null;
  }

  const nowMs = Date.now();
  const cacheEnabled = env.NODE_ENV !== 'test';
  const cached = cacheEnabled ? sessionAuthCache.get(payload.sessionId) : undefined;
  if (
    cached &&
    cached.user.id === payload.sub &&
    nowMs - cached.cachedAtMs < AUTH_CACHE_TTL_MS &&
    cached.sessionExpiresAtMs > nowMs &&
    !cached.user.isSuspended
  ) {
    if (nowMs - cached.lastUsedAtMs > LAST_USED_UPDATE_INTERVAL_MS) {
      cached.lastUsedAtMs = nowMs;
      void prisma.session
        .update({ where: { id: cached.sessionId }, data: { lastUsedAt: new Date(nowMs) } })
        .catch(() => undefined);
    }
    return {
      id: cached.user.id,
      email: cached.user.email,
      phoneNumber: cached.user.phoneNumber,
      phoneVerifiedAt: cached.user.phoneVerifiedAt,
      username: cached.user.username,
      displayName: cached.user.displayName,
      academicRole: cached.user.academicRole,
      platformRole: cached.user.platformRole,
      isVerifiedFaculty: cached.user.isVerifiedFaculty,
      emailVerifiedAt: cached.user.emailVerifiedAt,
      sessionId: cached.sessionId,
    };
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
    invalidateAuthCacheForUser(payload.sub);
    return null;
  }

  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    invalidateAuthCacheForSession(payload.sessionId);
    return null;
  }

  const lastUsedAtMs = session.lastUsedAt?.getTime() ?? 0;
  if (!session.lastUsedAt || nowMs - lastUsedAtMs > LAST_USED_UPDATE_INTERVAL_MS) {
    void prisma.session
      .update({ where: { id: session.id }, data: { lastUsedAt: new Date(nowMs) } })
      .catch(() => undefined);
  }

  if (cacheEnabled) {
    if (sessionAuthCache.size > 2000) {
      sessionAuthCache.clear();
    }
    sessionAuthCache.set(session.id, {
      user,
      sessionId: session.id,
      sessionExpiresAtMs: session.expiresAt.getTime(),
      lastUsedAtMs: !session.lastUsedAt || nowMs - lastUsedAtMs > LAST_USED_UPDATE_INTERVAL_MS ? nowMs : lastUsedAtMs,
      cachedAtMs: nowMs,
    });
  }

  return {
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
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  if (req.user) {
    next();
    return;
  }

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

  const nowMs = Date.now();
  const cacheEnabled = env.NODE_ENV !== 'test';
  const cached = cacheEnabled ? sessionAuthCache.get(payload.sessionId) : undefined;
  if (
    cached &&
    cached.user.id === payload.sub &&
    nowMs - cached.cachedAtMs < AUTH_CACHE_TTL_MS &&
    cached.sessionExpiresAtMs > nowMs &&
    !cached.user.isSuspended
  ) {
    if (nowMs - cached.lastUsedAtMs > LAST_USED_UPDATE_INTERVAL_MS) {
      cached.lastUsedAtMs = nowMs;
      void prisma.session
        .update({ where: { id: cached.sessionId }, data: { lastUsedAt: new Date(nowMs) } })
        .catch(() => undefined);
    }
    req.user = {
      id: cached.user.id,
      email: cached.user.email,
      phoneNumber: cached.user.phoneNumber,
      phoneVerifiedAt: cached.user.phoneVerifiedAt,
      username: cached.user.username,
      displayName: cached.user.displayName,
      academicRole: cached.user.academicRole,
      platformRole: cached.user.platformRole,
      isVerifiedFaculty: cached.user.isVerifiedFaculty,
      emailVerifiedAt: cached.user.emailVerifiedAt,
      sessionId: cached.sessionId,
    };
    next();
    return;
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
    invalidateAuthCacheForUser(payload.sub);
    throw new UnauthorizedError('Account unavailable or suspended');
  }

  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    invalidateAuthCacheForSession(payload.sessionId);
    throw new UnauthorizedError('Session has been revoked or expired', 'SESSION_REVOKED');
  }

  const lastUsedAtMs = session.lastUsedAt?.getTime() ?? 0;
  // Throttle session lastUsedAt updates (every 5m) so Linked Devices show recent timestamps without slowing API calls
  if (!session.lastUsedAt || nowMs - lastUsedAtMs > LAST_USED_UPDATE_INTERVAL_MS) {
    void prisma.session
      .update({ where: { id: session.id }, data: { lastUsedAt: new Date(nowMs) } })
      .catch(() => undefined);
  }

  if (cacheEnabled) {
    if (sessionAuthCache.size > 2000) {
      sessionAuthCache.clear();
    }
    sessionAuthCache.set(session.id, {
      user,
      sessionId: session.id,
      sessionExpiresAtMs: session.expiresAt.getTime(),
      lastUsedAtMs: !session.lastUsedAt || nowMs - lastUsedAtMs > LAST_USED_UPDATE_INTERVAL_MS ? nowMs : lastUsedAtMs,
      cachedAtMs: nowMs,
    });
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
