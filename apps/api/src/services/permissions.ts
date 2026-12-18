import type { CommunityRole, Conversation, ConversationParticipant } from '@prisma/client';
import { ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

export const COMMUNITY_MANAGER_ROLES: CommunityRole[] = ['OWNER', 'ADMIN', 'MODERATOR'];
export const COMMUNITY_ADMIN_ROLES: CommunityRole[] = ['OWNER', 'ADMIN'];

export async function isBlockedBetween(userA: string, userB: string): Promise<boolean> {
  if (userA === userB) return false;
  const block = await prisma.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: userA, blockedId: userB },
        { blockerId: userB, blockedId: userA },
      ],
    },
    select: { id: true },
  });
  return Boolean(block);
}

export async function assertCommunityMember(
  userId: string,
  communityId: string,
  allowedRoles?: CommunityRole[],
) {
  const member = await prisma.communityMember.findUnique({
    where: {
      communityId_userId: { communityId, userId },
    },
  });

  if (!member || member.status !== 'ACTIVE') {
    throw new ForbiddenError('Active membership in this subject is required', 'NOT_COMMUNITY_MEMBER');
  }

  if (allowedRoles && !allowedRoles.includes(member.role)) {
    throw new ForbiddenError('Insufficient subject role permissions', 'INSUFFICIENT_ROLE');
  }

  return member;
}

export async function assertInstitutionMember(
  userId: string,
  institutionId: string,
  allowedRoles?: Array<'INSTITUTION_ADMIN' | 'FACULTY' | 'STUDENT' | 'STAFF'>,
) {
  const membership = await prisma.institutionMembership.findUnique({
    where: {
      institutionId_userId: { institutionId, userId },
    },
  });

  if (!membership || membership.status !== 'ACTIVE') {
    throw new ForbiddenError('Active institution membership is required', 'NOT_INSTITUTION_MEMBER');
  }

  if (allowedRoles && !allowedRoles.includes(membership.role)) {
    throw new ForbiddenError('Insufficient institution role permissions', 'INSUFFICIENT_INSTITUTION_ROLE');
  }

  return membership;
}

export async function assertInstitutionAdmin(userId: string, institutionId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { platformRole: true },
  });
  if (user?.platformRole === 'PLATFORM_ADMIN') {
    return null;
  }
  return assertInstitutionMember(userId, institutionId, ['INSTITUTION_ADMIN']);
}

export async function assertCanCreateOfficialSubject(userId: string, institutionId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { platformRole: true, isVerifiedFaculty: true },
  });
  if (!user) throw new ForbiddenError('Account not found');
  if (user.platformRole === 'PLATFORM_ADMIN') return;

  const membership = await assertInstitutionMember(userId, institutionId);
  if (membership.role === 'INSTITUTION_ADMIN') return;
  if (membership.role === 'FACULTY' && user.isVerifiedFaculty) return;

  throw new ForbiddenError(
    'Only verified faculty or institution administrators can create official academic subjects',
    'OFFICIAL_SUBJECT_FORBIDDEN',
  );
}

export interface ConversationAccessContext {
  conversation: Conversation;
  participant: ConversationParticipant | null;
  communityRole: CommunityRole | null;
  mutedUntil: Date | null;
}

