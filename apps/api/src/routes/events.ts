import { Router } from 'express';
import {
  AcademicEventTypeSchema,
  CreateAcademicEventSchema,
  SetEventReminderSchema,
  UpdateAcademicEventSchema,
} from '@mca/shared';
import { ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { publicUserSelect, serializeAcademicEvent } from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { dispatchNotifications } from '../services/notifications.js';
import { assertCommunityMember, COMMUNITY_MANAGER_ROLES } from '../services/permissions.js';

export const eventsRouter = Router();
eventsRouter.use(requireAuth, requireVerifiedEmail);

eventsRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const communityId = req.query.communityId ? String(req.query.communityId) : undefined;
  const typeRaw = req.query.type ? String(req.query.type) : '';
  const eventType = typeRaw ? AcademicEventTypeSchema.parse(typeRaw) : undefined;
  const fromRaw = req.query.from ? new Date(String(req.query.from)) : null;
  const toRaw = req.query.to ? new Date(String(req.query.to)) : null;

  // Dispatch any due user reminders before returning calendar items
  const dueReminders = await prisma.eventReminder.findMany({
    where: { userId, sentAt: null, remindAt: { lte: new Date() } },
    include: { event: { select: { id: true, title: true, startsAt: true, communityId: true } } },
  });
  if (dueReminders.length > 0) {
    await prisma.eventReminder.updateMany({
      where: { id: { in: dueReminders.map((r) => r.id) } },
      data: { sentAt: new Date() },
    });
    for (const rem of dueReminders) {
      await dispatchNotifications({
        recipientIds: [userId],
        type: 'EVENT_REMINDER',
        title: `Reminder: ${rem.event.title}`,
        body: `Starts ${rem.event.startsAt.toLocaleString()}`,
        linkUrl: '/calendar',
        dedupKey: `ev-rem:${rem.id}`,
      });
    }
  }

  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true },
  });
  const joinedIds = memberships.map((m) => m.communityId);

  if (communityId) {
    await assertCommunityMember(userId, communityId);
  }

  const events = await prisma.academicEvent.findMany({
    where: {
      ...(communityId
        ? { communityId }
        : {
            OR: [
              { communityId: null, createdById: userId },
              ...(joinedIds.length > 0 ? [{ communityId: { in: joinedIds } }] : []),
            ],
          }),
      ...(eventType ? { eventType } : {}),
      ...(fromRaw && !Number.isNaN(fromRaw.getTime()) ? { startsAt: { gte: fromRaw } } : {}),
      ...(toRaw && !Number.isNaN(toRaw.getTime()) ? { startsAt: { lte: toRaw } } : {}),
    },
    orderBy: { startsAt: 'asc' },
    take: 150,
    include: {
      createdBy: { select: publicUserSelect },
      community: { select: { id: true, name: true } },
    },
  });

  res.json({ events: events.map(serializeAcademicEvent) });
});

eventsRouter.post('/:id/reminders', async (req, res) => {
  const userId = req.user!.id;
  const { minutesBefore } = SetEventReminderSchema.parse(req.body ?? {});
  const ev = await prisma.academicEvent.findUnique({ where: { id: req.params.id } });
  if (!ev) throw new NotFoundError('Event not found');
  if (ev.communityId) {
    await assertCommunityMember(userId, ev.communityId);
  } else if (ev.createdById !== userId) {
    throw new ForbiddenError('Cannot set a reminder for another user event');
  }

  const remindAt = new Date(ev.startsAt.getTime() - minutesBefore * 60 * 1000);
  const reminder = await prisma.eventReminder.upsert({
    where: { eventId_userId: { eventId: ev.id, userId } },
    create: { eventId: ev.id, userId, minutesBefore, remindAt },
    update: { minutesBefore, remindAt, sentAt: null },
  });
  res.status(201).json({
    reminder: {
      id: reminder.id,
      eventId: reminder.eventId,
      minutesBefore: reminder.minutesBefore,
      remindAt: reminder.remindAt.toISOString(),
    },
  });
});

eventsRouter.post('/', async (req, res) => {
  const input = CreateAcademicEventSchema.parse(req.body);
  const userId = req.user!.id;

  if (input.communityId) {
    await assertCommunityMember(userId, input.communityId, COMMUNITY_MANAGER_ROLES);
  }

  const created = await prisma.academicEvent.create({
    data: {
      title: input.title,
      description: input.description ?? null,
      eventType: input.eventType,
      startsAt: new Date(input.startsAt),
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
      location: input.location ?? null,
      communityId: input.communityId ?? null,
      createdById: userId,
    },
    include: {
      createdBy: { select: publicUserSelect },
      community: { select: { id: true, name: true } },
    },
  });

  if (input.communityId) {
    const members = await prisma.communityMember.findMany({
      where: { communityId: input.communityId, status: 'ACTIVE', userId: { not: userId } },
      select: { userId: true },
    });
    if (members.length > 0) {
      await dispatchNotifications({
        recipientIds: members.map((m) => m.userId),
        excludeUserId: userId,
        type: 'EVENT_REMINDER',
        title: `${created.community?.name ?? 'Community'}: ${created.title}`,
        body: `${created.eventType} on ${created.startsAt.toLocaleDateString()}`,
        linkUrl: '/calendar',
        metadata: { eventId: created.id, communityId: input.communityId },
      });
    }
  }

  res.status(201).json({ event: serializeAcademicEvent(created) });
});

eventsRouter.patch('/:id', async (req, res) => {
  const input = UpdateAcademicEventSchema.parse(req.body);
  const userId = req.user!.id;

  const existing = await prisma.academicEvent.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Event not found');

  if (existing.communityId) {
    await assertCommunityMember(userId, existing.communityId, COMMUNITY_MANAGER_ROLES);
  } else if (existing.createdById !== userId) {
    throw new ForbiddenError('Cannot modify another user personal event');
  }

  const updated = await prisma.academicEvent.update({
    where: { id: existing.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.eventType !== undefined ? { eventType: input.eventType } : {}),
      ...(input.startsAt !== undefined ? { startsAt: new Date(input.startsAt) } : {}),
      ...(input.endsAt !== undefined ? { endsAt: input.endsAt ? new Date(input.endsAt) : null } : {}),
      ...(input.location !== undefined ? { location: input.location } : {}),
    },
    include: {
      createdBy: { select: publicUserSelect },
      community: { select: { id: true, name: true } },
    },
  });

  res.json({ event: serializeAcademicEvent(updated) });
});

eventsRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.academicEvent.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Event not found');

  if (existing.communityId) {
    await assertCommunityMember(userId, existing.communityId, COMMUNITY_MANAGER_ROLES);
  } else if (existing.createdById !== userId) {
    throw new ForbiddenError('Cannot delete another user personal event');
  }

  await prisma.academicEvent.delete({ where: { id: existing.id } });
  res.json({ ok: true });
});
