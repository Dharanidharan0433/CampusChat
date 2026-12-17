import type { NotificationType, Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { serializeNotification } from '../lib/serializers.js';
import { getSocketServer } from './messaging.js';

interface PrefMap {
  directMessages?: boolean;
  groupMessages?: boolean;
  announcements?: boolean;
  resources?: boolean;
  doubts?: boolean;
  deadlines?: boolean;
  examModeAllowOfficialOnly?: boolean;
}

const EXAM_MODE_ALLOWED_TYPES = new Set<NotificationType>([
  'ANNOUNCEMENT',
  'EVENT_REMINDER',
  'ENROLLMENT_APPROVED',
  'FACULTY_VERIFICATION',
  'RESOURCE_MODERATION',
]);

function isAllowedByPreferences(type: NotificationType, examMode: boolean, rawPrefs: unknown): boolean {
  const prefs: PrefMap = rawPrefs && typeof rawPrefs === 'object' ? (rawPrefs as PrefMap) : {};

  if (examMode && (prefs.examModeAllowOfficialOnly ?? true) && !EXAM_MODE_ALLOWED_TYPES.has(type)) {
    return false;
  }

  switch (type) {
    case 'MESSAGE':
      return prefs.directMessages ?? true;
    case 'GROUP_MESSAGE':
      return prefs.groupMessages ?? true;
    case 'ANNOUNCEMENT':
      return prefs.announcements ?? true;
    case 'RESOURCE_NEW':
    case 'RESOURCE_MODERATION':
      return prefs.resources ?? true;
    case 'DOUBT_ANSWERED':
    case 'DOUBT_ACCEPTED':
      return prefs.doubts ?? true;
    case 'EVENT_REMINDER':
      return prefs.deadlines ?? true;
    default:
      return true;
  }
}

export async function dispatchNotifications(params: {
  recipientIds: string[];
  excludeUserId?: string;
  type: NotificationType;
  title: string;
  body: string;
  isPrivatePreviewSensitive?: boolean;
  linkUrl?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
  dedupKey?: string;
}): Promise<number> {
  const uniqueIds = Array.from(new Set(params.recipientIds)).filter(
    (id) => id && id !== params.excludeUserId,
  );
  if (uniqueIds.length === 0) return 0;

  const recipients = await prisma.user.findMany({
    where: {
      id: { in: uniqueIds },
      isSuspended: false,
    },
    select: {
      id: true,
      examModeEnabled: true,
      hideNotificationPreviews: true,
      notificationPreferences: true,
      devicePushTokens: { select: { token: true } },
    },
  });

  const io = getSocketServer();
  let createdCount = 0;
  const expoPushMessages: Array<{ to: string; title: string; body: string; data?: Record<string, unknown> }> = [];

  for (const user of recipients) {
    if (!isAllowedByPreferences(params.type, user.examModeEnabled, user.notificationPreferences)) {
      continue;
    }

    if (params.dedupKey) {
      const existing = await prisma.notification.findFirst({
        where: {
          userId: user.id,
          type: params.type,
          createdAt: { gte: new Date(Date.now() - 60_000) },
          metadata: { path: ['dedupKey'], equals: params.dedupKey },
        },
        select: { id: true },
      });
      if (existing) continue;
    }

    const hidePreview = Boolean(params.isPrivatePreviewSensitive && user.hideNotificationPreviews);
    const displayBody = hidePreview ? 'Open CampusChat to view this message.' : params.body;

    const notif = await prisma.notification.create({
      data: {
        userId: user.id,
        type: params.type,
        title: params.title,
        body: displayBody,
        linkUrl: params.linkUrl ?? null,
        metadata: {
          ...(params.metadata ?? {}),
          ...(params.dedupKey ? { dedupKey: params.dedupKey } : {}),
        } as Prisma.InputJsonValue,
      },
    });
    createdCount += 1;

    if (io) {
      io.to(`user:${user.id}`).emit('notification:new', {
        notification: serializeNotification(notif),
      });
    }

    for (const dt of user.devicePushTokens) {
      if (dt.token.startsWith('ExponentPushToken[')) {
        expoPushMessages.push({
          to: dt.token,
          title: params.title,
          body: displayBody,
          data: { notificationId: notif.id, linkUrl: params.linkUrl ?? undefined },
        });
      }
    }
  }

  // Remote Expo Push dispatch runs only outside test/local-no-op environments
  if (expoPushMessages.length > 0 && env.NODE_ENV === 'production') {
    for (let i = 0; i < expoPushMessages.length; i += 100) {
      const batch = expoPushMessages.slice(i, i + 100);
      void fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
      })
        .then((resp) => {
          if (!resp.ok) {
            console.warn(`Expo Push API returned HTTP ${resp.status} for batch size ${batch.length}`);
          }
        })
        .catch(() => undefined);
    }
  }

  return createdCount;
}
