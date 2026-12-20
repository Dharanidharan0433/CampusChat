import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  ChangePendingEmailSchema,
  ConfirmEmailChangeSchema,
  FirebasePhoneAuthSchema,
  ForgotPasswordSchema,
  LoginSchema,
  RecoverWithOtpSchema,
  RegisterSchema,
  RequestEmailChangeSchema,
  RequestEmailOtpSchema,
  RequestPhoneOtpSchema,
  ResetPasswordSchema,
  SetCredentialSchema,
  VerifyEmailOtpSchema,
  VerifyEmailSchema,
  VerifyPhoneOtpSchema,
} from '@mca/shared';
import { env } from '../config/env.js';
import { capturedTestEmails, sendEmail } from '../lib/email.js';
import { AppError, BadRequestError, ConflictError, UnauthorizedError } from '../lib/errors.js';
import {
  clearAuthCookies,
  generateOpaqueToken,
  hashToken,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  setCsrfCookie,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../lib/jwt.js';
import { checkPasswordNotCompromised, hashPassword, verifyPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import { serializeSessionDevice, serializeUser } from '../lib/serializers.js';
import { generateOtpCode, hashOtpCode, sendSmsOtp, verifyFirebasePhoneIdToken } from '../lib/sms.js';
import {
  invalidateAuthCacheForSession,
  invalidateAuthCacheForUser,
  isUserVerificationSatisfied,
  isVerificationRequired,
  requireAuth,
} from '../middleware/auth.js';
import { reconcileContactsForTargetUser } from '../services/contactsReconcile.js';
import { getSocketServer } from '../services/messaging.js';

export const authRouter = Router();
const DUMMY_BCRYPT_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8u1q7o4b9c8Q5Q9X5P5c6Q5e6Q5f6u';

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 1000 : 25,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Try again later.' } },
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 1000 : 8,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'OTP_RATE_LIMITED', message: 'Too many OTP requests. Please wait before trying again.' } },
});

export function maskEmailAddress(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (local.length <= 2) return `${local[0] ?? '*'}***@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}@${domain}`;
}

export function signPendingEmailToken(userId: string, email: string): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const payload = `${userId}:${email.toLowerCase()}:${exp}`;
  const sig = crypto
    .createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(`pending_email:${payload}`)
    .digest('hex');
  return `${exp}.${sig}`;
}

function verifyPendingEmailToken(token: string, userId: string, email: string): boolean {
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const exp = Number(token.slice(0, dot));
  const sig = token.slice(dot + 1);
  if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp || !sig) return false;
  const expected = crypto
    .createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(`pending_email:${userId}:${email.toLowerCase()}:${exp}`)
    .digest('hex');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function generateAvailableUsername(displayName: string): Promise<string> {
  const base =
    displayName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 18) || 'user';
  for (let i = 0; i < 6; i++) {
    const candidate = `${base}_${crypto.randomBytes(2).toString('hex')}`;
    const exists = await prisma.user.findUnique({ where: { username: candidate }, select: { id: true } });
    if (!exists) return candidate;
  }
  return `user_${crypto.randomBytes(4).toString('hex')}`;
}

