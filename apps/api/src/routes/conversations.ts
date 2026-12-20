import crypto from 'node:crypto';
import { Router } from 'express';
import {
  AddParticipantsSchema,
  BulkMessagesActionSchema,
  CreateDirectConversationSchema,
  CreateGroupConversationSchema,
  CreateGroupInviteSchema,
  CreatePollSchema,
  EditMessageSchema,
  ForwardMessageSchema,
  JoinGroupByCodeSchema,
  MarkReadSchema,
  SaveDraftSchema,
  SendMessageSchema,
  ToggleReactionSchema,
  TransferGroupOwnershipSchema,
  UpdateConversationPreferencesSchema,
  UpdateConversationSchema,
  UpdateGroupParticipantRoleSchema,
  VotePollSchema,
} from '@mca/shared';
import { BadRequestError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import {
  groupReactions,
  publicUserSelect,
  serializeConversation,
  serializeGroupInvite,
  serializeMessage,
  serializePoll,
} from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { createPersistedMessage, fullMessageInclude, getSocketServer } from '../services/messaging.js';
import { dispatchNotifications } from '../services/notifications.js';
import { isUserOnline } from '../services/presence.js';
import {
  assertConversationAccess,
  COMMUNITY_MANAGER_ROLES,
  isBlockedBetween,
} from '../services/permissions.js';
import { buildStorageKey, cloneStoredFile } from '../services/storage.js';

export const conversationsRouter = Router();
conversationsRouter.use(requireAuth, requireVerifiedEmail);

const conversationInclude = {
  community: { select: { id: true, name: true } },
  participants: {
    include: { user: { select: publicUserSelect } },
  },
  messages: {
    take: 1,
    orderBy: { createdAt: 'desc' as const },
    include: fullMessageInclude,
  },
} as const;

async function computeUnreadCount(
  conversationId: string,
  userId: string,
  lastReadAt: Date | null,
  clearedAt: Date | null,
  markedUnread = false,
): Promise<number> {
  const after =
    lastReadAt && clearedAt
      ? lastReadAt > clearedAt
        ? lastReadAt
        : clearedAt
      : lastReadAt ?? clearedAt;

  const count = await prisma.message.count({
    where: {
      conversationId,
      senderId: { not: userId },
      deletedAt: null,
      deletions: { none: { userId } },
      ...(after ? { createdAt: { gt: after } } : {}),
    },
  });
  return count === 0 && markedUnread ? 1 : count;
}

conversationsRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const includeArchived = req.query.includeArchived === 'true';

  const participations = await prisma.conversationParticipant.findMany({
    where: {
      userId,
      deletedAt: null,
      ...(includeArchived ? {} : { archivedAt: null }),
    },
    select: {
      conversationId: true,
      lastReadAt: true,
      clearedAt: true,
      pinnedAt: true,
      markedUnread: true,
    },
  });

  if (participations.length === 0) {
    res.json({ conversations: [] });
    return;
  }

  const partMap = new Map(participations.map((p) => [p.conversationId, p]));
  const convIds = participations.map((p) => p.conversationId);

  const [conversations, unreadRows, latestIdRows] = await Promise.all([
    prisma.conversation.findMany({
      where: {
        id: { in: convIds },
        type: { in: ['DIRECT', 'GROUP', 'SELF'] },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
      include: {
        community: { select: { id: true, name: true } },
        participants: {
          include: { user: { select: publicUserSelect } },
        },
      },
    }),
    prisma.$queryRaw<Array<{ conversationId: string; cnt: number }>>`
      SELECT m."conversationId"::text AS "conversationId", COUNT(*)::int AS cnt
      FROM "Message" m
      INNER JOIN "ConversationParticipant" cp
        ON cp."conversationId" = m."conversationId" AND cp."userId" = ${userId}::uuid
      WHERE m."conversationId" = ANY(${convIds}::uuid[])
        AND m."senderId" <> ${userId}::uuid
        AND m."deletedAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "MessageDeletion" md
          WHERE md."messageId" = m.id AND md."userId" = ${userId}::uuid
        )
        AND (
          COALESCE(GREATEST(cp."lastReadAt", cp."clearedAt"), cp."lastReadAt", cp."clearedAt") IS NULL
          OR m."createdAt" > COALESCE(GREATEST(cp."lastReadAt", cp."clearedAt"), cp."lastReadAt", cp."clearedAt")
        )
      GROUP BY m."conversationId"
    `,
    prisma.$queryRaw<Array<{ id: string; conversationId: string }>>`
      SELECT DISTINCT ON (m."conversationId") m.id::text AS id, m."conversationId"::text AS "conversationId"
      FROM "Message" m
      INNER JOIN "ConversationParticipant" cp
        ON cp."conversationId" = m."conversationId" AND cp."userId" = ${userId}::uuid
      WHERE m."conversationId" = ANY(${convIds}::uuid[])
        AND NOT EXISTS (
          SELECT 1 FROM "MessageDeletion" md
          WHERE md."messageId" = m.id AND md."userId" = ${userId}::uuid
        )
        AND (cp."clearedAt" IS NULL OR m."createdAt" > cp."clearedAt")
      ORDER BY m."conversationId", m."createdAt" DESC
    `,
  ]);

  const unreadMap = new Map(unreadRows.map((r) => [r.conversationId, r.cnt]));
  const latestMsgIds = latestIdRows.map((r) => r.id);
  const latestMsgs = latestMsgIds.length
    ? await prisma.message.findMany({
        where: { id: { in: latestMsgIds } },
        include: fullMessageInclude,
      })
    : [];
  const latestMsgByConv = new Map(latestMsgs.map((m) => [m.conversationId, m]));

  const result = conversations.map((conv) => {
    const part = partMap.get(conv.id);
    const unreadRaw = unreadMap.get(conv.id) ?? 0;
    const unread = unreadRaw === 0 && part?.markedUnread ? 1 : unreadRaw;
    const latestMsg = latestMsgByConv.get(conv.id);
    return serializeConversation(
      { ...conv, messages: latestMsg ? [latestMsg] : [] },
      unread,
      userId,
    );
  });

  result.sort((a, b) => {
    const pinA = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
    const pinB = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
    if (pinA !== pinB) return pinB - pinA;
    const timeA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const timeB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    return timeB - timeA;
  });

  res.json({ conversations: result });
});

