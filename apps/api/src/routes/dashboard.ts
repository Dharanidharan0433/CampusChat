import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import {
  publicUserSelect,
  serializeAcademicEvent,
  serializeCommunity,
  serializeConversation,
  serializeMessage,
  serializeNotification,
  serializeQuestion,
  serializeStudyResource,
  serializeSubjectAnnouncement,
} from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { fullMessageInclude } from '../services/messaging.js';
import { COMMUNITY_ADMIN_ROLES } from '../services/permissions.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth, requireVerifiedEmail);

dashboardRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const now = new Date();

  const [participations, memberships, unreadNotifications, recentNotifications] = await Promise.all([
    prisma.conversationParticipant.findMany({
      where: { userId, deletedAt: null, archivedAt: null },
      select: { conversationId: true, lastReadAt: true, clearedAt: true, markedUnread: true },
    }),
    prisma.communityMember.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { communityId: true, role: true },
    }),
    prisma.notification.count({
      where: { userId, readAt: null },
    }),
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 6,
    }),
  ]);

  const joinedCommunityIds = memberships.map((m) => m.communityId);
  const partMap = new Map(participations.map((p) => [p.conversationId, p]));

  const [conversations, joinedCommunities, announcementMessages, upcomingEvents, recentResources] =
    await Promise.all([
      prisma.conversation.findMany({
        where: {
          id: { in: participations.map((p) => p.conversationId) },
          type: { in: ['DIRECT', 'GROUP'] },
        },
        orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
        take: 25,
        include: {
          community: { select: { id: true, name: true } },
          participants: { include: { user: { select: publicUserSelect } } },
          messages: { take: 1, orderBy: { createdAt: 'desc' }, include: fullMessageInclude },
        },
      }),
      joinedCommunityIds.length
        ? prisma.community.findMany({
            where: { id: { in: joinedCommunityIds } },
            orderBy: { createdAt: 'desc' },
            include: {
              _count: { select: { members: true } },
              members: { where: { userId } },
              channels: {
                orderBy: { createdAt: 'asc' },
                include: {
                  community: { select: { id: true, name: true } },
                  participants: { include: { user: { select: publicUserSelect } } },
                  messages: { take: 1, orderBy: { createdAt: 'desc' }, include: fullMessageInclude },
                },
              },
            },
          })
        : Promise.resolve([]),
      joinedCommunityIds.length
        ? prisma.message.findMany({
            where: {
              deletedAt: null,
              conversation: {
                communityId: { in: joinedCommunityIds },
                isAnnouncementOnly: true,
              },
            },
            orderBy: [{ createdAt: 'desc' }],
            take: 5,
            include: {
              ...fullMessageInclude,
              conversation: {
                select: { title: true, community: { select: { name: true } } },
              },
            },
          })
        : Promise.resolve([]),
      prisma.academicEvent.findMany({
        where: {
          startsAt: { gte: now },
          OR: [
            { communityId: null, createdById: userId },
            ...(joinedCommunityIds.length > 0 ? [{ communityId: { in: joinedCommunityIds } }] : []),
          ],
        },
        orderBy: { startsAt: 'asc' },
        take: 6,
        include: {
          createdBy: { select: publicUserSelect },
          community: { select: { id: true, name: true } },
        },
      }),
      prisma.studyResource.findMany({
        where: {
          moderationStatus: 'APPROVED',
          isOutdated: false,
          OR: [
            { communityId: null, uploaderId: userId },
            ...(joinedCommunityIds.length > 0 ? [{ communityId: { in: joinedCommunityIds } }] : []),
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: {
          uploader: { select: publicUserSelect },
          attachment: true,
          community: { select: { id: true, name: true } },
          unit: { select: { id: true, title: true } },
          bookmarks: { where: { userId } },
          readingProgresses: { where: { userId } },
          feedbacks: true,
        },
      }),
    ]);

  const unreadCounts = await Promise.all(
    conversations.map(async (conv) => {
      const part = partMap.get(conv.id);
      const lastReadAt = part?.lastReadAt ?? null;
      const clearedAt = part?.clearedAt ?? null;
      const after =
        lastReadAt && clearedAt
          ? lastReadAt > clearedAt
            ? lastReadAt
            : clearedAt
          : lastReadAt || clearedAt;
      const unreadRaw = await prisma.message.count({
        where: {
          conversationId: conv.id,
          senderId: { not: userId },
          deletedAt: null,
          deletions: { none: { userId } },
          ...(after ? { createdAt: { gt: after } } : {}),
        },
      });
      const unread = unreadRaw === 0 && part?.markedUnread ? 1 : unreadRaw;
      return [conv.id, unread] as const;
    }),
  );

  const unreadById = new Map<string, number>(unreadCounts);
  const totalUnreadMessages = unreadCounts.reduce((sum, [, count]) => sum + count, 0);

  const serializedConvs = conversations.slice(0, 6).map((conv) =>
    serializeConversation(conv, unreadById.get(conv.id) ?? 0, userId),
  );

  res.json({
    totalUnreadMessages,
    unreadNotifications,
    recentConversations: serializedConvs,
    joinedCommunities: joinedCommunities.map((c) => {
      const myMember = c.members[0] ?? null;
      const visibleChannels = myMember
        ? c.channels.filter(
            (ch) =>
              !ch.isPrivate ||
              COMMUNITY_ADMIN_ROLES.includes(myMember.role) ||
              ch.participants.some((p) => p.userId === userId),
          )
        : [];
      return serializeCommunity({ ...c, channels: visibleChannels }, myMember, userId);
    }),
    recentAnnouncements: announcementMessages.map((m) => ({
      ...serializeMessage(m, userId),
      communityName: m.conversation.community?.name ?? null,
      channelTitle: m.conversation.title,
    })),
    upcomingEvents: upcomingEvents.map(serializeAcademicEvent),
    recentResources: recentResources.map((r) => serializeStudyResource(r, userId)),
    recentNotifications: recentNotifications.map(serializeNotification),
  });
});