async function issueEmailOtpChallenge(params: {
  email: string;
  displayName: string;
  purpose: string;
  userId?: string | null;
  ipAddress?: string;
}) {
  const ttlSeconds = 600;
  const code = generateOtpCode();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  const rawVerifyToken = generateOpaqueToken(24);

  await prisma.otpChallenge.create({
    data: {
      userId: params.userId ?? null,
      channel: 'EMAIL',
      email: params.email,
      phoneNumber: null,
      purpose: params.purpose,
      codeHash: hashOtpCode(params.email, params.purpose, code),
      provider: env.EMAIL_DRIVER,
      expiresAt,
      ipAddress: params.ipAddress ?? null,
    },
  });

  if (params.userId && params.purpose === 'VERIFY_EMAIL') {
    await prisma.authToken.create({
      data: {
        userId: params.userId,
        type: 'VERIFY_EMAIL',
        tokenHash: hashToken(rawVerifyToken),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
  }

  const verifyUrl = `${env.APP_ORIGIN.split(',')[0]}/verify-email?token=${rawVerifyToken}`;
  await sendEmail({
    to: params.email,
    subject:
      params.purpose === 'CHANGE_EMAIL'
        ? 'Confirm your new CampusChat email address'
        : 'Your CampusChat verification code',
    text: `Hi ${params.displayName},\n\nYour 6-digit CampusChat verification code is: ${code}\nThis code expires in 10 minutes.${params.userId && params.purpose === 'VERIFY_EMAIL' ? `\n\nOr verify with link: ${verifyUrl}` : ''}`,
    html: `<p>Hi <strong>${params.displayName}</strong>,</p><p>Your 6-digit CampusChat verification code is:</p><p style="font-size:24px;font-weight:bold;letter-spacing:4px;">${code}</p><p>This code expires in 10 minutes.</p>`,
  });

  return { expiresAt: expiresAt.toISOString() };
}

async function consumeVerifiedEmailOtp(email: string, purpose: string, code: string) {
  const challenge = await prisma.otpChallenge.findFirst({
    where: {
      channel: 'EMAIL',
      email,
      purpose,
      consumedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (!challenge) {
    throw new BadRequestError('Verification code expired or not found. Request a new code.', 'OTP_EXPIRED');
  }
  if (challenge.attempts >= challenge.maxAttempts) {
    throw new AppError(429, 'Too many incorrect code attempts. Request a new code.', 'OTP_LOCKED');
  }

  const incomingHash = hashOtpCode(email, purpose, code);
  const expectedBuf = Buffer.from(challenge.codeHash, 'utf8');
  const incomingBuf = Buffer.from(incomingHash, 'utf8');
  const match = expectedBuf.length === incomingBuf.length && crypto.timingSafeEqual(expectedBuf, incomingBuf);

  if (!match) {
    await prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: { attempts: { increment: 1 } },
    });
    throw new UnauthorizedError('Invalid 6-digit verification code', 'INVALID_OTP');
  }

  await prisma.otpChallenge.update({
    where: { id: challenge.id },
    data: { consumedAt: new Date() },
  });
  return challenge;
}

async function consumeVerifiedOtp(phoneNumber: string, purpose: string, code: string) {
  const challenge = await prisma.otpChallenge.findFirst({
    where: {
      phoneNumber,
      purpose,
      consumedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (!challenge || challenge.attempts >= challenge.maxAttempts) {
    throw new BadRequestError('Verification code expired or locked. Request a new OTP.', 'OTP_EXPIRED');
  }

  const incomingHash = hashOtpCode(phoneNumber, purpose, code);
  const expectedBuf = Buffer.from(challenge.codeHash, 'utf8');
  const incomingBuf = Buffer.from(incomingHash, 'utf8');
  const match = expectedBuf.length === incomingBuf.length && crypto.timingSafeEqual(expectedBuf, incomingBuf);

  if (!match) {
    await prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: { attempts: { increment: 1 } },
    });
    throw new UnauthorizedError('Invalid verification code', 'INVALID_OTP');
  }

  await prisma.otpChallenge.update({
    where: { id: challenge.id },
    data: { consumedAt: new Date() },
  });
  return challenge;
}

async function issueSessionTokens(
  res: import('express').Response,
  user: { id: string; academicRole: string },
  req: import('express').Request,
  existingFamilyId?: string,
) {
  const sessionId = crypto.randomUUID();
  const familyId = existingFamilyId ?? crypto.randomUUID();
  const jti = generateOpaqueToken(16);
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);

  const refreshToken = signRefreshToken({
    sub: user.id,
    sessionId,
    familyId,
    jti,
  });

  await prisma.session.create({
    data: {
      id: sessionId,
      userId: user.id,
      familyId,
      tokenHash: hashToken(refreshToken),
      userAgent: req.headers['user-agent']?.slice(0, 250) ?? null,
      ipAddress: req.ip ?? null,
      expiresAt,
    },
  });

  const accessToken = signAccessToken({
    sub: user.id,
    sessionId,
    role: user.academicRole,
  });

  const isBearerMode = req.headers['x-auth-mode'] === 'bearer';
  if (isBearerMode) {
    return { sessionId, csrfToken: undefined, accessToken, refreshToken };
  }

  const csrfToken = setAuthCookies(res, accessToken, refreshToken);
  return { sessionId, csrfToken, accessToken: undefined, refreshToken: undefined };
}

authRouter.get('/csrf', (_req, res) => {
  const csrfToken = setCsrfCookie(res);
  res.json({ csrfToken });
});

authRouter.post('/register', authLimiter, async (req, res) => {
  const input = RegisterSchema.parse(req.body);
  if (input.confirmPassword !== undefined && input.confirmPassword !== input.password) {
    throw new BadRequestError('Passwords do not match', 'PASSWORD_MISMATCH', {
      fieldErrors: { confirmPassword: ['Passwords do not match'] },
    });
  }
  if (input.acceptedTerms === false) {
    throw new BadRequestError('You must accept the Terms of Service and Privacy Policy', 'TERMS_REQUIRED', {
      fieldErrors: { acceptedTerms: ['You must accept the Terms of Service and Privacy Policy'] },
    });
  }

  const targetUsername = input.username || (await generateAvailableUsername(input.displayName));

  const existing = await prisma.user.findFirst({
    where: {
      OR: [
        { email: input.email },
        { username: targetUsername },
        ...(input.phoneNumber ? [{ phoneNumber: input.phoneNumber }] : []),
      ],
    },
    select: { email: true, username: true, phoneNumber: true },
  });

  if (existing) {
    if (existing.email === input.email) {
      throw new ConflictError('An account with this email already exists', 'EMAIL_TAKEN', {
        fieldErrors: { email: ['An account with this email already exists'] },
      });
    }
    if (input.phoneNumber && existing.phoneNumber === input.phoneNumber) {
      throw new ConflictError('An account with this phone number already exists', 'PHONE_TAKEN', {
        fieldErrors: { phoneNumber: ['An account with this phone number already exists'] },
      });
    }
    throw new ConflictError('This username is already taken', 'USERNAME_TAKEN', {
      fieldErrors: { username: ['This username is already taken'] },
    });
  }

  await checkPasswordNotCompromised(input.password, {
    email: input.email,
    displayName: input.displayName,
    phoneNumber: input.phoneNumber,
  });

  const passwordHash = await hashPassword(input.password);

  const user = await prisma.$transaction(async (tx) => {
    const safeRole = input.academicRole === 'ALUMNI' ? 'ALUMNI' : 'STUDENT';

    const created = await tx.user.create({
      data: {
        email: input.email,
        username: targetUsername,
        phoneNumber: input.phoneNumber ?? null,
        phoneVerifiedAt: null,
        passwordHash,
        displayName: input.displayName,
        academicRole: safeRole,
        isVerifiedFaculty: false,
        institution: input.institution || null,
        department: input.department || null,
        graduationYear: input.graduationYear ?? null,
      },
    });

    if (input.institutionId) {
      const inst = await tx.institution.findUnique({
        where: { id: input.institutionId },
        select: { id: true, name: true },
      });
      if (inst) {
        await tx.institutionMembership.create({
          data: {
            institutionId: inst.id,
            userId: created.id,
            role: 'STUDENT',
            status: 'ACTIVE',
          },
        });
        if (input.requestFacultyVerification || input.academicRole === 'FACULTY') {
          await tx.facultyVerificationRequest.create({
            data: {
              institutionId: inst.id,
              userId: created.id,
              note: 'Requested during registration',
            },
          });
        }
      }
    }

    return created;
  });

  let otpInfo: { expiresAt: string };
  try {
    otpInfo = await issueEmailOtpChallenge({
      email: user.email!,
      displayName: user.displayName,
      purpose: 'VERIFY_EMAIL',
      userId: user.id,
      ipAddress: req.ip,
    });
  } catch (err) {
    // Roll back unverified newly created user if OTP delivery could not be completed.
    await prisma.user.deleteMany({ where: { id: user.id, emailVerifiedAt: null } });
    throw err;
  }

  if (isVerificationRequired()) {
    res.status(201).json({
      requiresEmailVerification: true,
      maskedEmail: maskEmailAddress(user.email!),
      otpExpiresAt: otpInfo.expiresAt,
      pendingToken: signPendingEmailToken(user.id, user.email!),
      user: serializeUser(user, true),
    });
    return;
  }

  await reconcileContactsForTargetUser(user.id);

  const { csrfToken, accessToken, refreshToken } = await issueSessionTokens(res, user, req);
  res.status(201).json({
    requiresEmailVerification: false,
    maskedEmail: maskEmailAddress(user.email!),
    otpExpiresAt: otpInfo.expiresAt,
    user: serializeUser(user, true),
    ...(csrfToken ? { csrfToken } : {}),
    ...(accessToken ? { accessToken, refreshToken } : {}),
  });
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const input = LoginSchema.parse(req.body);
  const normalized = input.identifier.toLowerCase();
  const normalizedPhone = input.identifier.replace(/[\s()-]/g, '');

  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { email: normalized },
        { username: normalized },
        ...(normalizedPhone.startsWith('+') ? [{ phoneNumber: normalizedPhone }] : []),
      ],
    },
  });

  if (!user || !user.passwordHash) {
    // Mitigate user enumeration via constant-time dummy comparison
    await verifyPassword(input.password, DUMMY_BCRYPT_HASH);
    throw new UnauthorizedError('Invalid credentials', 'INVALID_CREDENTIALS');
  }

  if (user.isSuspended) {
    throw new UnauthorizedError('Your account has been suspended', 'ACCOUNT_SUSPENDED');
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    throw new UnauthorizedError('Invalid credentials', 'INVALID_CREDENTIALS');
  }

  if (isVerificationRequired() && !isUserVerificationSatisfied(user)) {
    clearAuthCookies(res);
    let otpExpiresAt: string | undefined;
    if (user.email) {
      const existingChallenge = await prisma.otpChallenge.findFirst({
        where: {
          email: user.email,
          purpose: 'VERIFY_EMAIL',
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
        select: { expiresAt: true },
      });
      if (existingChallenge) {
        otpExpiresAt = existingChallenge.expiresAt.toISOString();
      } else {
        const otpInfo = await issueEmailOtpChallenge({
          email: user.email,
          displayName: user.displayName,
          purpose: 'VERIFY_EMAIL',
          userId: user.id,
          ipAddress: req.ip,
        });
        otpExpiresAt = otpInfo.expiresAt;
      }
    }
    throw new UnauthorizedError(
      'Please verify your email address before signing in.',
      'EMAIL_NOT_VERIFIED',
      {
        requiresEmailVerification: true,
        email: user.email,
        maskedEmail: user.email ? maskEmailAddress(user.email) : undefined,
        ...(user.email ? { pendingToken: signPendingEmailToken(user.id, user.email) } : {}),
        ...(otpExpiresAt ? { otpExpiresAt } : {}),
      },
    );
  }

  await reconcileContactsForTargetUser(user.id);

  const { csrfToken, accessToken, refreshToken } = await issueSessionTokens(res, user, req);
  res.json({
    user: serializeUser(user, true),
    ...(csrfToken ? { csrfToken } : {}),
    ...(accessToken ? { accessToken, refreshToken } : {}),
  });
});

authRouter.post('/phone/request-otp', otpLimiter, async (req, res) => {
  const input = RequestPhoneOtpSchema.parse(req.body);
  const normalizedPhone = input.phoneNumber;

  if (env.NODE_ENV !== 'test') {
    const cooldownSince = new Date(Date.now() - 30 * 1000);
    const recent = await prisma.otpChallenge.findFirst({
      where: {
        phoneNumber: normalizedPhone,
        purpose: input.purpose,
        createdAt: { gt: cooldownSince },
      },
      select: { id: true },
    });
    if (recent) {
      throw new AppError(429, 'Please wait 30 seconds before requesting another OTP', 'OTP_COOLDOWN');
    }
  }

  const existingUser = await prisma.user.findUnique({
    where: { phoneNumber: normalizedPhone },
    select: { id: true, isSuspended: true },
  });
  if (existingUser?.isSuspended) {
    throw new UnauthorizedError('Your account has been suspended', 'ACCOUNT_SUSPENDED');
  }

  const code = generateOtpCode();
  const expiresAt = new Date(Date.now() + env.SMS_OTP_TTL_SECONDS * 1000);
  const dispatch = await sendSmsOtp({
    phoneNumber: normalizedPhone,
    code,
    purpose: input.purpose,
    ttlSeconds: env.SMS_OTP_TTL_SECONDS,
  });

  await prisma.otpChallenge.create({
    data: {
      userId: existingUser?.id ?? null,
      phoneNumber: normalizedPhone,
      purpose: input.purpose,
      codeHash: hashOtpCode(normalizedPhone, input.purpose, code),
      provider: dispatch.provider,
      expiresAt,
      ipAddress: req.ip ?? null,
    },
  });

  res.json({
    ok: true,
    expiresInSeconds: env.SMS_OTP_TTL_SECONDS,
    provider: dispatch.provider,
  });
});

authRouter.post('/phone/verify-otp', otpLimiter, async (req, res) => {
  const input = VerifyPhoneOtpSchema.parse(req.body);
  if (input.purpose !== 'LOGIN' && input.purpose !== 'REGISTER') {
    throw new BadRequestError('Use /auth/phone/link or /auth/phone/recover for this OTP purpose');
  }

  await consumeVerifiedOtp(input.phoneNumber, input.purpose, input.code);

  let user = await prisma.user.findUnique({
    where: { phoneNumber: input.phoneNumber },
  });
  let isNewUser = false;

  if (user) {
    if (user.isSuspended) {
      throw new UnauthorizedError('Your account has been suspended', 'ACCOUNT_SUSPENDED');
    }
    if (!user.phoneVerifiedAt) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { phoneVerifiedAt: new Date() },
      });
    }
  } else {
    isNewUser = true;
    const baseName = input.displayName?.trim() || `User ${input.phoneNumber.slice(-4)}`;
    let username =
      input.username ||
      `u_${input.phoneNumber.replace(/\D/g, '').slice(-6)}_${crypto.randomBytes(2).toString('hex')}`;
    const taken = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (taken) {
      if (input.username) {
        throw new ConflictError('This username is already taken', 'USERNAME_TAKEN');
      }
      username = `u_${crypto.randomBytes(5).toString('hex')}`;
    }

    if (input.password) {
      await checkPasswordNotCompromised(input.password, {
        displayName: baseName,
        phoneNumber: input.phoneNumber,
      });
    }
    const passwordHash = input.password ? await hashPassword(input.password) : null;
    const safeRole = input.academicRole === 'ALUMNI' ? 'ALUMNI' : 'STUDENT';

    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          phoneNumber: input.phoneNumber,
          phoneVerifiedAt: new Date(),
          username,
          displayName: baseName,
          passwordHash,
          academicRole: safeRole,
          isVerifiedFaculty: false,
          institution: input.institution || null,
          department: input.department || null,
          graduationYear: input.graduationYear ?? null,
        },
      });
      if (input.institutionId) {
        const inst = await tx.institution.findUnique({
          where: { id: input.institutionId },
          select: { id: true },
        });
        if (inst) {
          await tx.institutionMembership.create({
            data: {
              institutionId: inst.id,
              userId: created.id,
              role: 'STUDENT',
              status: 'ACTIVE',
            },
          });
          if (input.requestFacultyVerification || input.academicRole === 'FACULTY') {
            await tx.facultyVerificationRequest.create({
              data: {
                institutionId: inst.id,
                userId: created.id,
                note: 'Requested during phone registration',
              },
            });
          }
        }
      }
      return created;
    });
  }

  await reconcileContactsForTargetUser(user.id);

  const { csrfToken, accessToken, refreshToken } = await issueSessionTokens(res, user, req);
  res.status(isNewUser ? 201 : 200).json({
    user: serializeUser(user, true),
    isNewUser,
    ...(csrfToken ? { csrfToken } : {}),
    ...(accessToken ? { accessToken, refreshToken } : {}),
  });
});