conversationsRouter.post('/self', async (req, res) => {
  const userId = req.user!.id;
  const directKey = `self:${userId}`;

  let conversation = await prisma.conversation.findUnique({
    where: { directKey },
    include: conversationInclude,
  });

  if (!conversation) {
    try {
      conversation = await prisma.conversation.create({
        data: {
          type: 'SELF',
          title: 'Saved Messages',
          description: 'Your private space for study notes, links, and files.',
          directKey,
          isPrivate: true,
          createdById: userId,
          participants: {
            create: [{ userId, role: 'ADMIN' }],
          },
        },
        include: conversationInclude,
      });
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002') {
        conversation = await prisma.conversation.findUniqueOrThrow({
          where: { directKey },
          include: conversationInclude,
        });
      } else {
        throw err;
      }
    }
  } else {
    await prisma.conversationParticipant.updateMany({
      where: { conversationId: conversation.id, userId },
      data: { deletedAt: null, archivedAt: null },
    });
  }

  getSocketServer()?.in(`user:${userId}`).socketsJoin(`conv:${conversation.id}`);
  res.status(201).json({ conversation: serializeConversation(conversation, 0, userId) });
});

conversationsRouter.post('/direct', async (req, res) => {
  const { targetUserId } = CreateDirectConversationSchema.parse(req.body);
  const userId = req.user!.id;

  if (targetUserId === userId) {
    throw new BadRequestError('Cannot start a direct conversation with yourself');
  }

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      isSuspended: true,
      allowDirectMessages: true,
      showOnlineStatus: true,
      lastSeenAt: true,
    },
  });
  if (!target || target.isSuspended) {
    throw new NotFoundError('Target user not found');
  }

  if (!target.allowDirectMessages) {
    throw new ForbiddenError('This user has disabled direct messages in privacy settings', 'DM_DISABLED');
  }

  if (await isBlockedBetween(userId, targetUserId)) {
    throw new ForbiddenError('Cannot message this user due to a block', 'USER_BLOCKED');
  }

  const [a, b] = [userId, targetUserId].sort();
  const directKey = `${a}:${b}`;

  let conversation = await prisma.conversation.findUnique({
    where: { directKey },
    include: conversationInclude,
  });

  if (!conversation) {
    try {
      conversation = await prisma.conversation.create({
        data: {
          type: 'DIRECT',
          directKey,
          createdById: userId,
          participants: {
            create: [
              { userId, role: 'MEMBER' },
              { userId: targetUserId, role: 'MEMBER' },
            ],
          },
        },
        include: conversationInclude,
      });
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002') {
        conversation = await prisma.conversation.findUniqueOrThrow({
          where: { directKey },
          include: conversationInclude,
        });
      } else {
        throw err;
      }
    }
  } else {
    // Reopen DM cleanly if previously archived or locally deleted
    await prisma.conversationParticipant.updateMany({
      where: {
        conversationId: conversation.id,
        userId,
        OR: [{ archivedAt: { not: null } }, { deletedAt: { not: null } }],
      },
      data: { archivedAt: null, deletedAt: null },
    });
  }

  const io = getSocketServer();
  if (io) {
    io.in(`user:${userId}`).socketsJoin(`conv:${conversation.id}`);
    io.in(`user:${targetUserId}`).socketsJoin(`conv:${conversation.id}`);
    io.to(`user:${targetUserId}`).emit('conversation:updated', { conversationId: conversation.id });
    if (target.showOnlineStatus && isUserOnline(targetUserId)) {
      io.to(`user:${userId}`).emit('presence:update', {
        userId: targetUserId,
        status: 'ONLINE',
        lastSeenAt: (target.lastSeenAt ?? new Date()).toISOString(),
      });
    }
  }

  res.status(201).json({ conversation: serializeConversation(conversation, 0, userId) });
});

conversationsRouter.post('/group', async (req, res) => {
  const input = CreateGroupConversationSchema.parse(req.body);
  const userId = req.user!.id;

  const uniqueMembers = Array.from(new Set(input.participantIds.filter((id) => id !== userId)));
  if (uniqueMembers.length > 0) {
    const validUsers = await prisma.user.findMany({
      where: { id: { in: uniqueMembers }, isSuspended: false },
      select: { id: true, groupInvitePolicy: true },
    });
    if (validUsers.length !== uniqueMembers.length) {
      throw new BadRequestError('One or more selected participants do not exist');
    }

    for (const target of validUsers) {
      if (await isBlockedBetween(userId, target.id)) {
        throw new ForbiddenError('Cannot create a group with a blocked user');
      }
      if (target.groupInvitePolicy === 'NOBODY') {
        throw new ForbiddenError('A selected user does not allow group invitations');
      }
      if (target.groupInvitePolicy === 'CONTACTS') {
        const hasContact = await prisma.contact.findFirst({
          where: { ownerId: target.id, contactUserId: userId },
          select: { id: true },
        });
        if (!hasContact) {
          throw new ForbiddenError('A selected user only allows contacts to add them to groups');
        }
      }
    }
  }

  const conversation = await prisma.conversation.create({
    data: {
      type: 'GROUP',
      title: input.title,
      description: input.description ?? null,
      avatarUrl: input.avatarUrl ?? null,
      createdById: userId,
      ownerId: userId,
      participants: {
        create: [
          { userId, role: 'ADMIN' },
          ...uniqueMembers.map((id) => ({ userId: id, role: 'MEMBER' as const })),
        ],
      },
    },
    include: conversationInclude,
  });

  const io = getSocketServer();
  if (io) {
    io.in(`user:${userId}`).socketsJoin(`conv:${conversation.id}`);
    for (const memberId of uniqueMembers) {
      io.in(`user:${memberId}`).socketsJoin(`conv:${conversation.id}`);
      io.to(`user:${memberId}`).emit('conversation:updated', { conversationId: conversation.id });
    }
  }

  if (uniqueMembers.length > 0) {
    await dispatchNotifications({
      recipientIds: uniqueMembers,
      excludeUserId: userId,
      type: 'GROUP_MESSAGE',
      title: `Added to ${conversation.title || 'group chat'}`,
      body: 'You were added to a group conversation.',
      linkUrl: `/chats?conversationId=${conversation.id}`,
      metadata: { conversationId: conversation.id },
    });
  }

  res.status(201).json({ conversation: serializeConversation(conversation, 0, userId) });
});

