import { Router } from 'express';
import { DeleteAccountSchema, RegisterPushTokenSchema, UpdateProfileSchema } from '@mca/shared';
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from '../lib/errors.js';
import { clearAuthCookies } from '../lib/jwt.js';
import { verifyPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import { hashOtpCode } from '../lib/sms.js';
import { publicUserSelect, serializeUser } from '../lib/serializers.js';
import {
  invalidateAuthCacheForUser,
  isVerificationRequired,
  requireAuth,
  requireVerifiedEmail,
} from '../middleware/auth.js';
import { reconcileContactsForTargetUser } from '../services/contactsReconcile.js';
import { getSocketServer } from '../services/messaging.js';
import { isBlockedBetween } from '../services/permissions.js';
import { emitScopedPresence, isUserOnline } from '../services/presence.js';
import { deleteStoredObject } from '../services/storage.js';

export const usersRouter = Router();

usersRouter.use(requireAuth, requireVerifiedEmail);

usersRouter.get('/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const communityId = String(req.query.communityId ?? '').trim();
  const currentUserId = req.user!.id;

  const [blocks, myContacts, myMemberships] = await Promise.all([
    prisma.userBlock.findMany({
      where: {
        OR: [{ blockerId: currentUserId }, { blockedId: currentUserId }],
      },
      select: { blockerId: true, blockedId: true },
    }),
    prisma.contact.findMany({
      where: { ownerId: currentUserId, contactUserId: { not: null } },
      select: { contactUserId: true },
    }),
    prisma.communityMember.findMany({
      where: {
        userId: currentUserId,
        status: 'ACTIVE',
        ...(communityId ? { communityId } : {}),
      },
      select: { communityId: true },
    }),
  ]);

  const excludedIds = new Set<string>([currentUserId]);
  for (const b of blocks) {
    excludedIds.add(b.blockerId);
    excludedIds.add(b.blockedId);
  }

  const contactIds = myContacts
    .map((c) => c.contactUserId!)
    .filter((id) => !excludedIds.has(id));
  const sharedCommunityIds = myMemberships.map((m) => m.communityId);

  const cleanedDigits = q.replace(/[\s()-]/g, '');
  const exactHandle = q.replace(/^@/, '').toLowerCase();
  const exactPhoneMatch = /^\+[1-9]\d{6,14}$/.test(cleanedDigits);

  // Never dump global directory when q is empty; return saved CampusChat Contacts cleanly.
  if (!q) {
    if (contactIds.length === 0) {
      res.json({ users: [] });
      return;
    }
    const contactUsers = await prisma.user.findMany({
      where: {
        id: { in: contactIds },
        isSuspended: false,
        ...(isVerificationRequired()
          ? { OR: [{ emailVerifiedAt: { not: null } }, { phoneVerifiedAt: { not: null } }] }
          : {}),
      },
      take: 50,
      orderBy: { displayName: 'asc' },
      select: publicUserSelect,
    });
    res.json({ users: contactUsers.map((u) => serializeUser(u)) });
    return;
  }

  const users = await prisma.user.findMany({
    where: {
      isSuspended: false,
      id: { notIn: Array.from(excludedIds) },
      AND: [
        ...(isVerificationRequired()
          ? [{ OR: [{ emailVerifiedAt: { not: null } }, { phoneVerifiedAt: { not: null } }] }]
          : []),
        {
          OR: [
            ...(contactIds.length > 0
              ? [
                  {
                    id: { in: contactIds },
                    OR: [
                      { displayName: { contains: q, mode: 'insensitive' as const } },
                      { username: { contains: q, mode: 'insensitive' as const } },
                    ],
                  },
                ]
              : []),
            ...(sharedCommunityIds.length > 0
              ? [
                  {
                    communityMemberships: {
                      some: { communityId: { in: sharedCommunityIds }, status: 'ACTIVE' as const },
                    },
                    OR: [
                      { displayName: { contains: q, mode: 'insensitive' as const } },
                      { username: { contains: q, mode: 'insensitive' as const } },
                    ],
                  },
                ]
              : []),
            ...(exactHandle.length >= 3 ? [{ username: exactHandle }] : []),
            ...(exactPhoneMatch
              ? [
                  {
                    phoneDiscoverable: true,
                    phoneVerifiedAt: { not: null },
                    phoneNumber: cleanedDigits,
                  },
                ]
              : []),
          ],
        },
      ],
    },
    take: 25,
    orderBy: { displayName: 'asc' },
    select: publicUserSelect,
  });

  res.json({ users: users.map((u) => serializeUser(u)) });
});

usersRouter.get('/me/storage', async (req, res) => {
  const [user, agg] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: req.user!.id },
      select: { storageQuotaBytes: true },
    }),
    prisma.attachment.aggregate({
      where: { uploaderId: req.user!.id },
      _sum: { sizeBytes: true },
    }),
  ]);

  res.json({
    storageQuotaBytes: user.storageQuotaBytes,
    storageUsedBytes: agg._sum.sizeBytes ?? 0,
  });
});

usersRouter.post('/push-token', async (req, res) => {
  const input = RegisterPushTokenSchema.parse(req.body);
  const record = await prisma.devicePushToken.upsert({
    where: { token: input.token },
    create: {
      userId: req.user!.id,
      token: input.token,
      platform: input.platform,
    },
    update: {
      userId: req.user!.id,
      platform: input.platform,
    },
  });
  res.status(201).json({ pushToken: record });
});

usersRouter.delete('/push-token', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  if (token) {
    await prisma.devicePushToken.deleteMany({
      where: { userId: req.user!.id, token },
    });
  }
  res.json({ ok: true });
});