export async function assertConversationAccess(
  userId: string,
  conversationId: string,
  options: { requireWrite?: boolean } = {},
): Promise<ConversationAccessContext> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
  });

  if (!conversation) {
    throw new NotFoundError('Conversation not found');
  }

  let participant = await prisma.conversationParticipant.findUnique({
    where: {
      conversationId_userId: { conversationId, userId },
    },
  });

  let communityRole: CommunityRole | null = null;
  let mutedUntil: Date | null = null;

  if (conversation.type === 'CHANNEL' && conversation.communityId) {
    const [member, community] = await Promise.all([
      prisma.communityMember.findUnique({
        where: {
          communityId_userId: { communityId: conversation.communityId, userId },
        },
      }),
      prisma.community.findUnique({
        where: { id: conversation.communityId },
        select: { postingPolicy: true },
      }),
    ]);
    if (!member || member.status !== 'ACTIVE') {
      throw new ForbiddenError('You are not an active member of this subject', 'NOT_COMMUNITY_MEMBER');
    }
    communityRole = member.role;
    mutedUntil = member.mutedUntil;

    if (conversation.isPrivate && !participant && !COMMUNITY_ADMIN_ROLES.includes(member.role)) {
      throw new ForbiddenError('You do not have access to this private channel', 'PRIVATE_CHANNEL');
    }

    if (
      options.requireWrite &&
      community?.postingPolicy === 'ADMINS_ONLY' &&
      !COMMUNITY_MANAGER_ROLES.includes(member.role)
    ) {
      throw new ForbiddenError(
        'Posting in this subject is currently restricted to workspace administrators',
        'POSTING_RESTRICTED',
      );
    }

    // Auto-enroll community member as participant for public channels so read cursors work uniformly
    if (!participant && !conversation.isPrivate) {
      participant = await prisma.conversationParticipant.create({
        data: {
          conversationId,
          userId,
          role: COMMUNITY_ADMIN_ROLES.includes(member.role) ? 'ADMIN' : 'MEMBER',
        },
      });
    }
  } else if (!participant) {
    throw new ForbiddenError('You are not a participant in this conversation', 'NOT_PARTICIPANT');
  }

  if (options.requireWrite) {
    if (mutedUntil && mutedUntil > new Date()) {
      throw new ForbiddenError('You are temporarily muted in this community', 'USER_MUTED');
    }

    const canBypassRestrict =
      (conversation.type === 'CHANNEL' &&
        Boolean(communityRole && COMMUNITY_MANAGER_ROLES.includes(communityRole))) ||
      (conversation.type === 'GROUP' && participant?.role === 'ADMIN');

    if ((conversation.isAnnouncementOnly || conversation.postingPolicy === 'ADMINS_ONLY') && !canBypassRestrict) {
      throw new ForbiddenError(
        conversation.type === 'GROUP'
          ? 'Only group administrators can send messages right now'
          : 'Only community moderators and admins can post in announcement channels',
        'ANNOUNCEMENT_ONLY',
      );
    }

    if (conversation.type === 'DIRECT') {
      const other = await prisma.conversationParticipant.findFirst({
        where: { conversationId, userId: { not: userId } },
        select: { userId: true },
      });
      if (other && (await isBlockedBetween(userId, other.userId))) {
        throw new ForbiddenError('Cannot send messages because a block exists between users', 'USER_BLOCKED');
      }
    }
  }

  return { conversation, participant, communityRole, mutedUntil };
}

/**
 * Batch conversation read access check (avoids N+1 assertConversationAccess loops on Library/Bookmarks lists).
 */
export async function getAccessibleConversationIds(
  userId: string,
  conversationIds: string[],
): Promise<Set<string>> {
  const uniqueIds = Array.from(new Set(conversationIds));
  if (uniqueIds.length === 0) return new Set();

  const [convs, parts] = await Promise.all([
    prisma.conversation.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, type: true, communityId: true, isPrivate: true },
    }),
    prisma.conversationParticipant.findMany({
      where: { userId, conversationId: { in: uniqueIds } },
      select: { conversationId: true },
    }),
  ]);

  const partSet = new Set(parts.map((p) => p.conversationId));
  const communityIds = Array.from(
    new Set(convs.filter((c) => c.type === 'CHANNEL' && c.communityId).map((c) => c.communityId!)),
  );
  const memberships =
    communityIds.length > 0
      ? await prisma.communityMember.findMany({
          where: { userId, communityId: { in: communityIds }, status: 'ACTIVE' },
          select: { communityId: true, role: true },
        })
      : [];
  const memberRoleMap = new Map(memberships.map((m) => [m.communityId, m.role]));

  const accessible = new Set<string>();
  for (const conv of convs) {
    if (conv.type === 'CHANNEL' && conv.communityId) {
      const role = memberRoleMap.get(conv.communityId);
      if (!role) continue;
      if (conv.isPrivate && !partSet.has(conv.id) && !COMMUNITY_ADMIN_ROLES.includes(role)) {
        continue;
      }
      accessible.add(conv.id);
    } else if (partSet.has(conv.id)) {
      accessible.add(conv.id);
    }
  }
  return accessible;
}