conversationsRouter.post('/join-by-code', async (req, res) => {
  const { code } = JoinGroupByCodeSchema.parse(req.body);
  const userId = req.user!.id;

  const invite = await prisma.groupInvite.findUnique({
    where: { code },
    include: {
      conversation: {
        select: { id: true, type: true, ownerId: true, createdById: true, title: true },
      },
    },
  });

  if (!invite || invite.revokedAt || invite.conversation.type !== 'GROUP') {
    throw new NotFoundError('Group invite link is invalid or revoked');
  }
  if (invite.expiresAt && invite.expiresAt < new Date()) {
    throw new BadRequestError('Group invite link has expired', 'INVITE_EXPIRED');
  }
  if (invite.maxUses !== null && invite.useCount >= invite.maxUses) {
    throw new BadRequestError('Group invite link usage limit reached', 'INVITE_EXHAUSTED');
  }

  const anchorUserId = invite.conversation.ownerId ?? invite.createdById;
  if (anchorUserId && (await isBlockedBetween(userId, anchorUserId))) {
    throw new ForbiddenError('Cannot join this group', 'USER_BLOCKED');
  }

  const existing = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: invite.conversationId, userId } },
  });

  if (!existing) {
    await prisma.$transaction([
      prisma.groupInvite.update({
        where: { id: invite.id },
        data: { useCount: { increment: 1 } },
      }),
      prisma.conversationParticipant.create({
        data: {
          conversationId: invite.conversationId,
          userId,
          role: 'MEMBER',
        },
      }),
    ]);
  }

  const updated = await prisma.conversation.findUniqueOrThrow({
    where: { id: invite.conversationId },
    include: conversationInclude,
  });

  const io = getSocketServer();
  if (io) {
    io.in(`user:${userId}`).socketsJoin(`conv:${invite.conversationId}`);
    io.to(`conv:${invite.conversationId}`).emit('conversation:updated', {
      conversationId: invite.conversationId,
    });
  }

  res.json({ conversation: serializeConversation(updated, 0, userId) });
});

conversationsRouter.get('/:id', async (req, res) => {
  const userId = req.user!.id;
  await assertConversationAccess(userId, req.params.id);

  const conv = await prisma.conversation.findUniqueOrThrow({
    where: { id: req.params.id },
    include: conversationInclude,
  });

  const participant = conv.participants.find((p) => p.userId === userId);
  const unread = await computeUnreadCount(
    conv.id,
    userId,
    participant?.lastReadAt ?? null,
    participant?.clearedAt ?? null,
    participant?.markedUnread ?? false,
  );
  res.json({ conversation: serializeConversation(conv, unread, userId) });
});

conversationsRouter.patch('/:id', async (req, res) => {
  const input = UpdateConversationSchema.parse(req.body);
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);

  if (ctx.conversation.type === 'DIRECT') {
    throw new BadRequestError('Cannot edit metadata of a direct conversation');
  }

  const isGroupAdmin = ctx.participant?.role === 'ADMIN';
  const isCommAdmin = Boolean(ctx.communityRole && COMMUNITY_MANAGER_ROLES.includes(ctx.communityRole));
  if (!isGroupAdmin && !isCommAdmin) {
    throw new ForbiddenError('Only admins can update conversation settings');
  }

  const updated = await prisma.conversation.update({
    where: { id: req.params.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      ...(input.isAnnouncementOnly !== undefined
        ? { isAnnouncementOnly: input.isAnnouncementOnly }
        : {}),
      ...(input.postingPolicy !== undefined ? { postingPolicy: input.postingPolicy } : {}),
      ...(input.membersCanInvite !== undefined
        ? { membersCanInvite: input.membersCanInvite }
        : {}),
    },
    include: conversationInclude,
  });

  getSocketServer()?.to(`conv:${updated.id}`).emit('conversation:updated', { conversationId: updated.id });
  res.json({ conversation: serializeConversation(updated, 0, userId) });
});

conversationsRouter.patch('/:id/preferences', async (req, res) => {
  const input = UpdateConversationPreferencesSchema.parse(req.body);
  const userId = req.user!.id;
  await assertConversationAccess(userId, req.params.id);

  if (input.pinned === true) {
    const pinnedCount = await prisma.conversationParticipant.count({
      where: {
        userId,
        pinnedAt: { not: null },
        conversationId: { not: req.params.id },
      },
    });
    if (pinnedCount >= 5) {
      throw new BadRequestError('You can pin up to 5 conversations at once', 'PIN_LIMIT_REACHED');
    }
  }

  const updated = await prisma.conversationParticipant.update({
    where: { conversationId_userId: { conversationId: req.params.id, userId } },
    data: {
      ...(input.notificationsMuted !== undefined ? { notificationsMuted: input.notificationsMuted } : {}),
      ...(input.mutedUntil !== undefined
        ? { mutedUntil: input.mutedUntil ? new Date(input.mutedUntil) : null }
        : {}),
      ...(input.pinned !== undefined ? { pinnedAt: input.pinned ? new Date() : null } : {}),
      ...(input.markedUnread !== undefined ? { markedUnread: input.markedUnread } : {}),
      ...(input.archived !== undefined ? { archivedAt: input.archived ? new Date() : null } : {}),
    },
  });

  res.json({
    notificationsMuted: updated.notificationsMuted,
    mutedUntil: updated.mutedUntil ? updated.mutedUntil.toISOString() : null,
    pinnedAt: updated.pinnedAt ? updated.pinnedAt.toISOString() : null,
    markedUnread: updated.markedUnread,
    archivedAt: updated.archivedAt ? updated.archivedAt.toISOString() : null,
  });
});

conversationsRouter.put('/:id/draft', async (req, res) => {
  const { draftBody } = SaveDraftSchema.parse(req.body);
  const userId = req.user!.id;
  await assertConversationAccess(userId, req.params.id);

  const trimmed = draftBody && draftBody.trim().length > 0 ? draftBody : null;
  await prisma.conversationParticipant.updateMany({
    where: { conversationId: req.params.id, userId },
    data: { draftBody: trimmed, draftUpdatedAt: trimmed ? new Date() : null },
  });

  res.json({ draftBody: trimmed });
});

conversationsRouter.post('/:id/clear', async (req, res) => {
  const userId = req.user!.id;
  await assertConversationAccess(userId, req.params.id);
  const now = new Date();

  await prisma.conversationParticipant.updateMany({
    where: { conversationId: req.params.id, userId },
    data: { clearedAt: now, lastReadAt: now, markedUnread: false },
  });

  getSocketServer()?.to(`user:${userId}`).emit('conversation:cleared', {
    conversationId: req.params.id,
    clearedAt: now.toISOString(),
  });

  res.json({ ok: true, clearedAt: now.toISOString() });
});

conversationsRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  if (ctx.conversation.type === 'CHANNEL') {
    throw new BadRequestError('Use subject channel management to remove channels');
  }
  const now = new Date();

  await prisma.conversationParticipant.updateMany({
    where: { conversationId: req.params.id, userId },
    data: { deletedAt: now, clearedAt: now, pinnedAt: null, markedUnread: false },
  });

  getSocketServer()?.to(`user:${userId}`).emit('conversation:deleted', {
    conversationId: req.params.id,
  });

  res.json({ ok: true });
});

