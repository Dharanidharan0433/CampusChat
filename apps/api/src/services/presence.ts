import { prisma } from '../lib/prisma.js';

const activeSocketsByUser = new Map<string, Set<string>>();

export function registerSocketConnection(userId: string, socketId: string): boolean {
  let sockets = activeSocketsByUser.get(userId);
  const wasOffline = !sockets || sockets.size === 0;
  if (!sockets) {
    sockets = new Set();
    activeSocketsByUser.set(userId, sockets);
  }
  sockets.add(socketId);
  return wasOffline;
}

export function unregisterSocketConnection(userId: string, socketId: string): boolean {
  const sockets = activeSocketsByUser.get(userId);
  if (!sockets) return false;
  sockets.delete(socketId);
  if (sockets.size === 0) {
    activeSocketsByUser.delete(userId);
    return true; // became offline
  }
  return false;
}

export function isUserOnline(userId: string): boolean {
  const sockets = activeSocketsByUser.get(userId);
  return Boolean(sockets && sockets.size > 0);
}

export function getOnlineUserIds(): string[] {
  const online: string[] = [];
  for (const [userId, sockets] of activeSocketsByUser.entries()) {
    if (sockets.size > 0) {
      online.push(userId);
    }
  }
  return online;
}

export function clearPresenceRegistry(): void {
  activeSocketsByUser.clear();
}

/**
 * Returns user IDs permitted to observe this user's live presence:
 * peers sharing an active conversation, active subject community, or active institution
 * (excluding blocked relationships in either direction).
 */
export async function getVisiblePresencePeers(userId: string): Promise<string[]> {
  const [myConvs, myComms, myInsts, blocks] = await Promise.all([
    prisma.conversationParticipant.findMany({
      where: { userId },
      select: { conversationId: true },
    }),
    prisma.communityMember.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { communityId: true },
    }),
    prisma.institutionMembership.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { institutionId: true },
    }),
    prisma.userBlock.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    }),
  ]);

  const blockedSet = new Set<string>([userId]);
  for (const b of blocks) {
    blockedSet.add(b.blockerId);
    blockedSet.add(b.blockedId);
  }

  const convIds = myConvs.map((c) => c.conversationId);
  const commIds = myComms.map((c) => c.communityId);
  const instIds = myInsts.map((i) => i.institutionId);

  const [convPeers, commPeers, instPeers] = await Promise.all([
    convIds.length
      ? prisma.conversationParticipant.findMany({
          where: { conversationId: { in: convIds }, userId: { notIn: Array.from(blockedSet) } },
          select: { userId: true },
        })
      : [],
    commIds.length
      ? prisma.communityMember.findMany({
          where: {
            communityId: { in: commIds },
            status: 'ACTIVE',
            userId: { notIn: Array.from(blockedSet) },
          },
          select: { userId: true },
        })
      : [],
    instIds.length
      ? prisma.institutionMembership.findMany({
          where: {
            institutionId: { in: instIds },
            status: 'ACTIVE',
            userId: { notIn: Array.from(blockedSet) },
          },
          select: { userId: true },
        })
      : [],
  ]);

  const peerIds = new Set<string>();
  for (const r of convPeers) peerIds.add(r.userId);
  for (const r of commPeers) peerIds.add(r.userId);
  for (const r of instPeers) peerIds.add(r.userId);
  return Array.from(peerIds);
}

export async function emitScopedPresence(
  io: { to: (room: string) => { emit: (ev: 'presence:update', payload: { userId: string; status: 'ONLINE' | 'OFFLINE'; lastSeenAt: string }) => void } },
  userId: string,
  status: 'ONLINE' | 'OFFLINE',
  lastSeenAt: string,
): Promise<void> {
  const peers = await getVisiblePresencePeers(userId);
  const payload = { userId, status, lastSeenAt };
  for (const peerId of peers) {
    io.to(`user:${peerId}`).emit('presence:update', payload);
  }
}
