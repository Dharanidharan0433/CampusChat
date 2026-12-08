import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { serializeNotification } from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth, requireVerifiedEmail);

notificationsRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 40,
    }),
    prisma.notification.count({
      where: { userId, readAt: null },
    }),
  ]);

  res.json({
    notifications: notifications.map(serializeNotification),
    unreadCount,
  });
});

notificationsRouter.patch('/:id/read', async (req, res) => {
  await prisma.notification.updateMany({
    where: { id: req.params.id, userId: req.user!.id, readAt: null },
    data: { readAt: new Date() },
  });
  res.json({ ok: true });
});

notificationsRouter.post('/read-all', async (req, res) => {
  await prisma.notification.updateMany({
    where: { userId: req.user!.id, readAt: null },
    data: { readAt: new Date() },
  });
  res.json({ ok: true });
});