conversationsRouter.patch('/:id/participants/:targetUserId', async (req, res) => {
  const { role } = UpdateGroupParticipantRoleSchema.parse(req.body);
  const userId = req.user!.id;
  const targetUserId = req.params.targetUserId;
  const ctx = await assertConversationAccess(userId, req.params.id);

  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Roles can only be updated in group conversations');
  }
  if (ctx.participant?.role !== 'ADMIN') {
    throw new ForbiddenError('Only group admins can update participant roles');
  }
  const effectiveOwnerId = ctx.conversation.ownerId ?? ctx.conversation.createdById;
  if (targetUserId === effectiveOwnerId && role !== 'ADMIN') {
    throw new BadRequestError('Transfer group ownership before demoting the group owner');
  }

  await prisma.conversationParticipant.update({
    where: { conversationId_userId: { conversationId: req.params.id, userId: targetUserId } },
    data: { role },
  });

  const updated = await prisma.conversation.findUniqueOrThrow({
    where: { id: req.params.id },
    include: conversationInclude,
  });
  getSocketServer()?.to(`conv:${req.params.id}`).emit('conversation:updated', {
    conversationId: req.params.id,
  });
  res.json({ conversation: serializeConversation(updated, 0, userId) });
});

conversationsRouter.post('/:id/participants', async (req, res) => {
  const { userIds } = AddParticipantsSchema.parse(req.body);
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);

  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Participants can only be added to group conversations');
  }
  const canInvite =
    ctx.participant?.role === 'ADMIN' ||
    (Boolean(ctx.conversation.membersCanInvite) && Boolean(ctx.participant));
  if (!canInvite) {
    throw new ForbiddenError('Only group admins can add participants');
  }

  const existingParticipants = await prisma.conversationParticipant.findMany({
    where: { conversationId: req.params.id },
    select: { userId: true },
  });
  const existingSet = new Set(existingParticipants.map((p) => p.userId));
  const candidateIds = Array.from(new Set(userIds)).filter((uid) => !existingSet.has(uid));

  if (candidateIds.length > 0) {
    const validUsers = await prisma.user.findMany({
      where: { id: { in: candidateIds }, isSuspended: false },
      select: { id: true },
    });
    if (validUsers.length !== candidateIds.length) {
      throw new BadRequestError('One or more selected users were not found or are suspended');
    }

    for (const uid of candidateIds) {
      if (await isBlockedBetween(userId, uid)) {
        throw new ForbiddenError('Cannot add a blocked user to this group', 'USER_BLOCKED');
      }
    }

    await prisma.conversationParticipant.createMany({
      data: candidateIds.map((uid) => ({
        conversationId: req.params.id,
        userId: uid,
        role: 'MEMBER' as const,
      })),
      skipDuplicates: true,
    });
  }

  const updated = await prisma.conversation.findUniqueOrThrow({
    where: { id: req.params.id },
    include: conversationInclude,
  });

  if (candidateIds.length > 0) {
    const io = getSocketServer();
    if (io) {
      for (const uid of candidateIds) {
        io.in(`user:${uid}`).socketsJoin(`conv:${req.params.id}`);
        io.to(`user:${uid}`).emit('conversation:updated', { conversationId: req.params.id });
      }
      for (const uid of existingSet) {
        io.to(`user:${uid}`).emit('conversation:updated', { conversationId: req.params.id });
      }
    }

    await dispatchNotifications({
      recipientIds: candidateIds,
      excludeUserId: userId,
      type: 'GROUP_MESSAGE',
      title: `Added to ${updated.title || 'group chat'}`,
      body: 'You were added to this group conversation.',
      linkUrl: `/chats?conversationId=${updated.id}`,
      metadata: { conversationId: updated.id },
    });
  }

  res.json({ conversation: serializeConversation(updated, 0, userId) });
});

conversationsRouter.delete('/:id/participants/:targetUserId', async (req, res) => {
  const userId = req.user!.id;
  const targetUserId = req.params.targetUserId;
  const ctx = await assertConversationAccess(userId, req.params.id);

  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Participants can only be removed from group conversations');
  }
  if (targetUserId !== userId && ctx.participant?.role !== 'ADMIN') {
    throw new ForbiddenError('Only group admins can remove other participants');
  }
  const effectiveOwnerId = ctx.conversation.ownerId ?? ctx.conversation.createdById;
  if (targetUserId === effectiveOwnerId && targetUserId !== userId) {
    throw new ForbiddenError('Cannot remove the group owner');
  }
  if (targetUserId === effectiveOwnerId) {
    const otherCount = await prisma.conversationParticipant.count({
      where: { conversationId: req.params.id, userId: { not: userId } },
    });
    if (otherCount > 0) {
      throw new BadRequestError(
        'Transfer group ownership to another member before leaving this group.',
        'OWNER_TRANSFER_REQUIRED',
      );
    }
  }

  await prisma.conversationParticipant.deleteMany({
    where: { conversationId: req.params.id, userId: targetUserId },
  });

  getSocketServer()?.in(`user:${targetUserId}`).socketsLeave(`conv:${req.params.id}`);
  getSocketServer()?.to(`conv:${req.params.id}`).emit('conversation:updated', {
    conversationId: req.params.id,
  });

  res.json({ ok: true });
});

conversationsRouter.get('/:id/invites', async (req, res) => {
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Invites are only available for group conversations');
  }
  const canManageInvites =
    ctx.participant?.role === 'ADMIN' ||
    (Boolean(ctx.conversation.membersCanInvite) && Boolean(ctx.participant));
  if (!canManageInvites) {
    throw new ForbiddenError('Only group admins can view group invite links');
  }
  const invites = await prisma.groupInvite.findMany({
    where: { conversationId: req.params.id, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ invites: invites.map(serializeGroupInvite) });
});