authRouter.post('/phone/firebase', otpLimiter, async (req, res) => {
  const input = FirebasePhoneAuthSchema.parse(req.body);
  const verified = await verifyFirebasePhoneIdToken(input.idToken);

  let user = await prisma.user.findUnique({ where: { phoneNumber: verified.phoneNumber } });
  let isNewUser = false;

  if (!user) {
    isNewUser = true;
    const username =
      input.username || `u_${verified.phoneNumber.replace(/\D/g, '').slice(-6)}_${crypto.randomBytes(2).toString('hex')}`;
    const existingUsername = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (existingUsername) {
      throw new ConflictError('This username is already taken', 'USERNAME_TAKEN');
    }
    user = await prisma.user.create({
      data: {
        phoneNumber: verified.phoneNumber,
        phoneVerifiedAt: new Date(),
        username,
        displayName: input.displayName?.trim() || `User ${verified.phoneNumber.slice(-4)}`,
        academicRole: 'STUDENT',
      },
    });
  } else if (user.isSuspended) {
    throw new UnauthorizedError('Your account has been suspended', 'ACCOUNT_SUSPENDED');
  } else if (!user.phoneVerifiedAt) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { phoneVerifiedAt: new Date() },
    });
  }

  await reconcileContactsForTargetUser(user.id);

  const { csrfToken, accessToken, refreshToken } = await issueSessionTokens(res, user, req);
  res.status(isNewUser ? 201 : 200).json({
    user: serializeUser(user, true),
    isNewUser,
    ...(csrfToken ? { csrfToken } : {}),
    ...(accessToken ? { accessToken, refreshToken } : {}),
  });
});

