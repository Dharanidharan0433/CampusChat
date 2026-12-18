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
  const allowedUsers = recipients.filter((user) =>
    isAllowedByPreferences(params.type, user.examModeEnabled, user.notificationPreferences),
  );
  if (allowedUsers.length === 0) return 0;

  let skippedSet = new Set<string>();
  if (params.dedupKey) {
    const recentDupes = await prisma.notification.findMany({
      where: {
        userId: { in: allowedUsers.map((u) => u.id) },
        type: params.type,
        createdAt: { gte: new Date(Date.now() - 60_000) },
        metadata: { path: ['dedupKey'], equals: params.dedupKey },
      },
      select: { userId: true },
    });
    skippedSet = new Set(recentDupes.map((d) => d.userId));
  }

  const targetUsers = allowedUsers.filter((u) => !skippedSet.has(u.id));
  if (targetUsers.length === 0) return 0;

  const baseMetadata = {
    ...(params.metadata ?? {}),
    ...(params.dedupKey ? { dedupKey: params.dedupKey } : {}),
  } as Prisma.InputJsonValue;

  const createdRows = await prisma.notification.createManyAndReturn({
    data: targetUsers.map((user) => {
      const hidePreview = Boolean(params.isPrivatePreviewSensitive && user.hideNotificationPreviews);
      return {
        userId: user.id,
        type: params.type,
        title: hidePreview ? 'New CampusChat message' : params.title,
        body: hidePreview ? 'Open CampusChat to view this message.' : params.body,
        linkUrl: params.linkUrl ?? null,
        metadata: baseMetadata,
      };
    }),
  });

  const expoPushMessages: Array<{ to: string; title: string; body: string; data?: Record<string, unknown> }> = [];
  const userById = new Map(targetUsers.map((u) => [u.id, u]));

  for (const notif of createdRows) {
    if (io) {
      io.to(`user:${notif.userId}`).emit('notification:new', {
        notification: serializeNotification(notif),
      });
    }
    const u = userById.get(notif.userId);
    if (!u) continue;
    for (const dt of u.devicePushTokens) {
      if (dt.token.startsWith('ExponentPushToken[')) {
        expoPushMessages.push({
          to: dt.token,
          title: notif.title,
          body: notif.body,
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
        signal: AbortSignal.timeout(8000),
      })
        .then(async (resp) => {
          if (!resp.ok) {
            console.warn(`Expo Push API returned HTTP ${resp.status} for batch size ${batch.length}`);
            return;
          }
          const json = (await resp.json().catch(() => null)) as
            | { data?: Array<{ status?: string; details?: { error?: string } }> }
            | null;
          if (json?.data?.length) {
            const invalidTokens = batch
              .filter((_, idx) => json.data?.[idx]?.details?.error === 'DeviceNotRegistered')
              .map((m) => m.to);
            if (invalidTokens.length > 0) {
              await prisma.devicePushToken
                .deleteMany({ where: { token: { in: invalidTokens } } })
                .catch(() => undefined);
            }
          }
        })
        .catch(() => undefined);
    }
  }

  return createdRows.length;
}