conversationsRouter.post('/:id/invites', async (req, res) => {
  const input = CreateGroupInviteSchema.parse(req.body ?? {});
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Invites are only available for group conversations');
  }
  const canCreateInvite =
    ctx.participant?.role === 'ADMIN' ||
    (Boolean(ctx.conversation.membersCanInvite) && Boolean(ctx.participant));
  if (!canCreateInvite) {
    throw new ForbiddenError('Only group admins can create group invite links');
  }

  const code = `CC-GRP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const invite = await prisma.groupInvite.create({
    data: {
      conversationId: req.params.id,
      createdById: userId,
      code,
      label: input.label ?? null,
      maxUses: input.maxUses ?? null,
      expiresAt: input.expiresInHours ? new Date(Date.now() + input.expiresInHours * 3600 * 1000) : null,
    },
  });
  res.status(201).json({ invite: serializeGroupInvite(invite) });
});

conversationsRouter.delete('/:id/invites/:inviteId', async (req, res) => {
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Invites are only available for group conversations');
  }
  if (ctx.participant?.role !== 'ADMIN') {
    throw new ForbiddenError('Only group admins can revoke group invite links');
  }
  const updated = await prisma.groupInvite.updateMany({
    where: { id: req.params.inviteId, conversationId: req.params.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (updated.count === 0) {
    throw new NotFoundError('Group invite link not found');
  }
  res.json({ ok: true });
});

conversationsRouter.post('/:id/transfer-ownership', async (req, res) => {
  const { newOwnerId } = TransferGroupOwnershipSchema.parse(req.body);
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Ownership transfer is only available for group conversations');
  }

  const effectiveOwnerId = ctx.conversation.ownerId ?? ctx.conversation.createdById;
  if (effectiveOwnerId !== userId) {
    throw new ForbiddenError('Only the current group owner can transfer ownership');
  }
  if (newOwnerId === userId) {
    throw new BadRequestError('Select another group member to transfer ownership to');
  }

  const targetParticipant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: req.params.id, userId: newOwnerId } },
  });
  if (!targetParticipant) {
    throw new BadRequestError('Target user must be an existing member of this group');
  }

  await prisma.$transaction([
    prisma.conversation.update({
      where: { id: req.params.id },
      data: { ownerId: newOwnerId },
    }),
    prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId: req.params.id, userId: newOwnerId } },
      data: { role: 'ADMIN' },
    }),
  ]);

  const updated = await prisma.conversation.findUniqueOrThrow({
    where: { id: req.params.id },
    include: conversationInclude,
  });
  getSocketServer()?.to(`conv:${req.params.id}`).emit('conversation:updated', {
    conversationId: req.params.id,
  });

  res.json({ conversation: serializeConversation(updated, 0, userId) });
});

conversationsRouter.post('/:id/leave', async (req, res) => {
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Use delete chat to clear or hide direct conversations');
  }

  const effectiveOwnerId = ctx.conversation.ownerId ?? ctx.conversation.createdById;
  const remainingCount = await prisma.conversationParticipant.count({
    where: { conversationId: req.params.id, userId: { not: userId } },
  });

  if (effectiveOwnerId === userId && remainingCount > 0) {
    throw new BadRequestError(
      'Transfer group ownership to another member before leaving, or delete the group.',
      'OWNER_TRANSFER_REQUIRED',
    );
  }

  await prisma.$transaction([
    prisma.conversationParticipant.deleteMany({
      where: { conversationId: req.params.id, userId },
    }),
    ...(remainingCount === 0
      ? [
          prisma.conversation.update({
            where: { id: req.params.id },
            data: { ownerId: null },
          }),
        ]
      : []),
  ]);

  getSocketServer()?.in(`user:${userId}`).socketsLeave(`conv:${req.params.id}`);
  getSocketServer()?.to(`user:${userId}`).emit('conversation:deleted', {
    conversationId: req.params.id,
  });
  getSocketServer()?.to(`conv:${req.params.id}`).emit('conversation:updated', {
    conversationId: req.params.id,
  });

  res.json({ ok: true });
});

conversationsRouter.delete('/:id/destroy', async (req, res) => {
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  if (ctx.conversation.type !== 'GROUP') {
    throw new BadRequestError('Only group conversations can be permanently deleted here');
  }
  const effectiveOwnerId = ctx.conversation.ownerId ?? ctx.conversation.createdById;
  if (effectiveOwnerId !== userId && ctx.participant?.role !== 'ADMIN') {
    throw new ForbiddenError('Only the group owner can delete this group');
  }

  const participants = await prisma.conversationParticipant.findMany({
    where: { conversationId: req.params.id },
    select: { userId: true },
  });

  await prisma.conversation.delete({ where: { id: req.params.id } });

  const io = getSocketServer();
  if (io) {
    for (const p of participants) {
      io.in(`user:${p.userId}`).socketsLeave(`conv:${req.params.id}`);
      io.to(`user:${p.userId}`).emit('conversation:deleted', {
        conversationId: req.params.id,
      });
    }
  }

  res.json({ ok: true });
});

conversationsRouter.get('/:id/messages', async (req, res) => {
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);

  const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 100);
  const cursor = req.query.cursor ? String(req.query.cursor) : undefined;
  const afterRaw = req.query.after ? String(req.query.after) : undefined;
  const includeConv =
    req.query.includeConversation === 'true' ||
    (req.query.includeConversation !== 'false' && !cursor && !afterRaw);
  const clearedAt = ctx.participant?.clearedAt ?? null;

  let afterDate: Date | null = null;
  if (afterRaw) {
    const parsed = new Date(afterRaw);
    if (!Number.isNaN(parsed.getTime())) {
      afterDate = parsed;
    }
  }
  const effectiveAfter =
    afterDate && clearedAt
      ? afterDate > clearedAt
        ? afterDate
        : clearedAt
      : afterDate ?? clearedAt;

  const [messages, convRecord] = await Promise.all([
    prisma.message.findMany({
      where: {
        conversationId: req.params.id,
        deletions: { none: { userId } },
        ...(effectiveAfter ? { createdAt: { gt: effectiveAfter } } : {}),
      },
      orderBy: afterDate ? { createdAt: 'asc' } : { createdAt: 'desc' },
      take: limit + 1,
      ...(cursor
        ? {
            cursor: { id: cursor },
            skip: 1,
          }
        : {}),
      include: fullMessageInclude,
    }),
    includeConv
      ? prisma.conversation.findUnique({
          where: { id: req.params.id },
          include: {
            community: { select: { id: true, name: true } },
            participants: { include: { user: { select: publicUserSelect } } },
          },
        })
      : Promise.resolve(null),
  ]);

  const hasMore = !afterDate && messages.length > limit;
  const page = hasMore ? messages.slice(0, limit) : messages;
  const nextCursor = hasMore ? page[page.length - 1]!.id : null;
  const orderedPage = afterDate ? page : [...page].reverse();

  if (!cursor) {
    const undelivered = page.filter(
      (m) => m.senderId !== userId && !m.deletedAt && !m.receipts.some((r) => r.userId === userId),
    );
    if (undelivered.length > 0) {
      const now = new Date();
      const messageIds = undelivered.map((m) => m.id);
      await prisma.messageReceipt.createMany({
        data: messageIds.map((messageId) => ({
          messageId,
          userId,
          deliveredAt: now,
        })),
        skipDuplicates: true,
      });
      for (const msg of undelivered) {
        msg.receipts.push({
          id: `rcpt-${msg.id}-${userId}`,
          messageId: msg.id,
          userId,
          deliveredAt: now,
          readAt: null,
        } as (typeof msg.receipts)[number]);
      }
      getSocketServer()?.to(`conv:${req.params.id}`).emit('receipt:update', {
        conversationId: req.params.id,
        userId,
        messageIds,
        status: 'DELIVERED',
        at: now.toISOString(),
      });
    }
  }

  res.json({
    ...(convRecord ? { conversation: serializeConversation(convRecord, 0, userId) } : {}),
    messages: orderedPage.map((m) => serializeMessage(m, userId)),
    nextCursor,
  });
});

conversationsRouter.get('/:id/pins', async (req, res) => {
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  const clearedAt = ctx.participant?.clearedAt ?? null;

  const pins = await prisma.message.findMany({
    where: {
      conversationId: req.params.id,
      pinnedAt: { not: null },
      deletedAt: null,
      deletions: { none: { userId } },
      ...(clearedAt ? { createdAt: { gt: clearedAt } } : {}),
    },
    orderBy: { pinnedAt: 'desc' },
    include: fullMessageInclude,
  });

  res.json({ messages: pins.map((m) => serializeMessage(m, userId)) });
});

conversationsRouter.get('/:id/shared-media', async (req, res) => {
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);
  const clearedAt = ctx.participant?.clearedAt ?? null;

  const recentMessages = await prisma.message.findMany({
    where: {
      conversationId: req.params.id,
      deletedAt: null,
      deletions: { none: { userId } },
      ...(clearedAt ? { createdAt: { gt: clearedAt } } : {}),
      OR: [
        { attachments: { some: {} } },
        { body: { contains: 'http://', mode: 'insensitive' } },
        { body: { contains: 'https://', mode: 'insensitive' } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 250,
    include: {
      attachments: true,
      sender: { select: { id: true, displayName: true } },
    },
  });

  const media: Array<{
    attachment: ReturnType<typeof serializeMessage>['attachments'][number];
    messageId: string;
    senderDisplayName: string;
    createdAt: string;
  }> = [];
  const audio: typeof media = [];
  const files: typeof media = [];
  const links: Array<{ url: string; messageId: string; senderDisplayName: string; createdAt: string }> = [];

  const urlRegex = /https?:\/\/[^\s<>()]+/gi;
  for (const m of recentMessages) {
    for (const att of m.attachments) {
      const entry = {
        attachment: {
          id: att.id,
          originalName: att.originalName,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          url: att.url,
          ...(att.durationMs !== undefined ? { durationMs: att.durationMs } : {}),
          ...(att.isVoiceNote !== undefined ? { isVoiceNote: att.isVoiceNote } : {}),
        },
        messageId: m.id,
        senderDisplayName: m.sender.displayName,
        createdAt: m.createdAt.toISOString(),
      };
      if (att.mimeType.startsWith('image/') || att.mimeType.startsWith('video/')) {
        media.push(entry);
      } else if (att.mimeType.startsWith('audio/')) {
        audio.push(entry);
      } else {
        files.push(entry);
      }
    }
    const matches = m.body.match(urlRegex);
    if (matches) {
      for (const rawUrl of matches) {
        const cleaned = rawUrl.replace(/[.,;:!?)'"\]]+$/, '');
        if (!cleaned) continue;
        links.push({
          url: cleaned,
          messageId: m.id,
          senderDisplayName: m.sender.displayName,
          createdAt: m.createdAt.toISOString(),
        });
      }
    }
  }

  res.json({ media, audio, files, links });
});

conversationsRouter.post('/:id/polls', async (req, res) => {
  const input = CreatePollSchema.parse(req.body);
  const userId = req.user!.id;
  await assertConversationAccess(userId, req.params.id, { requireWrite: true });

  const now = new Date();
  const created = await prisma.$transaction(async (tx) => {
    const msg = await tx.message.create({
      data: {
        conversationId: req.params.id,
        senderId: userId,
        body: `Poll: ${input.question}`,
        type: 'POLL',
      },
    });
    await tx.poll.create({
      data: {
        messageId: msg.id,
        question: input.question,
        allowMultiple: input.allowMultiple,
        closesAt: input.closesAt ? new Date(input.closesAt) : null,
        options: {
          create: input.options.map((text, idx) => ({ text, orderIndex: idx })),
        },
      },
    });
    await tx.conversation.update({
      where: { id: req.params.id },
      data: { lastMessageAt: now },
    });
    await tx.conversationParticipant.updateMany({
      where: { conversationId: req.params.id, deletedAt: { not: null } },
      data: { deletedAt: null },
    });
    return tx.message.findUniqueOrThrow({
      where: { id: msg.id },
      include: fullMessageInclude,
    });
  });

  const dto = serializeMessage(created, userId);
  getSocketServer()?.to(`conv:${req.params.id}`).emit('message:new', { message: dto });
  res.status(201).json({ message: dto });
});

conversationsRouter.post('/polls/:pollId/vote', async (req, res) => {
  const { optionId } = VotePollSchema.parse(req.body);
  const userId = req.user!.id;

  const poll = await prisma.poll.findUnique({
    where: { id: req.params.pollId },
    include: { message: true, options: true },
  });
  if (!poll || poll.message.deletedAt) throw new NotFoundError('Poll not found');
  if (poll.closesAt && poll.closesAt < new Date()) {
    throw new BadRequestError('This poll has closed');
  }
  await assertConversationAccess(userId, poll.message.conversationId);

  if (!poll.options.some((o) => o.id === optionId)) {
    throw new BadRequestError('Invalid poll option');
  }

  const existing = await prisma.pollVote.findUnique({
    where: { pollId_optionId_userId: { pollId: poll.id, optionId, userId } },
  });

  if (existing) {
    await prisma.pollVote.delete({ where: { id: existing.id } });
  } else {
    if (!poll.allowMultiple) {
      await prisma.pollVote.deleteMany({ where: { pollId: poll.id, userId } });
    }
    await prisma.pollVote.create({ data: { pollId: poll.id, optionId, userId } });
  }

  const refreshed = await prisma.poll.findUniqueOrThrow({
    where: { id: poll.id },
    include: { options: { orderBy: { orderIndex: 'asc' } }, votes: true },
  });
  const dto = serializePoll(refreshed, userId);

  getSocketServer()?.to(`conv:${poll.message.conversationId}`).emit('poll:updated', {
    conversationId: poll.message.conversationId,
    messageId: poll.messageId,
    poll: serializePoll(refreshed),
  });

  res.json({ poll: dto });
});

conversationsRouter.post('/:id/messages', async (req, res) => {
  const input = SendMessageSchema.parse(req.body);
  const message = await createPersistedMessage({
    senderId: req.user!.id,
    conversationId: req.params.id,
    body: input.body,
    attachmentIds: input.attachmentIds,
    replyToId: input.replyToId,
    clientTempId: input.clientTempId,
  });
  res.status(201).json({ message });
});

conversationsRouter.post('/:id/read', async (req, res) => {
  const { lastReadMessageId } = MarkReadSchema.parse(req.body ?? {});
  const userId = req.user!.id;
  const ctx = await assertConversationAccess(userId, req.params.id);

  const now = new Date();
  await prisma.conversationParticipant.updateMany({
    where: { conversationId: req.params.id, userId },
    data: {
      lastReadAt: now,
      markedUnread: false,
      ...(lastReadMessageId ? { lastReadMessageId } : {}),
    },
  });

  if (ctx.conversation.type === 'DIRECT') {
    const me = await prisma.user.findUnique({
      where: { id: userId },
      select: { readReceiptsEnabled: true },
    });
    if (me && !me.readReceiptsEnabled) {
      res.json({ ok: true, readAt: now.toISOString(), suppressedByPrivacy: true });
      return;
    }
  }

  const unreadMessages = await prisma.message.findMany({
    where: {
      conversationId: req.params.id,
      senderId: { not: userId },
      deletedAt: null,
      receipts: { none: { userId, readAt: { not: null } } },
    },
    select: { id: true },
    take: 100,
  });

  if (unreadMessages.length > 0) {
    const messageIds = unreadMessages.map((m) => m.id);
    await Promise.all([
      prisma.messageReceipt.createMany({
        data: messageIds.map((messageId) => ({
          messageId,
          userId,
          deliveredAt: now,
          readAt: now,
        })),
        skipDuplicates: true,
      }),
      prisma.messageReceipt.updateMany({
        where: { messageId: { in: messageIds }, userId, readAt: null },
        data: { readAt: now },
      }),
    ]);

    const io = getSocketServer();
    if (io) {
      io.to(`conv:${req.params.id}`).emit('receipt:update', {
        conversationId: req.params.id,
        userId,
        messageIds,
        status: 'READ',
        at: now.toISOString(),
      });
    }
  }

  res.json({ ok: true, readAt: now.toISOString() });
});

conversationsRouter.patch('/messages/:messageId', async (req, res) => {
  const { body } = EditMessageSchema.parse(req.body);
  const userId = req.user!.id;

  const existing = await prisma.message.findUnique({
    where: { id: req.params.messageId },
  });
  if (!existing || existing.deletedAt) {
    throw new NotFoundError('Message not found');
  }
  if (existing.senderId !== userId) {
    throw new ForbiddenError('You can only edit your own messages');
  }

  const updated = await prisma.message.update({
    where: { id: existing.id },
    data: { body, editedAt: new Date() },
    include: fullMessageInclude,
  });

  const dto = serializeMessage(updated);
  getSocketServer()?.to(`conv:${existing.conversationId}`).emit('message:updated', { message: dto });

  res.json({ message: dto });
});

conversationsRouter.delete('/messages/:messageId', async (req, res) => {
  const userId = req.user!.id;
  const scope = String(req.query.scope ?? 'everyone').toLowerCase() === 'me' ? 'me' : 'everyone';

  const existing = await prisma.message.findUnique({
    where: { id: req.params.messageId },
    include: { conversation: true },
  });
  if (!existing) {
    throw new NotFoundError('Message not found');
  }

  const ctx = await assertConversationAccess(userId, existing.conversationId);

  if (scope === 'me') {
    await prisma.messageDeletion.upsert({
      where: { messageId_userId: { messageId: existing.id, userId } },
      create: { messageId: existing.id, userId },
      update: {},
    });
    getSocketServer()?.to(`user:${userId}`).emit('message:hidden', {
      conversationId: existing.conversationId,
      messageId: existing.id,
    });
    res.json({ ok: true, scope: 'me' });
    return;
  }

  if (existing.deletedAt) {
    throw new NotFoundError('Message not found');
  }

  let canModerate = existing.senderId === userId;
  if (!canModerate && ctx.conversation.type === 'GROUP' && ctx.participant?.role === 'ADMIN') {
    canModerate = true;
  }
  if (!canModerate && ctx.communityRole && COMMUNITY_MANAGER_ROLES.includes(ctx.communityRole)) {
    canModerate = true;
  }

  if (!canModerate) {
    throw new ForbiddenError('You do not have permission to delete this message for everyone');
  }

  const deletedAt = new Date();
  await prisma.message.update({
    where: { id: existing.id },
    data: { deletedAt, deletedById: userId, body: '', pinnedAt: null, pinnedById: null },
  });

  getSocketServer()?.to(`conv:${existing.conversationId}`).emit('message:deleted', {
    conversationId: existing.conversationId,
    messageId: existing.id,
    deletedAt: deletedAt.toISOString(),
  });

  res.json({ ok: true, scope: 'everyone' });
});

conversationsRouter.get('/messages/:messageId/info', async (req, res) => {
  const userId = req.user!.id;
  const message = await prisma.message.findUnique({
    where: { id: req.params.messageId },
    include: {
      conversation: true,
      receipts: {
        include: { user: { select: publicUserSelect } },
        orderBy: { readAt: 'desc' },
      },
    },
  });
  if (!message) throw new NotFoundError('Message not found');

  const ctx = await assertConversationAccess(userId, message.conversationId);
  if (
    message.senderId !== userId &&
    ctx.participant?.role !== 'ADMIN' &&
    !(ctx.communityRole && COMMUNITY_MANAGER_ROLES.includes(ctx.communityRole))
  ) {
    throw new ForbiddenError('Only the sender or admins can view detailed delivery info');
  }

  res.json({
    messageId: message.id,
    sentAt: message.createdAt.toISOString(),
    editedAt: message.editedAt ? message.editedAt.toISOString() : null,
    recipients: message.receipts
      .filter((r) => r.userId !== message.senderId)
      .map((r) => ({
        user: {
          id: r.user.id,
          displayName: r.user.displayName,
          username: r.user.username,
          avatarUrl: r.user.avatarUrl,
        },
        deliveredAt: r.deliveredAt ? r.deliveredAt.toISOString() : null,
        readAt: r.readAt ? r.readAt.toISOString() : null,
      })),
  });
});

conversationsRouter.post('/messages/bulk-delete', async (req, res) => {
  const { messageIds } = BulkMessagesActionSchema.parse(req.body);
  const userId = req.user!.id;

  const msgs = await prisma.message.findMany({
    where: { id: { in: messageIds } },
    select: { id: true, conversationId: true },
  });
  for (const convId of new Set(msgs.map((m) => m.conversationId))) {
    await assertConversationAccess(userId, convId);
  }

  await prisma.messageDeletion.createMany({
    data: msgs.map((m) => ({ messageId: m.id, userId })),
    skipDuplicates: true,
  });

  const io = getSocketServer();
  if (io) {
    for (const m of msgs) {
      io.to(`user:${userId}`).emit('message:hidden', {
        conversationId: m.conversationId,
        messageId: m.id,
      });
    }
  }

  res.json({ ok: true, hiddenCount: msgs.length });
});

conversationsRouter.post('/messages/bulk-forward', async (req, res) => {
  const { messageIds, targetConversationId } = BulkMessagesActionSchema.parse(req.body);
  if (!targetConversationId) {
    throw new BadRequestError('targetConversationId is required');
  }
  const userId = req.user!.id;

  const sources = await prisma.message.findMany({
    where: { id: { in: messageIds }, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    include: {
      attachments: true,
      sender: { select: { displayName: true } },
    },
  });
  for (const convId of new Set(sources.map((m) => m.conversationId))) {
    await assertConversationAccess(userId, convId);
  }

  const forwardedMessages = [];
  for (const source of sources) {
    const clonedIds: string[] = [];
    for (const att of source.attachments) {
      const destKey = buildStorageKey(userId, att.originalName);
      if (await cloneStoredFile(att.storageKey, destKey)) {
        const cloned = await prisma.attachment.create({
          data: {
            uploaderId: userId,
            storageKey: destKey,
            url: `/api/v1/uploads/files/${encodeURIComponent(destKey)}`,
            originalName: att.originalName,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            sha256Hash: att.sha256Hash,
          },
        });
        clonedIds.push(cloned.id);
      }
    }
    const msg = await createPersistedMessage({
      senderId: userId,
      conversationId: targetConversationId,
      body: source.body || '',
      attachmentIds: clonedIds,
      forwardedFromId: source.id,
    });
    forwardedMessages.push(msg);
  }

  res.status(201).json({ messages: forwardedMessages });
});

conversationsRouter.post('/messages/:messageId/reactions', async (req, res) => {
  const { emoji } = ToggleReactionSchema.parse(req.body);
  const userId = req.user!.id;

  const message = await prisma.message.findUnique({ where: { id: req.params.messageId } });
  if (!message || message.deletedAt) throw new NotFoundError('Message not found');

  await assertConversationAccess(userId, message.conversationId);

  const existing = await prisma.messageReaction.findUnique({
    where: {
      messageId_userId_emoji: { messageId: message.id, userId, emoji },
    },
  });

  if (existing) {
    await prisma.messageReaction.delete({ where: { id: existing.id } });
  } else {
    await prisma.messageReaction.create({
      data: { messageId: message.id, userId, emoji },
    });
  }

  const allReactions = await prisma.messageReaction.findMany({
    where: { messageId: message.id },
  });
  const summary = groupReactions(allReactions);

  getSocketServer()?.to(`conv:${message.conversationId}`).emit('reaction:update', {
    conversationId: message.conversationId,
    messageId: message.id,
    reactions: summary,
  });

  res.json({ reactions: summary });
});

conversationsRouter.post('/messages/:messageId/pin', async (req, res) => {
  const userId = req.user!.id;
  const message = await prisma.message.findUnique({
    where: { id: req.params.messageId },
    include: { conversation: true },
  });
  if (!message || message.deletedAt) throw new NotFoundError('Message not found');

  const ctx = await assertConversationAccess(userId, message.conversationId);
  if (
    ctx.conversation.type === 'CHANNEL' &&
    (!ctx.communityRole || !COMMUNITY_MANAGER_ROLES.includes(ctx.communityRole))
  ) {
    throw new ForbiddenError('Only community moderators and admins can pin channel messages');
  }

  const updated = await prisma.message.update({
    where: { id: message.id },
    data: { pinnedAt: new Date(), pinnedById: userId },
    include: fullMessageInclude,
  });

  const dto = serializeMessage(updated);
  getSocketServer()?.to(`conv:${message.conversationId}`).emit('message:updated', { message: dto });
  res.json({ message: dto });
});

conversationsRouter.delete('/messages/:messageId/pin', async (req, res) => {
  const userId = req.user!.id;
  const message = await prisma.message.findUnique({ where: { id: req.params.messageId } });
  if (!message || message.deletedAt) throw new NotFoundError('Message not found');

  const ctx = await assertConversationAccess(userId, message.conversationId);
  if (
    ctx.conversation.type === 'CHANNEL' &&
    (!ctx.communityRole || !COMMUNITY_MANAGER_ROLES.includes(ctx.communityRole))
  ) {
    throw new ForbiddenError('Only community moderators and admins can unpin channel messages');
  }

  const updated = await prisma.message.update({
    where: { id: message.id },
    data: { pinnedAt: null, pinnedById: null },
    include: fullMessageInclude,
  });

  const dto = serializeMessage(updated);
  getSocketServer()?.to(`conv:${message.conversationId}`).emit('message:updated', { message: dto });
  res.json({ message: dto });
});

conversationsRouter.get('/messages/:messageId/thread', async (req, res) => {
  const userId = req.user!.id;
  const parent = await prisma.message.findUnique({
    where: { id: req.params.messageId },
    include: fullMessageInclude,
  });
  if (!parent) throw new NotFoundError('Message not found');

  await assertConversationAccess(userId, parent.conversationId);

  const replies = await prisma.message.findMany({
    where: { replyToId: parent.id },
    orderBy: { createdAt: 'asc' },
    include: fullMessageInclude,
  });

  res.json({
    parent: serializeMessage(parent, userId),
    replies: replies.map((r) => serializeMessage(r, userId)),
  });
});

conversationsRouter.post('/messages/:messageId/forward', async (req, res) => {
  const input = ForwardMessageSchema.parse(req.body);
  const targets = input.targetConversationIds ?? (input.targetConversationId ? [input.targetConversationId] : []);
  const userId = req.user!.id;

  const source = await prisma.message.findUnique({
    where: { id: req.params.messageId },
    include: {
      attachments: true,
      sender: { select: { displayName: true } },
    },
  });
  if (!source || source.deletedAt) throw new NotFoundError('Source message not found');

  await assertConversationAccess(userId, source.conversationId);

  const createdList = [];
  for (const targetConversationId of targets) {
    const clonedAttachmentIds: string[] = [];
    for (const att of source.attachments) {
      const destKey = buildStorageKey(userId, att.originalName);
      if (await cloneStoredFile(att.storageKey, destKey)) {
        const cloned = await prisma.attachment.create({
          data: {
            uploaderId: userId,
            storageKey: destKey,
            url: `/api/v1/uploads/files/${encodeURIComponent(destKey)}`,
            originalName: att.originalName,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            sha256Hash: att.sha256Hash,
          },
        });
        clonedAttachmentIds.push(cloned.id);
      }
    }

    const body = source.body
      ? source.body
      : clonedAttachmentIds.length > 0
        ? ''
        : `[Forwarded message from ${source.sender.displayName}]`;

    const forwarded = await createPersistedMessage({
      senderId: userId,
      conversationId: targetConversationId,
      body,
      attachmentIds: clonedAttachmentIds,
      forwardedFromId: source.id,
    });
    createdList.push(forwarded);
  }

  res.status(201).json({ message: createdList[0], messages: createdList });
});