authRouter.post('/phone/link', requireAuth, otpLimiter, async (req, res) => {
  const input = VerifyPhoneOtpSchema.parse({
    ...req.body,
    purpose: req.body?.purpose === 'CHANGE' ? 'CHANGE' : 'LINK',
  });
  await consumeVerifiedOtp(input.phoneNumber, input.purpose, input.code);

  const conflict = await prisma.user.findFirst({
    where: { phoneNumber: input.phoneNumber, id: { not: req.user!.id } },
    select: { id: true },
  });
  if (conflict) {
    throw new ConflictError('This phone number is already linked to another account', 'PHONE_TAKEN');
  }

  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data: {
      phoneNumber: input.phoneNumber,
      phoneVerifiedAt: new Date(),
    },
  });

  invalidateAuthCacheForUser(updated.id);
  await reconcileContactsForTargetUser(updated.id);

  res.json({ user: serializeUser(updated, true) });
});

authRouter.post('/phone/recover', otpLimiter, async (req, res) => {
  const input = RecoverWithOtpSchema.parse(req.body);
  await consumeVerifiedOtp(input.phoneNumber, 'RECOVERY', input.code);

  const user = await prisma.user.findUnique({ where: { phoneNumber: input.phoneNumber } });
  if (!user || user.isSuspended) {
    throw new UnauthorizedError('No active account is linked to this phone number');
  }

  await checkPasswordNotCompromised(input.password, {
    email: user.email ?? undefined,
    displayName: user.displayName,
    phoneNumber: input.phoneNumber,
  });

  const passwordHash = await hashPassword(input.password);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, phoneVerifiedAt: user.phoneVerifiedAt ?? new Date() },
    }),
    prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  clearAuthCookies(res);
  invalidateAuthCacheForUser(user.id);
  getSocketServer()?.in(`user:${user.id}`).disconnectSockets(true);
  res.json({ ok: true });
});

