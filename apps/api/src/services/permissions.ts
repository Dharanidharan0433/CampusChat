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

    if (
      conversation.isAnnouncementOnly &&
      (!communityRole || !COMMUNITY_MANAGER_ROLES.includes(communityRole))
    ) {
      throw new ForbiddenError(
        'Only community moderators and admins can post in announcement channels',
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