// Academic Catch-Up feed (missed official announcements, new resources, resolved doubts, upcoming deadlines)
dashboardRouter.get('/catchup', async (req, res) => {
  const userId = req.user!.id;
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const now = new Date();
  const nextTwoWeeks = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true, role: true },
  });
  const activeCommIds = memberships.map((m) => m.communityId);

  if (activeCommIds.length === 0) {
    res.json({
      unreadAnnouncements: [],
      newResources: [],
      resolvedDoubts: [],
      upcomingDeadlines: [],
    });
    return;
  }

  const [announcements, newResources, resolvedDoubts, upcomingDeadlines] = await Promise.all([
    prisma.subjectAnnouncement.findMany({
      where: {
        communityId: { in: activeCommIds },
        reads: { none: { userId } },
      },
      orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }],
      take: 15,
      include: {
        community: { select: { id: true, name: true } },
        author: { select: publicUserSelect },
        attachment: true,
        reads: true,
        replies: {
          orderBy: { createdAt: 'asc' },
          include: { author: { select: publicUserSelect } },
        },
      },
    }),
    prisma.studyResource.findMany({
      where: {
        communityId: { in: activeCommIds },
        moderationStatus: 'APPROVED',
        isOutdated: false,
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'desc' },
      take: 15,
      include: {
        uploader: { select: publicUserSelect },
        attachment: true,
        community: { select: { id: true, name: true } },
        unit: { select: { id: true, title: true } },
        bookmarks: { where: { userId } },
        readingProgresses: { where: { userId } },
        feedbacks: true,
      },
    }),
    prisma.academicQuestion.findMany({
      where: {
        communityId: { in: activeCommIds },
        status: 'RESOLVED',
        updatedAt: { gte: since },
      },
      orderBy: { updatedAt: 'desc' },
      take: 12,
      include: {
        author: { select: publicUserSelect },
        unit: { select: { id: true, title: true } },
        resource: { select: { id: true, title: true } },
        votes: true,
        answers: { include: { author: { select: publicUserSelect }, votes: true } },
      },
    }),
    prisma.academicEvent.findMany({
      where: {
        communityId: { in: activeCommIds },
        startsAt: { gte: now, lte: nextTwoWeeks },
      },
      orderBy: { startsAt: 'asc' },
      take: 12,
      include: {
        createdBy: { select: publicUserSelect },
        community: { select: { id: true, name: true } },
      },
    }),
  ]);

  res.json({
    unreadAnnouncements: announcements.map((a) => serializeSubjectAnnouncement(a, userId)),
    newResources: newResources.map((r) => serializeStudyResource(r, userId)),
    resolvedDoubts: resolvedDoubts.map((q) => serializeQuestion(q, userId)),
    upcomingDeadlines: upcomingDeadlines.map(serializeAcademicEvent),
  });
});