authRouter.post('/refresh', async (req, res) => {
  const cookieRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  const bodyRefresh =
    !cookieRefresh && typeof req.body?.refreshToken === 'string'
      ? req.body.refreshToken
      : undefined;
  const rawRefresh = cookieRefresh || bodyRefresh;
  if (!rawRefresh) {
    throw new UnauthorizedError('Missing refresh token');
  }

  let payload;
  try {
    payload = verifyRefreshToken(rawRefresh);
  } catch {
    clearAuthCookies(res);
    throw new UnauthorizedError('Invalid or expired refresh token');
  }

  const existingSession = await prisma.session.findUnique({
    where: { id: payload.sessionId },
    include: { user: true },
  });

  const incomingHash = hashToken(rawRefresh);

  // Refresh token reuse detection: revoke entire session family if an already-rotated token is replayed
  if (!existingSession || existingSession.revokedAt || existingSession.tokenHash !== incomingHash) {
    if (existingSession) {
      await prisma.session.updateMany({
        where: { familyId: existingSession.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      invalidateAuthCacheForUser(existingSession.userId);
    }
    clearAuthCookies(res);
    throw new UnauthorizedError('Session invalidated due to token reuse or revocation', 'SESSION_REVOKED');
  }

  if (existingSession.expiresAt < new Date() || existingSession.user.isSuspended) {
    await prisma.session.update({
      where: { id: existingSession.id },
      data: { revokedAt: new Date() },
    });
    clearAuthCookies(res);
    throw new UnauthorizedError('Refresh session expired');
  }

  if (isVerificationRequired() && !isUserVerificationSatisfied(existingSession.user)) {
    await prisma.session.update({
      where: { id: existingSession.id },
      data: { revokedAt: new Date() },
    });
    clearAuthCookies(res);
    throw new UnauthorizedError(
      'Please verify your email address before continuing.',
      'EMAIL_NOT_VERIFIED',
      {
        requiresEmailVerification: true,
        email: existingSession.user.email,
        maskedEmail: existingSession.user.email
          ? maskEmailAddress(existingSession.user.email)
          : undefined,
      },
    );
  }

  const newSessionId = crypto.randomUUID();
  const newJti = generateOpaqueToken(16);
  const newExpiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
  const newRefreshToken = signRefreshToken({
    sub: existingSession.userId,
    sessionId: newSessionId,
    familyId: existingSession.familyId,
    jti: newJti,
  });

  await prisma.$transaction([
    prisma.session.create({
      data: {
        id: newSessionId,
        userId: existingSession.userId,
        familyId: existingSession.familyId,
        tokenHash: hashToken(newRefreshToken),
        userAgent: req.headers['user-agent']?.slice(0, 250) ?? null,
        ipAddress: req.ip ?? null,
        expiresAt: newExpiresAt,
      },
    }),
    prisma.session.update({
      where: { id: existingSession.id },
      data: { revokedAt: new Date(), replacedById: newSessionId },
    }),
  ]);
  invalidateAuthCacheForSession(existingSession.id);

  const accessToken = signAccessToken({
    sub: existingSession.userId,
    sessionId: newSessionId,
    role: existingSession.user.academicRole,
  });

  const isBearerMode =
    !cookieRefresh &&
    (req.headers['x-auth-mode'] === 'bearer' || typeof req.body?.refreshToken === 'string');
  if (isBearerMode) {
    res.json({
      user: serializeUser(existingSession.user, true),
      accessToken,
      refreshToken: newRefreshToken,
    });
    return;
  }

  const csrfToken = setAuthCookies(res, accessToken, newRefreshToken);
  res.json({
    user: serializeUser(existingSession.user, true),
    csrfToken,
  });
});

authRouter.post('/logout', async (req, res) => {
  const cookieRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  const bodyRefresh =
    !cookieRefresh && typeof req.body?.refreshToken === 'string'
      ? req.body.refreshToken
      : undefined;
  const rawRefresh = cookieRefresh || bodyRefresh;
  if (rawRefresh) {
    try {
      const payload = verifyRefreshToken(rawRefresh);
      await prisma.session.updateMany({
        where: { id: payload.sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      invalidateAuthCacheForSession(payload.sessionId);
      getSocketServer()?.in(`session:${payload.sessionId}`).disconnectSockets(true);
    } catch {
      // Clear cookies regardless of expired/invalid token
    }
  } else if (req.headers.authorization?.startsWith('Bearer ')) {
    try {
      const { verifyAccessToken } = await import('../lib/jwt.js');
      const payload = verifyAccessToken(req.headers.authorization.slice(7).trim());
      await prisma.session.updateMany({
        where: { id: payload.sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      invalidateAuthCacheForSession(payload.sessionId);
      getSocketServer()?.in(`session:${payload.sessionId}`).disconnectSockets(true);
    } catch {
      // Ignore expired access token on logout
    }
  }
  clearAuthCookies(res);
  res.json({ ok: true });
});

authRouter.post('/logout-all', requireAuth, async (req, res) => {
  await prisma.session.updateMany({
    where: { userId: req.user!.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  invalidateAuthCacheForUser(req.user!.id);
  getSocketServer()?.in(`user:${req.user!.id}`).disconnectSockets(true);
  clearAuthCookies(res);
  res.json({ ok: true });
});

authRouter.get('/sessions', requireAuth, async (req, res) => {
  const sessions = await prisma.session.findMany({
    where: { userId: req.user!.id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: [{ lastUsedAt: 'desc' }, { createdAt: 'desc' }],
    select: {
      id: true,
      userAgent: true,
      ipAddress: true,
      lastUsedAt: true,
      createdAt: true,
      expiresAt: true,
    },
  });

  res.json({
    sessions: sessions.map((s) => serializeSessionDevice(s, req.user!.sessionId)),
  });
});

authRouter.delete('/sessions/:id', requireAuth, async (req, res) => {
  const sessionId = String(req.params.id);
  await prisma.session.updateMany({
    where: { id: sessionId, userId: req.user!.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  invalidateAuthCacheForSession(sessionId);
  getSocketServer()?.in(`session:${sessionId}`).disconnectSockets(true);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const [user, agg] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } }),
    prisma.attachment.aggregate({
      where: { uploaderId: req.user!.id },
      _sum: { sizeBytes: true },
    }),
  ]);
  if (isVerificationRequired() && !isUserVerificationSatisfied(user)) {
    clearAuthCookies(res);
    throw new UnauthorizedError(
      'Please verify your email address before continuing.',
      'EMAIL_NOT_VERIFIED',
      {
        requiresEmailVerification: true,
        email: user.email,
        maskedEmail: user.email ? maskEmailAddress(user.email) : undefined,
      },
    );
  }
  const csrfToken = setCsrfCookie(res);
  res.json({ user: serializeUser(user, true, agg._sum.sizeBytes ?? 0), csrfToken });
});

authRouter.post('/email/request-otp', otpLimiter, async (req, res) => {
  const input = RequestEmailOtpSchema.parse(req.body);
  if (env.NODE_ENV !== 'test') {
    const cooldownSince = new Date(Date.now() - 60_000);
    const recent = await prisma.otpChallenge.findFirst({
      where: {
        channel: 'EMAIL',
        email: input.email,
        purpose: input.purpose,
        createdAt: { gt: cooldownSince },
      },
      select: { id: true },
    });
    if (recent) {
      throw new AppError(429, 'Please wait 60 seconds before requesting another verification code.', 'OTP_COOLDOWN');
    }
  }

  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (user && !user.isSuspended) {
    const info = await issueEmailOtpChallenge({
      email: input.email,
      displayName: user.displayName,
      purpose: input.purpose,
      userId: user.id,
      ipAddress: req.ip,
    });
    res.json({ ok: true, maskedEmail: maskEmailAddress(input.email), expiresAt: info.expiresAt });
    return;
  }

  res.json({ ok: true, maskedEmail: maskEmailAddress(input.email) });
});

authRouter.post('/email/verify-otp', authLimiter, async (req, res) => {
  const input = VerifyEmailOtpSchema.parse(req.body);
  await consumeVerifiedEmailOtp(input.email, input.purpose, input.code);

  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user || user.isSuspended) {
    throw new UnauthorizedError('Account not found or suspended');
  }

  const verifiedUser = await prisma.user.update({
    where: { id: user.id },
    data: { emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
  });

  invalidateAuthCacheForUser(verifiedUser.id);
  await reconcileContactsForTargetUser(verifiedUser.id);

  const { csrfToken, accessToken, refreshToken } = await issueSessionTokens(res, verifiedUser, req);
  res.json({
    ok: true,
    user: serializeUser(verifiedUser, true),
    ...(csrfToken ? { csrfToken } : {}),
    ...(accessToken ? { accessToken, refreshToken } : {}),
  });
});

authRouter.post('/email/change-pending', otpLimiter, async (req, res) => {
  const input = ChangePendingEmailSchema.parse(req.body);
  if (input.currentEmail === input.newEmail) {
    throw new BadRequestError('Enter a different email address');
  }
  const [currentUser, taken] = await Promise.all([
    prisma.user.findUnique({ where: { email: input.currentEmail } }),
    prisma.user.findUnique({ where: { email: input.newEmail }, select: { id: true } }),
  ]);

  if (!currentUser || currentUser.isSuspended) {
    throw new UnauthorizedError('Account not found');
  }
  if (currentUser.emailVerifiedAt) {
    throw new BadRequestError('Verified accounts must change email from Account Settings', 'ALREADY_VERIFIED');
  }

  const hasValidToken = Boolean(
    input.pendingToken && verifyPendingEmailToken(input.pendingToken, currentUser.id, input.currentEmail),
  );
  const hasValidPassword = Boolean(
    input.password && currentUser.passwordHash && (await verifyPassword(input.password, currentUser.passwordHash)),
  );
  if (!hasValidToken && !hasValidPassword) {
    throw new UnauthorizedError(
      'Verification session expired. Sign in again or enter your password to change this email.',
      'PENDING_AUTH_REQUIRED',
    );
  }

  if (env.NODE_ENV !== 'test') {
    const cooldownSince = new Date(Date.now() - 60_000);
    const recent = await prisma.otpChallenge.findFirst({
      where: {
        channel: 'EMAIL',
        userId: currentUser.id,
        purpose: 'VERIFY_EMAIL',
        createdAt: { gt: cooldownSince },
      },
      select: { id: true },
    });
    if (recent) {
      throw new AppError(429, 'Please wait 60 seconds before requesting another verification code.', 'OTP_COOLDOWN');
    }
  }

  if (taken) {
    throw new ConflictError('An account with this email already exists', 'EMAIL_TAKEN');
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.otpChallenge.updateMany({
      where: { email: input.currentEmail, channel: 'EMAIL', consumedAt: null },
      data: { consumedAt: new Date() },
    });
    return tx.user.update({
      where: { id: currentUser.id },
      data: { email: input.newEmail },
    });
  });

  const info = await issueEmailOtpChallenge({
    email: input.newEmail,
    displayName: updated.displayName,
    purpose: 'VERIFY_EMAIL',
    userId: updated.id,
    ipAddress: req.ip,
  });

  res.json({
    ok: true,
    maskedEmail: maskEmailAddress(input.newEmail),
    expiresAt: info.expiresAt,
    pendingToken: signPendingEmailToken(updated.id, input.newEmail),
    user: serializeUser(updated, true),
  });
});

authRouter.post('/email/change/request', requireAuth, otpLimiter, async (req, res) => {
  const input = RequestEmailChangeSchema.parse(req.body);
  const currentUser = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });

  if (currentUser.passwordHash) {
    if (!input.password || !(await verifyPassword(input.password, currentUser.passwordHash))) {
      throw new UnauthorizedError('Invalid password confirmation', 'INVALID_CREDENTIALS');
    }
  }

  const taken = await prisma.user.findUnique({ where: { email: input.newEmail }, select: { id: true } });
  if (taken && taken.id !== currentUser.id) {
    throw new ConflictError('An account with this email already exists', 'EMAIL_TAKEN');
  }

  const info = await issueEmailOtpChallenge({
    email: input.newEmail,
    displayName: currentUser.displayName,
    purpose: 'CHANGE_EMAIL',
    userId: currentUser.id,
    ipAddress: req.ip,
  });

  res.json({ ok: true, maskedEmail: maskEmailAddress(input.newEmail), expiresAt: info.expiresAt });
});

authRouter.post('/email/change/confirm', requireAuth, authLimiter, async (req, res) => {
  const input = ConfirmEmailChangeSchema.parse(req.body);
  await consumeVerifiedEmailOtp(input.newEmail, 'CHANGE_EMAIL', input.code);

  const taken = await prisma.user.findUnique({ where: { email: input.newEmail }, select: { id: true } });
  if (taken && taken.id !== req.user!.id) {
    throw new ConflictError('An account with this email already exists', 'EMAIL_TAKEN');
  }

  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data: { email: input.newEmail, emailVerifiedAt: new Date() },
  });

  invalidateAuthCacheForUser(updated.id);
  invalidateAuthCacheForUser(updated.id);
  await reconcileContactsForTargetUser(updated.id);

  res.json({ ok: true, user: serializeUser(updated, true) });
});

authRouter.post('/credentials/set', requireAuth, authLimiter, async (req, res) => {
  const input = SetCredentialSchema.parse(req.body);
  const currentUser = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });

  if (currentUser.passwordHash) {
    if (!input.currentPassword || !(await verifyPassword(input.currentPassword, currentUser.passwordHash))) {
      throw new UnauthorizedError('Current password is incorrect', 'INVALID_CREDENTIALS', {
        fieldErrors: { currentPassword: ['Current password is incorrect'] },
      });
    }
  }

  if (input.email && input.email !== currentUser.email) {
    const taken = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
    if (taken && taken.id !== currentUser.id) {
      throw new ConflictError('An account with this email already exists', 'EMAIL_TAKEN', {
        fieldErrors: { email: ['An account with this email already exists'] },
      });
    }
  }

  await checkPasswordNotCompromised(input.password, {
    email: input.email ?? currentUser.email ?? undefined,
    displayName: currentUser.displayName,
    phoneNumber: currentUser.phoneNumber ?? undefined,
  });

  const nextPasswordHash = await hashPassword(input.password);
  const updated = await prisma.user.update({
    where: { id: currentUser.id },
    data: {
      passwordHash: nextPasswordHash,
      ...(input.email && !currentUser.email ? { email: input.email, emailVerifiedAt: null } : {}),
    },
  });
  invalidateAuthCacheForUser(updated.id);

  let otpExpiresAt: string | undefined;
  if (input.email && !currentUser.email) {
    const info = await issueEmailOtpChallenge({
      email: input.email,
      displayName: updated.displayName,
      purpose: 'VERIFY_EMAIL',
      userId: updated.id,
      ipAddress: req.ip,
    });
    otpExpiresAt = info.expiresAt;
  }

  res.json({
    ok: true,
    user: serializeUser(updated, true),
    ...(otpExpiresAt ? { requiresEmailVerification: true, otpExpiresAt } : {}),
  });
});

authRouter.post('/verify-email', async (req, res) => {
  const { token } = VerifyEmailSchema.parse(req.body);
  const record = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });

  if (!record || record.type !== 'VERIFY_EMAIL' || record.usedAt || record.expiresAt < new Date()) {
    throw new BadRequestError('Invalid or expired verification token', 'INVALID_TOKEN');
  }

  await prisma.$transaction([
    prisma.authToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } }),
  ]);

  invalidateAuthCacheForUser(record.userId);
  await reconcileContactsForTargetUser(record.userId);

  res.json({ ok: true });
});

