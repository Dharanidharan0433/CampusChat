import type { Server } from 'socket.io';
import type { ClientToServerEvents, MessageDTO, ServerToClientEvents } from '@mca/shared';
import { BadRequestError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { type FullMessageRecord, publicUserSelect, serializeMessage } from '../lib/serializers.js';
import { dispatchNotifications } from './notifications.js';
import { assertConversationAccess } from './permissions.js';

export const fullMessageInclude = {
  sender: { select: publicUserSelect },
  attachments: true,
  receipts: true,
  reactions: true,
  bookmarks: true,
  poll: {
    include: {
      options: { orderBy: { orderIndex: 'asc' as const } },
      votes: true,
    },
  },
  _count: { select: { replies: true } },
  replyTo: {
    include: {
      sender: { select: { displayName: true } },
    },
  },
  forwardedFrom: {
    select: {
      sender: { select: { displayName: true } },
    },
  },
} as const;

let ioInstance: Server<ClientToServerEvents, ServerToClientEvents> | null = null;

export function setSocketServer(io: Server<ClientToServerEvents, ServerToClientEvents>): void {
  ioInstance = io;
}

export function getSocketServer(): Server<ClientToServerEvents, ServerToClientEvents> | null {
  return ioInstance;
}

export async function createPersistedMessage(params: {
  senderId: string;
  conversationId: string;
  body: string;
  attachmentIds?: string[];
  replyToId?: string | null;
  forwardedFromId?: string | null;
  clientTempId?: string;
}): Promise<MessageDTO> {
  const { conversation } = await assertConversationAccess(params.senderId, params.conversationId, {
    requireWrite: true,
  });

  if (params.clientTempId) {
    const duplicate = await prisma.message.findUnique({
      where: {
        conversationId_senderId_clientMessageId: {
          conversationId: params.conversationId,
          senderId: params.senderId,
          clientMessageId: params.clientTempId,
        },
      },
      include: fullMessageInclude,
    });
    if (duplicate) {
      return serializeMessage(duplicate, params.senderId);
    }
  }

  const attachmentIds = params.attachmentIds ?? [];
  if (attachmentIds.length > 0) {
    const ownedAttachments = await prisma.attachment.findMany({
      where: {
        id: { in: attachmentIds },
        uploaderId: params.senderId,
        messageId: null,
      },
      select: { id: true },
    });
    if (ownedAttachments.length !== attachmentIds.length) {
      throw new BadRequestError('One or more attachments are invalid or already linked');
    }
  }

  if (params.replyToId) {
    const parent = await prisma.message.findFirst({
      where: { id: params.replyToId, conversationId: params.conversationId },
      select: { id: true },
    });
    if (!parent) {
      throw new BadRequestError('Reply target message not found in this conversation');
    }
  }

  const participants = await prisma.conversationParticipant.findMany({
    where: { conversationId: params.conversationId },
    select: { userId: true, notificationsMuted: true, mutedUntil: true, deletedAt: true },
  });

  const otherParticipants = participants.filter((p) => p.userId !== params.senderId);
  const now = new Date();
  const messageType = params.body.trim().length === 0 && attachmentIds.length > 0 ? 'FILE' : 'TEXT';

  // NOTE: Delivery receipts are NOT synthesized here; recipients emit message:delivered upon real receipt.
  let saved: FullMessageRecord;
  try {
    saved = await prisma.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: {
          conversationId: params.conversationId,
          senderId: params.senderId,
          body: params.body,
          type: messageType,
          clientMessageId: params.clientTempId ?? null,
          replyToId: params.replyToId ?? null,
          forwardedFromId: params.forwardedFromId ?? null,
        },
      });

      if (attachmentIds.length > 0) {
        await tx.attachment.updateMany({
          where: { id: { in: attachmentIds }, uploaderId: params.senderId },
          data: { messageId: created.id },
        });
      }

      await tx.conversation.update({
        where: { id: params.conversationId },
        data: { lastMessageAt: now },
      });

      // Re-open conversation in chat list for any participant who previously deleted it locally
      await tx.conversationParticipant.updateMany({
        where: { conversationId: params.conversationId, deletedAt: { not: null } },
        data: { deletedAt: null },
      });

      await tx.conversationParticipant.updateMany({
        where: { conversationId: params.conversationId, userId: params.senderId },
        data: { lastReadAt: now, lastReadMessageId: created.id, markedUnread: false },
      });

      return tx.message.findUniqueOrThrow({
        where: { id: created.id },
        include: fullMessageInclude,
      });
    });
  } catch (err) {
    if (
      params.clientTempId &&
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002'
    ) {
      const existing = await prisma.message.findUnique({
        where: {
          conversationId_senderId_clientMessageId: {
            conversationId: params.conversationId,
            senderId: params.senderId,
            clientMessageId: params.clientTempId,
          },
        },
        include: fullMessageInclude,
      });
      if (existing) {
        return serializeMessage(existing, params.senderId);
      }
    }
    throw err;
  }

  const dto = serializeMessage(saved);

  const mentionMatches = Array.from(params.body.matchAll(/@([a-zA-Z0-9_]{3,32})/g)).map((m) =>
    m[1]!.toLowerCase(),
  );

  if (otherParticipants.length > 0 && conversation.type !== 'SELF') {
    const otherIds = otherParticipants.map((p) => p.userId);
    const mutedSet = new Set(
      otherParticipants
        .filter((p) => p.notificationsMuted || (p.mutedUntil && p.mutedUntil > now))
        .map((p) => p.userId),
    );

    const mentionedUsers =
      mentionMatches.length > 0
        ? await prisma.user.findMany({
            where: {
              username: { in: mentionMatches },
              id: { in: otherIds },
            },
            select: { id: true },
          })
        : [];
    const mentionedIds = new Set(mentionedUsers.map((u) => u.id));

    const blockers = await prisma.userBlock.findMany({
      where: { blockerId: { in: otherIds }, blockedId: params.senderId },
      select: { blockerId: true },
    });
    const blockerSet = new Set(blockers.map((b) => b.blockerId));

    const notifyTargets = otherIds.filter(
      (uid) => !blockerSet.has(uid) && (!mutedSet.has(uid) || mentionedIds.has(uid)),
    );

    if (notifyTargets.length > 0) {
      const preview = dto.body ? dto.body.slice(0, 100) : `Shared ${dto.attachments.length} file(s)`;
      const convLabel = conversation.title || dto.sender.displayName;
      const linkUrl =
        conversation.type === 'CHANNEL' && conversation.communityId
          ? `/subjects/${conversation.communityId}?tab=chat`
          : `/chats?conversationId=${conversation.id}`;

      const mentionTargets = notifyTargets.filter((uid) => mentionedIds.has(uid));
      const regularTargets = notifyTargets.filter((uid) => !mentionedIds.has(uid));

      if (mentionTargets.length > 0) {
        await dispatchNotifications({
          recipientIds: mentionTargets,
          excludeUserId: params.senderId,
          type: 'MENTION',
          title: `${dto.sender.displayName} mentioned you`,
          body: preview,
          isPrivatePreviewSensitive: true,
          linkUrl,
          metadata: { conversationId: conversation.id, messageId: dto.id },
        });
      }

      if (regularTargets.length > 0) {
        await dispatchNotifications({
          recipientIds: regularTargets,
          excludeUserId: params.senderId,
          type: conversation.type === 'GROUP' ? 'GROUP_MESSAGE' : 'MESSAGE',
          title: `New message in ${convLabel}`,
          body: preview,
          isPrivatePreviewSensitive: true,
          linkUrl,
          metadata: { conversationId: conversation.id, messageId: dto.id },
        });
      }

      if (ioInstance) {
        for (const uid of notifyTargets) {
          ioInstance.to(`user:${uid}`).emit('conversation:updated', {
            conversationId: conversation.id,
          });
        }
      }
    }
  }

  if (ioInstance) {
    const typingStopPayload = {
      conversationId: params.conversationId,
      userId: params.senderId,
      displayName: dto.sender.displayName,
      isTyping: false,
      at: Date.now(),
    };
    ioInstance.to(`conv:${params.conversationId}`).emit('typing:update', typingStopPayload);
    for (const participant of otherParticipants) {
      ioInstance.to(`user:${participant.userId}`).emit('typing:update', typingStopPayload);
    }
    ioInstance.to(`conv:${params.conversationId}`).emit('message:new', {
      message: dto,
      clientTempId: params.clientTempId,
    });
  }

  return dto;
}
