import { Router } from 'express';
import { CreateBookmarkSchema } from '@mca/shared';
import { NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { serializeBookmark } from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { fullMessageInclude } from '../services/messaging.js';
import { assertConversationAccess, getAccessibleConversationIds } from '../services/permissions.js';

export const bookmarksRouter = Router();
bookmarksRouter.use(requireAuth, requireVerifiedEmail);

bookmarksRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const [rows, clearedParts] = await Promise.all([
    prisma.messageBookmark.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        message: { include: fullMessageInclude },
      },
    }),
    prisma.conversationParticipant.findMany({
      where: { userId, clearedAt: { not: null } },
      select: { conversationId: true, clearedAt: true },
    }),
  ]);

  const clearedByConv = new Map(clearedParts.map((p) => [p.conversationId, p.clearedAt!]));
  const hiddenIds = new Set(
    (
      await prisma.messageDeletion.findMany({
        where: { userId, messageId: { in: rows.map((r) => r.messageId) } },
        select: { messageId: true },
      })
    ).map((d) => d.messageId),
  );

  const uniqueConvIds = Array.from(new Set(rows.map((r) => r.message.conversationId)));
  const accessibleConvSet = await getAccessibleConversationIds(userId, uniqueConvIds);

  // Verify user still has conversation access for each bookmarked message
  const accessible = [];
  for (const row of rows) {
    if (row.message.deletedAt || hiddenIds.has(row.messageId)) continue;
    const clearedAt = clearedByConv.get(row.message.conversationId);
    if (clearedAt && row.message.createdAt <= clearedAt) continue;
    if (accessibleConvSet.has(row.message.conversationId)) {
      accessible.push(serializeBookmark(row, userId));
    }
  }

  res.json({ bookmarks: accessible });
});

bookmarksRouter.post('/:messageId', async (req, res) => {
  const { note } = CreateBookmarkSchema.parse(req.body ?? {});
  const userId = req.user!.id;
  const messageId = String(req.params.messageId);

  const message = await prisma.message.findUnique({ where: { id: messageId } });
  if (!message || message.deletedAt) throw new NotFoundError('Message not found');

  await assertConversationAccess(userId, message.conversationId);

  const saved = await prisma.messageBookmark.upsert({
    where: { userId_messageId: { userId, messageId } },
    create: { userId, messageId, note: note ?? null },
    update: { note: note ?? null },
    include: {
      message: { include: fullMessageInclude },
    },
  });

  res.status(201).json({ bookmark: serializeBookmark(saved, userId) });
});

bookmarksRouter.delete('/:messageId', async (req, res) => {
  await prisma.messageBookmark.deleteMany({
    where: { userId: req.user!.id, messageId: String(req.params.messageId) },
  });
  res.json({ ok: true });
});
