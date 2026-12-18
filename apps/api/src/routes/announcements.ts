import { Router } from 'express';
import {
  CreateSubjectAnnouncementSchema,
  UpdateSubjectAnnouncementSchema,
} from '@mca/shared';
import { z } from 'zod';
import { ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { publicUserSelect, serializeSubjectAnnouncement } from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit.js';
import { getSocketServer } from '../services/messaging.js';
import { dispatchNotifications } from '../services/notifications.js';
import {
  assertCommunityMember,
  COMMUNITY_ADMIN_ROLES,
  COMMUNITY_MANAGER_ROLES,
} from '../services/permissions.js';

export const announcementsRouter = Router();
announcementsRouter.use(requireAuth, requireVerifiedEmail);

const announcementInclude = {
  community: { select: { id: true, name: true } },
  author: { select: publicUserSelect },
  attachment: true,
  reads: true,
  replies: {
    orderBy: { createdAt: 'asc' as const },
    include: { author: { select: publicUserSelect } },
  },
} as const;

announcementsRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const communityId = req.query.communityId ? String(req.query.communityId) : undefined;
  const filter = req.query.filter === 'unread' ? 'unread' : 'all';
  const category = req.query.category ? String(req.query.category) : undefined;
  const limit = Math.min(Math.max(Number(req.query.limit ?? 80) || 80, 1), 120);

  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE', ...(communityId ? { communityId } : {}) },
    select: { communityId: true, role: true },
  });

  if (communityId && memberships.length === 0) {
    throw new ForbiddenError('You must be an active member of this subject');
  }

  const roleByComm = new Map(memberships.map((m) => [m.communityId, m.role]));
  const commIds = memberships.map((m) => m.communityId);

  const items = commIds.length
    ? await prisma.subjectAnnouncement.findMany({
        where: {
          communityId: { in: commIds },
          ...(category ? { announcementType: category as never } : {}),
        },
        orderBy: communityId ? [{ isPinned: 'desc' }, { publishedAt: 'desc' }] : [{ publishedAt: 'desc' }],
        take: limit,
        include: announcementInclude,
      })
    : [];

  const visible = items
    .filter((a) => {
      const role = roleByComm.get(a.communityId);
      if (a.targetAudience === 'FACULTY_MODS') {
        return Boolean(role && COMMUNITY_MANAGER_ROLES.includes(role));
      }
      return true;
    })
    .map((a) => serializeSubjectAnnouncement(a, userId));

  const unreadCount = visible.filter((a) => !a.isRead).length;
  const announcements = filter === 'unread' ? visible.filter((a) => !a.isRead) : visible;

  res.json({
    announcements,
    unreadCount,
  });
});

