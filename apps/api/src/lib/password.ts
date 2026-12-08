import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { evaluatePasswordPolicy } from '@mca/shared';
import { env } from '../config/env.js';
import { BadRequestError } from './errors.js';

/**
 * Hash a plaintext password using bcryptjs (pure-JS bcrypt, fully compatible
 * with Node.js 24 on Windows without native C++ compilation).
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  const rounds = env.NODE_ENV === 'test' ? Math.min(env.BCRYPT_COST, 8) : env.BCRYPT_COST;
  return bcrypt.hash(plainPassword, rounds);
}

export async function verifyPassword(plainPassword: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

/**
 * Privacy-preserving password safety validation:
 * 1. Runs NIST-aligned local checks (8+ chars, non-blank, SHA-256 common/breach dictionary, personal similarity).
 * 2. When HIBP_RANGE_API_URL or PASSWORD_BREACH_CHECK_ONLINE is enabled, queries k-Anonymity
 *    range API sending ONLY the 5-character SHA-1 prefix (never full hash or plaintext password).
 */
export async function checkPasswordNotCompromised(
  password: string,
  context?: { email?: string; displayName?: string; phoneNumber?: string },
  rangeBaseUrlOverride?: string,
): Promise<void> {
  const local = evaluatePasswordPolicy(password, undefined, context);
  if (local.error) {
    throw new BadRequestError(local.error, 'WEAK_OR_COMPROMISED_PASSWORD', {
      fieldErrors: { password: [local.error] },
    });
  }

  const rangeBase =
    rangeBaseUrlOverride ||
    env.HIBP_RANGE_API_URL ||
    (env.PASSWORD_BREACH_CHECK_ONLINE && env.NODE_ENV !== 'test'
      ? 'https://api.pwnedpasswords.com/range'
      : '');
  if (!rangeBase) return;

  try {
    const sha1Hex = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
    const prefix = sha1Hex.slice(0, 5);
    const suffix = sha1Hex.slice(5);
    const res = await fetch(`${rangeBase.replace(/\/$/, '')}/${prefix}`, {
      headers: {
        'Add-Padding': 'true',
        'User-Agent': 'CampusChat-PasswordSafety/1.0',
      },
      signal: AbortSignal.timeout(1800),
    });
    if (!res.ok) return;

    const body = await res.text();
    for (const rawLine of body.split(/\r?\n/)) {
      const [lineSuffix, countStr] = rawLine.trim().split(':');
      if (lineSuffix?.toUpperCase() === suffix && Number(countStr || '0') > 0) {
        const msg =
          'This password has appeared in a known data breach and cannot be used. Choose a more unique password or passphrase.';
        throw new BadRequestError(msg, 'COMPROMISED_PASSWORD', {
          fieldErrors: { password: [msg] },
        });
      }
    }
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    // Fail open on external network timeouts so upstream downtime never locks out registration
  }
}