authRouter.post('/resend-verification', requireAuth, otpLimiter, async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!user.email) {
    throw new BadRequestError('Add an email address on your profile first', 'NO_EMAIL_CONFIGURED');
  }
  if (user.emailVerifiedAt) {
    res.json({ ok: true, alreadyVerified: true });
    return;
  }

  if (env.NODE_ENV !== 'test') {
    const cooldownSince = new Date(Date.now() - 60_000);
    const recent = await prisma.otpChallenge.findFirst({
      where: {
        channel: 'EMAIL',
        email: user.email,
        purpose: 'VERIFY_EMAIL',
        createdAt: { gt: cooldownSince },
      },
      select: { id: true },
    });
    if (recent) {
      throw new AppError(429, 'Please wait 60 seconds before requesting another verification code.', 'OTP_COOLDOWN');
    }
  }

  const info = await issueEmailOtpChallenge({
    email: user.email,
    displayName: user.displayName,
    purpose: 'VERIFY_EMAIL',
    userId: user.id,
    ipAddress: req.ip,
  });

  res.json({ ok: true, expiresAt: info.expiresAt, maskedEmail: maskEmailAddress(user.email) });
});

authRouter.post('/forgot-password', authLimiter, async (req, res) => {
  const { email } = ForgotPasswordSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email } });

  if (user && user.email && !user.isSuspended) {
    const rawToken = generateOpaqueToken(24);
    await prisma.authToken.create({
      data: {
        userId: user.id,
        type: 'RESET_PASSWORD',
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const resetUrl = `${env.APP_ORIGIN.split(',')[0]}/reset-password?token=${rawToken}`;
    await sendEmail({
      to: user.email,
      subject: 'Reset your CampusChat password',
      text: `Reset your password with token: ${rawToken}\nLink: ${resetUrl}\nExpires in 60 minutes.`,
      html: `<p>Reset your password: <a href="${resetUrl}">${resetUrl}</a></p><p>Token: <code>${rawToken}</code></p>`,
    });
  }

  // Always return uniform response to prevent account enumeration
  res.json({ ok: true, message: 'If an account exists for that email, reset instructions were sent.' });
});

authRouter.post('/reset-password', authLimiter, async (req, res) => {
  const { token, password } = ResetPasswordSchema.parse(req.body);
  const record = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { select: { email: true, displayName: true, phoneNumber: true } } },
  });

  if (!record || record.type !== 'RESET_PASSWORD' || record.usedAt || record.expiresAt < new Date()) {
    throw new BadRequestError('Invalid or expired reset token', 'INVALID_TOKEN', {
      fieldErrors: { token: ['Invalid or expired reset token'] },
    });
  }

  await checkPasswordNotCompromised(password, {
    email: record.user.email ?? undefined,
    displayName: record.user.displayName,
    phoneNumber: record.user.phoneNumber ?? undefined,
  });

  const passwordHash = await hashPassword(password);

  await prisma.$transaction([
    prisma.authToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.session.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  clearAuthCookies(res);
  invalidateAuthCacheForUser(record.userId);
  getSocketServer()?.in(`user:${record.userId}`).disconnectSockets(true);
  res.json({ ok: true });
});

if (env.NODE_ENV === 'test') {
  authRouter.get('/__test/last-email-otp', (req, res) => {
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    if (!email) {
      res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'email query parameter is required' } });
      return;
    }
    const matching = [...capturedTestEmails].reverse().find((item) => item.to.toLowerCase() === email);
    const codeMatch = matching?.text.match(/\b(\d{6})\b/);
    if (!matching || !codeMatch) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No OTP email captured for recipient' } });
      return;
    }
    res.json({ email, code: codeMatch[1] });
  });
}
