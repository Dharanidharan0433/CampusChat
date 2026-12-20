import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { serializeMessage } from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { fullMessageInclude } from '../services/messaging.js';
import { assertConversationAccess } from '../services/permissions.js';

export const searchRouter = Router();
searchRouter.use(requireAuth, requireVerifiedEmail);

searchRouter.get('/messages', async (req, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q ?? '').trim();
  const conversationId = req.query.conversationId ? String(req.query.conversationId) : undefined;
  const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 50);

  if (!q) {
    res.json({ messages: [] });
    return;
  }

  let allowedConvIds: string[];
  const clearedMap = new Map<string, Date>();

  if (conversationId) {
    const ctx = await assertConversationAccess(userId, conversationId);
    allowedConvIds = [conversationId];
    if (ctx.participant?.clearedAt) {
      clearedMap.set(conversationId, ctx.participant.clearedAt);
    }
  } else {
    const [participations, communityMemberships] = await Promise.all([
      prisma.conversationParticipant.findMany({
        where: { userId, deletedAt: null },
        select: { conversationId: true, clearedAt: true },
      }),
      prisma.communityMember.findMany({
        where: { userId, status: 'ACTIVE' },
        select: { communityId: true },
      }),
    ]);

    for (const p of participations) {
      if (p.clearedAt) clearedMap.set(p.conversationId, p.clearedAt);
    }

    const publicChannels = communityMemberships.length
      ? await prisma.conversation.findMany({
          where: {
            communityId: { in: communityMemberships.map((m) => m.communityId) },
            isPrivate: false,
          },
          select: { id: true },
        })
      : [];

    allowedConvIds = Array.from(
      new Set([
        ...participations.map((p) => p.conversationId),
        ...publicChannels.map((c) => c.id),
      ]),
    );
  }

  if (allowedConvIds.length === 0) {
    res.json({ messages: [] });
    return;
  }

  const blocks = await prisma.userBlock.findMany({
    where: { blockerId: userId },
    select: { blockedId: true },
  });
  const blockedIds = blocks.map((b) => b.blockedId);

  const messages = await prisma.message.findMany({
    where: {
      conversationId: { in: allowedConvIds },
      deletedAt: null,
      deletions: { none: { userId } },
      ...(blockedIds.length > 0 ? { senderId: { notIn: blockedIds } } : {}),
      body: { contains: q, mode: 'insensitive' },
    },
    orderBy: { createdAt: 'desc' },
    take: limit * 2,
    include: fullMessageInclude,
  });

  const visible = messages.filter((m) => {
    const clearedAt = clearedMap.get(m.conversationId);
    return !clearedAt || m.createdAt > clearedAt;
  });

  res.json({ messages: visible.slice(0, limit).map((m) => serializeMessage(m, userId)) });
});
