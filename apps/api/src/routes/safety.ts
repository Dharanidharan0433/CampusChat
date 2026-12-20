import { Router } from 'express';
import { CreateReportSchema, UpdateReportStatusSchema } from '@mca/shared';
import { BadRequestError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { publicUserSelect, serializeUser } from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit.js';
import { getSocketServer } from '../services/messaging.js';
import { COMMUNITY_MANAGER_ROLES } from '../services/permissions.js';

export const safetyRouter = Router();
safetyRouter.use(requireAuth, requireVerifiedEmail);

safetyRouter.get('/blocks', async (req, res) => {
  const blocks = await prisma.userBlock.findMany({
    where: { blockerId: req.user!.id },
    orderBy: { createdAt: 'desc' },
    include: { blocked: { select: publicUserSelect } },
  });

  res.json({
    blocks: blocks.map((b) => ({
      id: b.id,
      createdAt: b.createdAt.toISOString(),
      user: serializeUser(b.blocked),
    })),
  });
});

safetyRouter.post('/blocks/:targetUserId', async (req, res) => {
  const targetUserId = req.params.targetUserId;
  if (targetUserId === req.user!.id) {
    throw new BadRequestError('You cannot block yourself');
  }

  const target = await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
  if (!target) throw new NotFoundError('User not found');

  await prisma.userBlock.upsert({
    where: { blockerId_blockedId: { blockerId: req.user!.id, blockedId: targetUserId } },
    create: { blockerId: req.user!.id, blockedId: targetUserId },
    update: {},
  });

  const [a, b] = [req.user!.id, targetUserId].sort();
  const dm = await prisma.conversation.findUnique({
    where: { directKey: `${a}:${b}` },
    select: { id: true },
  });
  const io = getSocketServer();
  if (dm && io) {
    io.in(`user:${targetUserId}`).socketsLeave(`conv:${dm.id}`);
    io.in(`user:${req.user!.id}`).socketsLeave(`conv:${dm.id}`);
    io.to(`user:${req.user!.id}`).emit('conversation:updated', { conversationId: dm.id });
    io.to(`user:${targetUserId}`).emit('conversation:updated', { conversationId: dm.id });
  }

  res.status(201).json({ ok: true });
});

safetyRouter.delete('/blocks/:targetUserId', async (req, res) => {
  const targetUserId = req.params.targetUserId;
  await prisma.userBlock.deleteMany({
    where: { blockerId: req.user!.id, blockedId: targetUserId },
  });
  const [a, b] = [req.user!.id, targetUserId].sort();
  const dm = await prisma.conversation.findUnique({
    where: { directKey: `${a}:${b}` },
    select: { id: true },
  });
  const io = getSocketServer();
  if (dm && io) {
    io.in(`user:${req.user!.id}`).socketsJoin(`conv:${dm.id}`);
    io.in(`user:${targetUserId}`).socketsJoin(`conv:${dm.id}`);
    io.to(`user:${req.user!.id}`).emit('conversation:updated', { conversationId: dm.id });
    io.to(`user:${targetUserId}`).emit('conversation:updated', { conversationId: dm.id });
  }
  res.json({ ok: true });
});

safetyRouter.post('/reports', async (req, res) => {
  const input = CreateReportSchema.parse(req.body);
  if (!input.targetUserId && !input.targetMessageId && !input.targetCommunityId && !input.targetResourceId) {
    throw new BadRequestError('A report target is required');
  }

  const report = await prisma.report.create({
    data: {
      reporterId: req.user!.id,
      targetType: input.targetType,
      targetUserId: input.targetUserId ?? null,
      targetMessageId: input.targetMessageId ?? null,
      targetCommunityId: input.targetCommunityId ?? null,
      targetResourceId: input.targetResourceId ?? null,
      reason: input.reason,
      details: input.details ?? null,
    },
  });

  res.status(201).json({ report });
});

safetyRouter.get('/reports', async (req, res) => {
  const userId = req.user!.id;
  const isPlatAdmin = req.user!.platformRole === 'PLATFORM_ADMIN';
  // Return reports submitted by user, targeting communities the user moderates, or all reports for PLATFORM_ADMIN
  const managedMemberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE', role: { in: COMMUNITY_MANAGER_ROLES } },
    select: { communityId: true },
  });
  const managedIds = managedMemberships.map((m) => m.communityId);

  const reports = await prisma.report.findMany({
    where: isPlatAdmin
      ? undefined
      : {
          OR: [
            { reporterId: userId },
            ...(managedIds.length > 0
              ? [
                  { targetCommunityId: { in: managedIds } },
                  { targetMessage: { conversation: { communityId: { in: managedIds } } } },
                ]
              : []),
          ],
        },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      reporter: { select: { id: true, displayName: true, username: true } },
      targetUser: { select: { id: true, displayName: true, username: true } },
    },
  });

  res.json({ reports });
});

safetyRouter.patch('/reports/:id', async (req, res) => {
  const { status } = UpdateReportStatusSchema.parse(req.body);
  const report = await prisma.report.findUnique({
    where: { id: req.params.id },
    include: { targetMessage: { include: { conversation: true } } },
  });
  if (!report) throw new NotFoundError('Report not found');

  const isPlatAdmin = req.user!.platformRole === 'PLATFORM_ADMIN';
  const communityId =
    report.targetCommunityId ?? report.targetMessage?.conversation.communityId ?? null;
  if (!communityId) {
    if (!isPlatAdmin) {
      throw new ForbiddenError('Only Platform Administrators can resolve non-community safety reports');
    }
  } else if (!isPlatAdmin) {
    const member = await prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId, userId: req.user!.id } },
    });
    if (!member || member.status !== 'ACTIVE' || !COMMUNITY_MANAGER_ROLES.includes(member.role)) {
      throw new ForbiddenError('Moderator privileges required');
    }
  }

  const updated = await prisma.report.update({
    where: { id: report.id },
    data: { status, resolvedById: req.user!.id },
  });

  await recordAuditLog({
    actorId: req.user!.id,
    ...(communityId ? { communityId } : {}),
    action: 'REPORT_MODERATED',
    targetType: 'REPORT',
    targetId: report.id,
    metadata: { status, targetType: report.targetType },
    ipAddress: req.ip ?? null,
  });

  res.json({ report: updated });
});