usersRouter.get('/:id', async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.params.id },
    select: { ...publicUserSelect, isSuspended: true },
  });
  if (!user || user.isSuspended) {
    throw new NotFoundError('User not found');
  }
  if (await isBlockedBetween(req.user!.id, user.id)) {
    throw new ForbiddenError('Cannot access this user profile', 'USER_BLOCKED');
  }
  res.json({ user: serializeUser(user) });
});

usersRouter.patch('/me', async (req, res) => {
  const input = UpdateProfileSchema.parse(req.body);

  if (input.avatarUrl !== undefined && input.avatarUrl !== null) {
    const trimmedAvatar = input.avatarUrl.trim();
    const isValidAvatar =
      trimmedAvatar.startsWith('/api/v1/uploads/files/') ||
      /^https?:\/\/\S+$/i.test(trimmedAvatar);
    if (!isValidAvatar) {
      throw new BadRequestError('Invalid profile photo URL', 'VALIDATION_ERROR', {
        fieldErrors: { avatarUrl: ['Upload a valid image file or provide an https:// URL'] },
      });
    }
  }

  const existing = await prisma.user.findUniqueOrThrow({
    where: { id: req.user!.id },
    select: { notificationPreferences: true },
  });

  const mergedPrefs =
    input.notificationPreferences !== undefined
      ? {
          ...(existing.notificationPreferences && typeof existing.notificationPreferences === 'object'
            ? (existing.notificationPreferences as Record<string, unknown>)
            : {}),
          ...input.notificationPreferences,
        }
      : undefined;

  // Note: academicRole / platformRole / isVerifiedFaculty cannot be modified via profile updates
  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data: {
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.institution !== undefined ? { institution: input.institution } : {}),
      ...(input.department !== undefined ? { department: input.department } : {}),
      ...(input.graduationYear !== undefined ? { graduationYear: input.graduationYear } : {}),
      ...(input.bio !== undefined ? { bio: input.bio } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      ...(input.showOnlineStatus !== undefined ? { showOnlineStatus: input.showOnlineStatus } : {}),
      ...(input.allowDirectMessages !== undefined
        ? { allowDirectMessages: input.allowDirectMessages }
        : {}),
      ...(input.phoneDiscoverable !== undefined
        ? { phoneDiscoverable: input.phoneDiscoverable }
        : {}),
      ...(input.readReceiptsEnabled !== undefined
        ? { readReceiptsEnabled: input.readReceiptsEnabled }
        : {}),
      ...(input.groupInvitePolicy !== undefined
        ? { groupInvitePolicy: input.groupInvitePolicy }
        : {}),
      ...(input.examModeEnabled !== undefined ? { examModeEnabled: input.examModeEnabled } : {}),
      ...(input.hideNotificationPreviews !== undefined
        ? { hideNotificationPreviews: input.hideNotificationPreviews }
        : {}),
      ...(mergedPrefs !== undefined ? { notificationPreferences: mergedPrefs } : {}),
    },
  });

  const agg = await prisma.attachment.aggregate({
    where: { uploaderId: updated.id },
    _sum: { sizeBytes: true },
  });

  if (input.showOnlineStatus !== undefined) {
    const io = getSocketServer();
    if (io) {
      await emitScopedPresence(
        io,
        updated.id,
        updated.showOnlineStatus && isUserOnline(updated.id) ? 'ONLINE' : 'OFFLINE',
        (updated.lastSeenAt ?? new Date()).toISOString(),
      );
    }
  }

  if (input.phoneDiscoverable !== undefined) {
    await reconcileContactsForTargetUser(updated.id);
  }

  if (input.avatarUrl !== undefined || input.displayName !== undefined) {
    const io = getSocketServer();
    if (io) {
      io.to(`user:${updated.id}`).emit('profile:updated', {
        userId: updated.id,
        avatarUrl: updated.avatarUrl,
        displayName: updated.displayName,
      });
      const memberships = await prisma.conversationParticipant.findMany({
        where: { userId: updated.id },
        select: { conversationId: true },
      });
      for (const m of memberships) {
        io.to(`conv:${m.conversationId}`).emit('conversation:updated', {
          conversationId: m.conversationId,
        });
      }
    }
  }

  invalidateAuthCacheForUser(updated.id);
  res.json({ user: serializeUser(updated, true, agg._sum.sizeBytes ?? 0) });
});

usersRouter.delete('/me', async (req, res) => {
  const { password, otpCode } = DeleteAccountSchema.parse(req.body);
  const userId = req.user!.id;

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.passwordHash) {
    if (!password || !(await verifyPassword(password, user.passwordHash))) {
      throw new UnauthorizedError('Invalid password confirmation', 'INVALID_CREDENTIALS');
    }
  } else if (user.phoneNumber && otpCode) {
    const challenge = await prisma.otpChallenge.findFirst({
      where: {
        phoneNumber: user.phoneNumber,
        purpose: 'RECOVERY',
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge || challenge.codeHash !== hashOtpCode(user.phoneNumber, 'RECOVERY', otpCode)) {
      throw new UnauthorizedError('Invalid OTP confirmation', 'INVALID_OTP');
    }
    await prisma.otpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } });
  } else {
    throw new UnauthorizedError('Password or OTP confirmation required', 'INVALID_CREDENTIALS');
  }

  // Clean up stored attachments (local or private S3/R2) owned by this user
  const attachments = await prisma.attachment.findMany({
    where: { uploaderId: userId },
    select: { storageKey: true },
  });
  for (const att of attachments) {
    await deleteStoredObject(att.storageKey);
  }

  invalidateAuthCacheForUser(userId);
  getSocketServer()?.in(`user:${userId}`).disconnectSockets(true);
  await prisma.user.delete({ where: { id: userId } });
  clearAuthCookies(res);
  res.json({ ok: true });
});