announcementsRouter.post('/subjects/:communityId', async (req, res) => {
  const userId = req.user!.id;
  const communityId = req.params.communityId;
  await assertCommunityMember(userId, communityId, COMMUNITY_MANAGER_ROLES);

  const input = CreateSubjectAnnouncementSchema.parse(req.body);
  const comm = await prisma.community.findUniqueOrThrow({
    where: { id: communityId },
    select: { id: true, name: true, institutionId: true },
  });

  const created = await prisma.$transaction(async (tx) => {
    let linkedEventId: string | null = null;
    const eventAt = input.deadlineAt || input.eventStartsAt;
    if (input.addToCalendar && eventAt) {
      const evType =
        input.announcementType === 'EXAM' || input.announcementType === 'TEST'
          ? 'EXAM'
          : input.announcementType === 'CLASS_REMINDER'
            ? 'LECTURE'
            : 'DEADLINE';
      const ev = await tx.academicEvent.create({
        data: {
          title: `${comm.name}: ${input.title}`,
          description: input.content.slice(0, 500),
          eventType: evType,
          startsAt: new Date(eventAt),
          communityId,
          createdById: userId,
        },
      });
      linkedEventId = ev.id;
    }

    return tx.subjectAnnouncement.create({
      data: {
        communityId,
        authorId: userId,
        title: input.title,
        content: input.content,
        announcementType: input.announcementType,
        targetAudience: input.targetAudience,
        attachmentId: input.attachmentId ?? null,
        deadlineAt: input.deadlineAt ? new Date(input.deadlineAt) : null,
        eventStartsAt: input.eventStartsAt ? new Date(input.eventStartsAt) : null,
        linkedEventId,
        isPinned: input.isPinned,
        isImportant: input.isImportant,
        allowReplies: input.allowReplies,
      },
      include: announcementInclude,
    });
  });

  await recordAuditLog({
    actorId: userId,
    institutionId: comm.institutionId,
    communityId,
    action: 'ANNOUNCEMENT_CREATED',
    targetType: 'SUBJECT_ANNOUNCEMENT',
    targetId: created.id,
    metadata: { title: created.title, targetAudience: created.targetAudience },
    ipAddress: req.ip ?? null,
  });

  const members = await prisma.communityMember.findMany({
    where: {
      communityId,
      status: 'ACTIVE',
      userId: { not: userId },
      ...(input.targetAudience === 'FACULTY_MODS'
        ? { role: { in: COMMUNITY_MANAGER_ROLES } }
        : input.targetAudience === 'STUDENTS_ONLY'
          ? { role: 'MEMBER' }
          : {}),
    },
    select: { userId: true },
  });

  await dispatchNotifications({
    recipientIds: members.map((m) => m.userId),
    excludeUserId: userId,
    type: 'ANNOUNCEMENT',
    title: `${comm.name}: ${created.title}`,
    body: created.content.slice(0, 140),
    linkUrl: `/subjects/${communityId}?tab=updates`,
    dedupKey: `ann:${created.id}`,
  });

  const io = getSocketServer();
  if (io) {
    const recipientRoomIds = new Set([userId, ...members.map((m) => m.userId)]);
    for (const uid of recipientRoomIds) {
      io.to(`user:${uid}`).emit('announcement:new', {
        communityId,
        announcement: serializeSubjectAnnouncement(created, uid),
      });
    }
  }

  res.status(201).json({ announcement: serializeSubjectAnnouncement(created, userId) });
});

announcementsRouter.patch('/:id', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.subjectAnnouncement.findUnique({
    where: { id: req.params.id },
    include: { community: { select: { institutionId: true } } },
  });
  if (!existing) throw new NotFoundError('Announcement not found');

  const member = await assertCommunityMember(userId, existing.communityId, COMMUNITY_MANAGER_ROLES);
  if (existing.authorId !== userId && !COMMUNITY_ADMIN_ROLES.includes(member.role)) {
    throw new ForbiddenError('You do not have permission to edit this announcement');
  }

  const input = UpdateSubjectAnnouncementSchema.parse(req.body);
  const updated = await prisma.subjectAnnouncement.update({
    where: { id: existing.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.announcementType !== undefined ? { announcementType: input.announcementType } : {}),
      ...(input.targetAudience !== undefined ? { targetAudience: input.targetAudience } : {}),
      ...(input.attachmentId !== undefined ? { attachmentId: input.attachmentId } : {}),
      ...(input.deadlineAt !== undefined
        ? { deadlineAt: input.deadlineAt ? new Date(input.deadlineAt) : null }
        : {}),
      ...(input.eventStartsAt !== undefined
        ? { eventStartsAt: input.eventStartsAt ? new Date(input.eventStartsAt) : null }
        : {}),
      ...(input.isPinned !== undefined ? { isPinned: input.isPinned } : {}),
      ...(input.isImportant !== undefined ? { isImportant: input.isImportant } : {}),
      ...(input.allowReplies !== undefined ? { allowReplies: input.allowReplies } : {}),
      editedAt: new Date(),
    },
    include: announcementInclude,
  });

  await recordAuditLog({
    actorId: userId,
    institutionId: existing.community.institutionId,
    communityId: existing.communityId,
    action: 'ANNOUNCEMENT_UPDATED',
    targetType: 'SUBJECT_ANNOUNCEMENT',
    targetId: updated.id,
    ipAddress: req.ip ?? null,
  });

  const serializedUpdated = serializeSubjectAnnouncement(updated, userId);
  const io = getSocketServer();
  if (io) {
    const activeMembers = await prisma.communityMember.findMany({
      where: { communityId: existing.communityId, status: 'ACTIVE' },
      select: { userId: true },
    });
    for (const m of activeMembers) {
      io.to(`user:${m.userId}`).emit('announcement:updated', {
        communityId: existing.communityId,
        announcement: serializeSubjectAnnouncement(updated, m.userId),
      });
    }
  }

  res.json({ announcement: serializedUpdated });
});

announcementsRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.subjectAnnouncement.findUnique({
    where: { id: req.params.id },
    include: { community: { select: { institutionId: true } } },
  });
  if (!existing) throw new NotFoundError('Announcement not found');

  const member = await assertCommunityMember(userId, existing.communityId, COMMUNITY_MANAGER_ROLES);
  if (existing.authorId !== userId && !COMMUNITY_ADMIN_ROLES.includes(member.role)) {
    throw new ForbiddenError('You do not have permission to delete this announcement');
  }

  const activeMembers = await prisma.communityMember.findMany({
    where: { communityId: existing.communityId, status: 'ACTIVE' },
    select: { userId: true },
  });
  await prisma.subjectAnnouncement.delete({ where: { id: existing.id } });
  await recordAuditLog({
    actorId: userId,
    institutionId: existing.community.institutionId,
    communityId: existing.communityId,
    action: 'ANNOUNCEMENT_DELETED',
    targetType: 'SUBJECT_ANNOUNCEMENT',
    targetId: existing.id,
    ipAddress: req.ip ?? null,
  });

  const io = getSocketServer();
  if (io) {
    for (const m of activeMembers) {
      io.to(`user:${m.userId}`).emit('announcement:deleted', {
        communityId: existing.communityId,
        announcementId: existing.id,
      });
    }
  }

  res.json({ ok: true });
});

announcementsRouter.post('/:id/read', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.subjectAnnouncement.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Announcement not found');
  await assertCommunityMember(userId, existing.communityId);

  await prisma.announcementRead.upsert({
    where: { announcementId_userId: { announcementId: existing.id, userId } },
    create: { announcementId: existing.id, userId },
    update: {},
  });

  const io = getSocketServer();
  io?.to(`user:${userId}`).emit('announcement:read', {
    communityId: existing.communityId,
    announcementId: existing.id,
    userId,
    isRead: true,
  });

  res.json({ ok: true, isRead: true });
});

announcementsRouter.delete('/:id/read', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.subjectAnnouncement.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Announcement not found');
  await assertCommunityMember(userId, existing.communityId);

  await prisma.announcementRead.deleteMany({
    where: { announcementId: existing.id, userId },
  });

  const io = getSocketServer();
  io?.to(`user:${userId}`).emit('announcement:read', {
    communityId: existing.communityId,
    announcementId: existing.id,
    userId,
    isRead: false,
  });

  res.json({ ok: true, isRead: false });
});

announcementsRouter.post('/:id/replies', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.subjectAnnouncement.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Announcement not found');
  await assertCommunityMember(userId, existing.communityId);
  if (!existing.allowReplies) {
    throw new ForbiddenError('Replies are disabled for this official announcement');
  }

  const { body } = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
  const reply = await prisma.announcementReply.create({
    data: {
      announcementId: existing.id,
      authorId: userId,
      body,
    },
    include: { author: { select: publicUserSelect } },
  });

  res.status(201).json({
    reply: {
      id: reply.id,
      author: serializeSubjectAnnouncement(
        {
          ...existing,
          author: reply.author,
          attachment: null,
          reads: [],
          replies: [reply],
        },
        userId,
      ).replies[0],
    },
  });
});
