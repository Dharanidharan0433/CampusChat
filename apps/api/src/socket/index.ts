import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import {
  SendMessageSchema,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@mca/shared';
import { allowedOrigins, env } from '../config/env.js';
import { ACCESS_COOKIE_NAME, verifyAccessToken } from '../lib/jwt.js';
import { isUserVerificationSatisfied, isVerificationRequired } from '../middleware/auth.js';
import { prisma } from '../lib/prisma.js';
import { createPersistedMessage, setSocketServer } from '../services/messaging.js';
import { assertConversationAccess } from '../services/permissions.js';
import {
  emitScopedPresence,
  getOnlineUserIds,
  getVisiblePresencePeers,
  registerSocketConnection,
  unregisterSocketConnection,
} from '../services/presence.js';

interface SocketData {
  userId: string;
  sessionId: string;
  displayName: string;
  showOnlineStatus: boolean;
  initialConvIds: string[];
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

export function attachSocketServer(httpServer: HttpServer) {
  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(
    httpServer,
    {
      cors: {
        origin: allowedOrigins,
        credentials: true,
      },
      pingTimeout: 20000,
      pingInterval: 25000,
      connectionStateRecovery: {
        maxDisconnectionDuration: 120_000,
        skipMiddlewares: false,
      },
    },
  );

  // Authenticate every Socket.IO connection via HTTP-only JWT access cookie
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const authToken =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token
          : undefined;
      const token = cookies[ACCESS_COOKIE_NAME] || authToken;
      if (!token) {
        next(new Error('UNAUTHORIZED'));
        return;
      }

      const payload = verifyAccessToken(token);
      const [user, session] = await Promise.all([
        prisma.user.findUnique({
          where: { id: payload.sub },
          select: {
            id: true,
            email: true,
            displayName: true,
            isSuspended: true,
            emailVerifiedAt: true,
            phoneVerifiedAt: true,
            showOnlineStatus: true,
          },
        }),
        prisma.session.findUnique({
          where: { id: payload.sessionId },
          select: { id: true, revokedAt: true, expiresAt: true },
        }),
      ]);

      if (!user || user.isSuspended || !session || session.revokedAt || session.expiresAt < new Date()) {
        next(new Error('SESSION_INVALID'));
        return;
      }

      if (isVerificationRequired() && !isUserVerificationSatisfied(user)) {
        next(new Error('EMAIL_NOT_VERIFIED'));
        return;
      }

      const [participations, memberships] = await Promise.all([
        prisma.conversationParticipant.findMany({
          where: { userId: user.id },
          select: { conversationId: true },
        }),
        prisma.communityMember.findMany({
          where: { userId: user.id, status: 'ACTIVE' },
          select: { communityId: true },
        }),
      ]);

      const publicChannels = memberships.length
        ? await prisma.conversation.findMany({
            where: {
              communityId: { in: memberships.map((m) => m.communityId) },
              isPrivate: false,
            },
            select: { id: true },
          })
        : [];

      socket.data.userId = user.id;
      socket.data.sessionId = session.id;
      socket.data.displayName = user.displayName;
      socket.data.showOnlineStatus = user.showOnlineStatus;
      socket.data.initialConvIds = Array.from(
        new Set([
          ...participations.map((p) => p.conversationId),
          ...publicChannels.map((c) => c.id),
        ]),
      );

      // Join authorized rooms during handshake middleware so rooms are active before client 'connect' fires
      await socket.join(`user:${user.id}`);
      await socket.join(`session:${session.id}`);
      for (const id of socket.data.initialConvIds) {
        await socket.join(`conv:${id}`);
      }
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const { userId, displayName, showOnlineStatus } = socket.data;
    const eventWindowMs = 60_000;
    const socketEventBuckets = new Map<string, { count: number; resetAt: number }>();
    const allowSocketEvent = (bucketKey: string, limit: number): boolean => {
      if (env.NODE_ENV === 'test') return true;
      const now = Date.now();
      const entry = socketEventBuckets.get(bucketKey);
      if (!entry || now > entry.resetAt) {
        socketEventBuckets.set(bucketKey, { count: 1, resetAt: now + eventWindowMs });
        return true;
      }
      if (entry.count >= limit) return false;
      entry.count += 1;
      return true;
    };

    const activeTypingConvs = new Set<string>();
    const convPeerIdsCache = new Map<string, { peerIds: string[]; fetchedAt: number }>();

    const getConversationPeerIds = async (conversationId: string): Promise<string[]> => {
      const cached = convPeerIdsCache.get(conversationId);
      if (cached && Date.now() - cached.fetchedAt < 30_000) {
        return cached.peerIds;
      }
      const rows = await prisma.conversationParticipant.findMany({
        where: { conversationId, userId: { not: userId } },
        select: { userId: true },
      });
      const peerIds = rows.map((r) => r.userId);
      convPeerIdsCache.set(conversationId, { peerIds, fetchedAt: Date.now() });
      return peerIds;
    };

    const emitTypingUpdate = async (conversationId: string, isTyping: boolean) => {
      const payload = {
        conversationId,
        userId,
        displayName,
        isTyping,
        at: Date.now(),
      };
      socket.to(`conv:${conversationId}`).emit('typing:update', payload);
      const cached = convPeerIdsCache.get(conversationId);
      const peerIds =
        cached && Date.now() - cached.fetchedAt < 30_000
          ? cached.peerIds
          : await getConversationPeerIds(conversationId).catch(() => [] as string[]);
      for (const peerId of peerIds) {
        io.to(`user:${peerId}`).emit('typing:update', payload);
      }
    };

    // Register all event handlers synchronously before any async I/O so early client emits are never dropped
    socket.on('conversation:join', async ({ conversationId }, cb) => {
      try {
        await assertConversationAccess(userId, conversationId);
        await socket.join(`conv:${conversationId}`);
        cb?.({ ok: true });
      } catch (err) {
        cb?.({ ok: false, error: err instanceof Error ? err.message : 'Access denied' });
      }
    });

    socket.on('conversation:leave', ({ conversationId }) => {
      socket.leave(`conv:${conversationId}`);
      activeTypingConvs.delete(conversationId);
      void emitTypingUpdate(conversationId, false);
    });

    socket.on('message:send', async (payload, cb) => {
      try {
        if (!allowSocketEvent('message:send', 90)) {
          cb?.({ ok: false, error: 'Too many messages sent. Slow down briefly.' });
          return;
        }
        const parsed = SendMessageSchema.parse({
          body: payload.body,
          attachmentIds: payload.attachmentIds ?? [],
          replyToId: payload.replyToId ?? null,
          clientTempId: payload.clientTempId,
        });

        const message = await createPersistedMessage({
          senderId: userId,
          conversationId: payload.conversationId,
          body: parsed.body,
          attachmentIds: parsed.attachmentIds,
          replyToId: parsed.replyToId,
          clientTempId: parsed.clientTempId,
        });

        cb?.({ ok: true, data: { message, clientTempId: payload.clientTempId } });
      } catch (err) {
        cb?.({ ok: false, error: err instanceof Error ? err.message : 'Failed to send message' });
      }
    });

    socket.on('typing:start', async ({ conversationId }) => {
      try {
        if (!allowSocketEvent('typing', 120)) return;
        await assertConversationAccess(userId, conversationId, { requireWrite: true });
        activeTypingConvs.add(conversationId);
        await emitTypingUpdate(conversationId, true);
      } catch {
        // Ignore unauthorized typing events
      }
    });

    socket.on('typing:stop', async ({ conversationId }) => {
      try {
        if (!allowSocketEvent('typing', 120)) return;
        await assertConversationAccess(userId, conversationId);
        activeTypingConvs.delete(conversationId);
        await emitTypingUpdate(conversationId, false);
      } catch {
        // Ignore unauthorized typing events
      }
    });

    socket.on('message:delivered', async ({ conversationId, messageIds }) => {
      if (!messageIds.length || !allowSocketEvent('receipts', 180)) return;
      try {
        await assertConversationAccess(userId, conversationId);
        const now = new Date();
        const cappedIds = messageIds.slice(0, 50);
        await prisma.messageReceipt.createMany({
          data: cappedIds.map((messageId) => ({
            messageId,
            userId,
            deliveredAt: now,
          })),
          skipDuplicates: true,
        });
        socket.to(`conv:${conversationId}`).emit('receipt:update', {
          conversationId,
          userId,
          messageIds,
          status: 'DELIVERED',
          at: now.toISOString(),
        });
      } catch {
        // Ignore invalid receipt calls
      }
    });

    socket.on('message:read', async ({ conversationId, lastReadMessageId }) => {
      try {
        if (!allowSocketEvent('receipts', 180)) return;
        const ctx = await assertConversationAccess(userId, conversationId);
        const now = new Date();
        await prisma.conversationParticipant.updateMany({
          where: { conversationId, userId },
          data: {
            lastReadAt: now,
            markedUnread: false,
            ...(lastReadMessageId ? { lastReadMessageId } : {}),
          },
        });

        // Respect reciprocal read-receipt privacy in 1:1 DMs; preserve group accountability
        if (ctx.conversation.type === 'DIRECT') {
          const reader = await prisma.user.findUnique({
            where: { id: userId },
            select: { readReceiptsEnabled: true },
          });
          if (reader && !reader.readReceiptsEnabled) {
            return;
          }
        }

        const unread = await prisma.message.findMany({
          where: {
            conversationId,
            senderId: { not: userId },
            deletedAt: null,
            receipts: { none: { userId, readAt: { not: null } } },
          },
          select: { id: true },
          take: 100,
        });

        if (unread.length > 0) {
          const messageIds = unread.map((m) => m.id);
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
          io.to(`conv:${conversationId}`).emit('receipt:update', {
            conversationId,
            userId,
            messageIds,
            status: 'READ',
            at: now.toISOString(),
          });
          io.to(`user:${userId}`).emit('conversation:updated', { conversationId });
        }
      } catch {
        // Ignore invalid read receipts
      }
    });

    socket.on('disconnecting', () => {
      const typingTargets = new Set<string>(activeTypingConvs);
      for (const room of socket.rooms) {
        if (room.startsWith('conv:')) {
          typingTargets.add(room.slice(5));
        }
      }
      activeTypingConvs.clear();
      for (const conversationId of typingTargets) {
        void emitTypingUpdate(conversationId, false);
      }
    });

    socket.on('disconnect', async () => {
      const wentOffline = unregisterSocketConnection(userId, socket.id);
      if (wentOffline) {
        const now = new Date();
        await prisma.user
          .update({ where: { id: userId }, data: { lastSeenAt: now } })
          .catch(() => undefined);
        if (showOnlineStatus) {
          void emitScopedPresence(io, userId, 'OFFLINE', now.toISOString()).catch(() => undefined);
        }
      }
    });

    const onlineCandidates = getOnlineUserIds().filter((id) => id !== userId);
    if (onlineCandidates.length > 0) {
      void getVisiblePresencePeers(userId)
        .then(async (allowedPeers) => {
          const allowedSet = new Set(allowedPeers);
          const visibleIds = onlineCandidates.filter((id) => allowedSet.has(id));
          if (visibleIds.length === 0) return;
          const visibleOnline = await prisma.user.findMany({
            where: { id: { in: visibleIds }, showOnlineStatus: true, isSuspended: false },
            select: { id: true, lastSeenAt: true },
          });
          for (const onlineUser of visibleOnline) {
            socket.emit('presence:update', {
              userId: onlineUser.id,
              status: 'ONLINE',
              lastSeenAt: (onlineUser.lastSeenAt ?? new Date()).toISOString(),
            });
          }
        })
        .catch(() => undefined);
    }

    const cameOnline = registerSocketConnection(userId, socket.id);
    if (cameOnline) {
      const now = new Date();
      void prisma.user
        .update({ where: { id: userId }, data: { lastSeenAt: now } })
        .then(() => {
          if (showOnlineStatus) {
            void emitScopedPresence(io, userId, 'ONLINE', now.toISOString()).catch(() => undefined);
          }
        })
        .catch(() => undefined);
    }
  });

  setSocketServer(io);
  return io;
}
