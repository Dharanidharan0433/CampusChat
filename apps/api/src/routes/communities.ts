import crypto from 'node:crypto';
import { Router } from 'express';
import {
  CreateChannelSchema,
  CreateCommunityInviteSchema,
  CreateCommunitySchema,
  CreateFlashcardSchema,
  CreateSubjectUnitSchema,
  JoinCommunitySchema,
  RateFlashcardSchema,
  TransferOwnershipSchema,
  UpdateCommunitySchema,
  UpdateMemberRoleSchema,
  UpdateRevisionProgressSchema,
  UpdateSubjectUnitSchema,
} from '@mca/shared';
import { z } from 'zod';
import { BadRequestError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import {
  publicUserSelect,
  serializeAcademicEvent,
  serializeCommunity,
  serializeCommunityInvite,
  serializeConversation,
  serializeFlashcard,
  serializeKnowledgeCard,
  serializeMessage,
  serializeQuestion,
  serializeStudyResource,
  serializeSubjectUnit,
  serializeUser,
} from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit.js';
import { fullMessageInclude, getSocketServer } from '../services/messaging.js';
import { dispatchNotifications } from '../services/notifications.js';
import {
  assertCanCreateOfficialSubject,
  assertCommunityMember,
  assertInstitutionMember,
  COMMUNITY_ADMIN_ROLES,
  COMMUNITY_MANAGER_ROLES,
  isBlockedBetween,
} from '../services/permissions.js';

export const communitiesRouter = Router();
communitiesRouter.use(requireAuth, requireVerifiedEmail);

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${base || 'subject'}-${suffix}`;
}

function generateInviteCode(): string {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

const channelInclude = {
  community: { select: { id: true, name: true } },
  participants: {
    include: { user: { select: publicUserSelect } },
  },
  messages: {
    take: 1,
    orderBy: { createdAt: 'desc' as const },
    include: fullMessageInclude,
  },
} as const;

function buildCommunityInclude(userId: string) {
  return {
    _count: { select: { members: true } },
    members: { where: { userId } },
    units: {
      orderBy: [{ orderIndex: 'asc' as const }, { createdAt: 'asc' as const }],
      include: { revisionProgresses: { where: { userId } } },
    },
    channels: {
      orderBy: { createdAt: 'asc' as const },
      include: channelInclude,
    },
  };
}

communitiesRouter.get('/announcements', async (req, res) => {
  const userId = req.user!.id;
  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true },
  });
  const communityIds = memberships.map((m) => m.communityId);
  if (communityIds.length === 0) {
    res.json({ announcements: [] });
    return;
  }

  const messages = await prisma.message.findMany({
    where: {
      deletedAt: null,
      conversation: {
        communityId: { in: communityIds },
        isAnnouncementOnly: true,
      },
    },
    orderBy: [{ pinnedAt: 'desc' }, { createdAt: 'desc' }],
    take: 40,
    include: {
      ...fullMessageInclude,
      conversation: {
        select: { id: true, title: true, communityId: true, community: { select: { name: true } } },
      },
    },
  });

  res.json({
    announcements: messages.map((m) => ({
      ...serializeMessage(m, userId),
      communityName: m.conversation.community?.name ?? null,
      channelTitle: m.conversation.title,
    })),
  });
});

communitiesRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q ?? '').trim();

  const instMemberships = await prisma.institutionMembership.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { institutionId: true },
  });
  const myInstitutionIds = instMemberships.map((m) => m.institutionId);

  const communities = await prisma.community.findMany({
    where: {
      AND: [
        {
          OR: [
            { members: { some: { userId, status: { in: ['ACTIVE', 'PENDING'] } } } },
            { visibility: 'PUBLIC', subjectKind: 'PEER_STUDY' },
            ...(myInstitutionIds.length > 0
              ? [
                  {
                    visibility: 'PUBLIC' as const,
                    subjectKind: 'OFFICIAL' as const,
                    institutionId: { in: myInstitutionIds },
                  },
                ]
              : []),
          ],
        },
        ...(q
          ? [
              {
                OR: [
                  { name: { contains: q, mode: 'insensitive' as const } },
                  { subjectCode: { contains: q, mode: 'insensitive' as const } },
                  { description: { contains: q, mode: 'insensitive' as const } },
                  { department: { contains: q, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    },
    orderBy: { createdAt: 'desc' },
    include: buildCommunityInclude(userId),
  });

  res.json({
    communities: communities.map((c) => {
      const myMember = c.members[0] ?? null;
      const isActive = myMember?.status === 'ACTIVE';
      const visibleChannels = isActive
        ? c.channels.filter(
            (ch) =>
              !ch.isPrivate ||
              COMMUNITY_ADMIN_ROLES.includes(myMember.role) ||
              ch.participants.some((p) => p.userId === userId),
          )
        : [];
      return serializeCommunity({ ...c, channels: visibleChannels }, myMember, userId);
    }),
  });
});

communitiesRouter.get('/:id', async (req, res) => {
  const userId = req.user!.id;
  const community = await prisma.community.findUnique({
    where: { id: req.params.id },
    include: buildCommunityInclude(userId),
  });
  if (!community) throw new NotFoundError('Subject workspace not found');

  const myMember = community.members[0] ?? null;
  const isActive = myMember?.status === 'ACTIVE';
  if (community.visibility === 'PRIVATE' && !isActive) {
    throw new ForbiddenError('You do not have access to this private subject');
  }
  if (community.subjectKind === 'OFFICIAL' && community.institutionId && !isActive) {
    await assertInstitutionMember(userId, community.institutionId);
  }

  const visibleChannels = isActive
    ? community.channels.filter(
        (ch) =>
          !ch.isPrivate ||
          COMMUNITY_ADMIN_ROLES.includes(myMember.role) ||
          ch.participants.some((p) => p.userId === userId),
      )
    : [];

  res.json({
    community: serializeCommunity({ ...community, channels: visibleChannels }, myMember, userId),
  });
});

communitiesRouter.post('/', async (req, res) => {
  const input = CreateCommunitySchema.parse(req.body);
  const userId = req.user!.id;

  let resolvedInstitutionName = input.institution || null;
  if (input.subjectKind === 'OFFICIAL') {
    if (!input.institutionId) {
      throw new BadRequestError('An institutionId is required to create an official academic subject');
    }
    await assertCanCreateOfficialSubject(userId, input.institutionId);
    const inst = await prisma.institution.findUniqueOrThrow({
      where: { id: input.institutionId },
      select: { name: true },
    });
    resolvedInstitutionName = resolvedInstitutionName ?? inst.name;
  }

  const extraFacultyIds =
    input.subjectKind === 'OFFICIAL' && input.assignedFacultyIds
      ? Array.from(new Set(input.assignedFacultyIds)).filter((id) => id !== userId)
      : [];

  // Single atomic nested create eliminates interactive transaction timeouts (P2028) over cross-region DB links
  const created = await prisma.community.create({
    data: {
      name: input.name,
      slug: slugify(input.name),
      subjectCode: input.subjectCode || null,
      subjectKind: input.subjectKind,
      institutionId: input.subjectKind === 'OFFICIAL' ? input.institutionId ?? null : null,
      campusId: input.subjectKind === 'OFFICIAL' ? input.campusId ?? null : null,
      departmentId: input.subjectKind === 'OFFICIAL' ? input.departmentId ?? null : null,
      programmeId: input.subjectKind === 'OFFICIAL' ? input.programmeId ?? null : null,
      termId: input.subjectKind === 'OFFICIAL' ? input.termId ?? null : null,
      batchSectionId: input.subjectKind === 'OFFICIAL' ? input.batchSectionId ?? null : null,
      institution: resolvedInstitutionName,
      department: input.department || null,
      semester: input.semester || null,
      description: input.description ?? null,
      category: input.category,
      visibility: input.subjectKind === 'PERSONAL' ? 'PRIVATE' : input.visibility,
      requiresApprovalToJoin:
        input.requiresApprovalToJoin ?? (input.subjectKind === 'OFFICIAL' && input.visibility === 'PRIVATE'),
      allowStudentResources: input.allowStudentResources ?? true,
      requireResourceApproval: input.requireResourceApproval ?? false,
      postingPolicy: 'ALL_MEMBERS',
      membersCanInvite: input.subjectKind === 'PERSONAL' ? false : true,
      iconUrl: input.iconUrl ?? null,
      inviteCode: generateInviteCode(),
      ownerId: userId,
      members: {
        create: [
          {
            userId,
            role: 'OWNER',
            status: 'ACTIVE',
            isFacultyAssigned: input.subjectKind === 'OFFICIAL',
          },
          ...extraFacultyIds.map((fid) => ({
            userId: fid,
            role: 'ADMIN' as const,
            status: 'ACTIVE' as const,
            isFacultyAssigned: true,
          })),
        ],
      },
      units: {
        create: {
          title: 'Unit 1: Foundations & Syllabus Overview',
          description: 'Initial syllabus unit for notes, doubts, and revision.',
          orderIndex: 1,
        },
      },
      channels: {
        create: {
          type: 'CHANNEL',
          title: 'general',
          description: 'Primary subject discussion chat',
          createdById: userId,
          isPrivate: false,
          isAnnouncementOnly: false,
          participants: {
            create: [
              { userId, role: 'ADMIN' as const },
              ...extraFacultyIds.map((fid) => ({ userId: fid, role: 'ADMIN' as const })),
            ],
          },
        },
      },
    },
    include: buildCommunityInclude(userId),
  });

  const dto = serializeCommunity(created, created.members[0] ?? null, userId);
  const io = getSocketServer();
  if (io && created.channels[0]?.id) {
    io.in(`user:${userId}`).socketsJoin(`conv:${created.channels[0].id}`);
    for (const fid of extraFacultyIds) {
      io.in(`user:${fid}`).socketsJoin(`conv:${created.channels[0].id}`);
    }
  }
  if (input.subjectKind === 'OFFICIAL') {
    await recordAuditLog({
      actorId: userId,
      institutionId: created.institutionId,
      communityId: created.id,
      action: 'OFFICIAL_SUBJECT_CREATED',
      targetType: 'SUBJECT',
      targetId: created.id,
      metadata: { name: created.name, subjectCode: created.subjectCode },
      ipAddress: req.ip ?? null,
    });
  }
  if (created.visibility === 'PUBLIC') {
    io?.emit('conversation:updated', {
      conversationId: created.channels[0]?.id ?? created.id,
    });
  }

  res.status(201).json({ community: dto });
});

communitiesRouter.post('/join-by-code', async (req, res) => {
  const { inviteCode } = JoinCommunitySchema.parse(req.body);
  if (!inviteCode) throw new BadRequestError('Invite code is required');

  const normalizedCode = inviteCode.toUpperCase();
  const now = new Date();
  let community = await prisma.community.findUnique({
    where: { inviteCode: normalizedCode },
  });
  let usedInviteId: string | null = null;

  if (!community) {
    const invite = await prisma.communityInvite.findUnique({
      where: { code: normalizedCode },
      include: { community: true },
    });
    if (
      !invite ||
      invite.revokedAt ||
      (invite.expiresAt && invite.expiresAt <= now) ||
      (invite.maxUses !== null && invite.useCount >= invite.maxUses)
    ) {
      throw new NotFoundError('Invalid, expired, or revoked invite code');
    }
    community = invite.community;
    usedInviteId = invite.id;
  }

  if (community.subjectKind === 'PERSONAL') {
    throw new ForbiddenError('Personal study workspaces are private to their owner');
  }

  const userId = req.user!.id;
  if (community.subjectKind === 'OFFICIAL' && community.institutionId) {
    await assertInstitutionMember(userId, community.institutionId);
  }

  const existing = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: community.id, userId } },
  });
  if (existing?.status === 'SUSPENDED') {
    throw new ForbiddenError('Your enrollment in this subject is suspended');
  }

  const nextStatus = community.requiresApprovalToJoin && !existing ? ('PENDING' as const) : ('ACTIVE' as const);

  await prisma.$transaction(async (tx) => {
    await tx.communityMember.upsert({
      where: { communityId_userId: { communityId: community.id, userId } },
      create: { communityId: community.id, userId, role: 'MEMBER', status: nextStatus },
      update: existing?.status === 'ACTIVE' ? {} : { status: nextStatus },
    });
    if (usedInviteId) {
      await tx.communityInvite.update({
        where: { id: usedInviteId },
        data: { useCount: { increment: 1 } },
      });
    }
  });

  if (nextStatus === 'PENDING') {
    const managers = await prisma.communityMember.findMany({
      where: { communityId: community.id, role: { in: COMMUNITY_ADMIN_ROLES }, status: 'ACTIVE' },
      select: { userId: true },
    });
    await dispatchNotifications({
      recipientIds: managers.map((m) => m.userId),
      excludeUserId: userId,
      type: 'ENROLLMENT_REQUEST',
      title: `Join request: ${community.name}`,
      body: `${req.user!.displayName} requested to join via invite link.`,
      linkUrl: `/subjects/${community.id}`,
    });
  } else {
    const publicChannels = await prisma.conversation.findMany({
      where: { communityId: community.id, isPrivate: false },
      select: { id: true },
    });
    const io = getSocketServer();
    if (io) {
      for (const ch of publicChannels) {
        io.in(`user:${userId}`).socketsJoin(`conv:${ch.id}`);
        io.to(`user:${userId}`).emit('conversation:updated', { conversationId: ch.id });
      }
    }
  }

  const full = await prisma.community.findUniqueOrThrow({
    where: { id: community.id },
    include: buildCommunityInclude(userId),
  });

  res.json({ community: serializeCommunity(full, full.members[0] ?? null, userId) });
});

communitiesRouter.post('/:id/join', async (req, res) => {
  const { inviteCode } = JoinCommunitySchema.parse(req.body ?? {});
  const userId = req.user!.id;

  const community = await prisma.community.findUnique({ where: { id: req.params.id } });
  if (!community) throw new NotFoundError('Subject not found');
  if (community.subjectKind === 'PERSONAL') {
    throw new ForbiddenError('Personal study workspaces cannot be joined externally');
  }

  if (community.subjectKind === 'OFFICIAL' && community.institutionId) {
    await assertInstitutionMember(userId, community.institutionId);
  }

  const now = new Date();
  let hasValidInvite = Boolean(inviteCode && community.inviteCode === inviteCode.toUpperCase());
  let matchedInviteId: string | null = null;
  if (!hasValidInvite && inviteCode) {
    const inv = await prisma.communityInvite.findFirst({
      where: {
        communityId: community.id,
        code: inviteCode.toUpperCase(),
        revokedAt: null,
      },
    });
    if (
      inv &&
      (!inv.expiresAt || inv.expiresAt > now) &&
      (inv.maxUses === null || inv.useCount < inv.maxUses)
    ) {
      hasValidInvite = true;
      matchedInviteId = inv.id;
    }
  }

  if (community.visibility === 'PRIVATE' && !hasValidInvite && !community.requiresApprovalToJoin) {
    throw new ForbiddenError('A valid invite code is required to join this private subject');
  }

  const existing = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: community.id, userId } },
  });
  if (existing?.status === 'SUSPENDED') {
    throw new ForbiddenError('Your enrollment in this subject is suspended');
  }

  const nextStatus =
    hasValidInvite || !community.requiresApprovalToJoin ? ('ACTIVE' as const) : ('PENDING' as const);

  await prisma.$transaction(async (tx) => {
    await tx.communityMember.upsert({
      where: { communityId_userId: { communityId: community.id, userId } },
      create: { communityId: community.id, userId, role: 'MEMBER', status: nextStatus },
      update: existing?.status === 'ACTIVE' ? {} : { status: nextStatus },
    });
    if (matchedInviteId) {
      await tx.communityInvite.update({
        where: { id: matchedInviteId },
        data: { useCount: { increment: 1 } },
      });
    }
  });

  if (nextStatus === 'PENDING') {
    const managers = await prisma.communityMember.findMany({
      where: { communityId: community.id, role: { in: COMMUNITY_ADMIN_ROLES }, status: 'ACTIVE' },
      select: { userId: true },
    });
    await dispatchNotifications({
      recipientIds: managers.map((m) => m.userId),
      excludeUserId: userId,
      type: 'ENROLLMENT_REQUEST',
      title: `Enrollment request: ${community.name}`,
      body: `${req.user!.displayName} requested enrollment access.`,
      linkUrl: `/subjects/${community.id}`,
    });
  } else {
    const publicChannels = await prisma.conversation.findMany({
      where: { communityId: community.id, isPrivate: false },
      select: { id: true },
    });
    const io = getSocketServer();
    if (io) {
      for (const ch of publicChannels) {
        io.in(`user:${userId}`).socketsJoin(`conv:${ch.id}`);
        io.to(`user:${userId}`).emit('conversation:updated', { conversationId: ch.id });
      }
    }
  }

  const full = await prisma.community.findUniqueOrThrow({
    where: { id: community.id },
    include: buildCommunityInclude(userId),
  });

  res.json({ community: serializeCommunity(full, full.members[0] ?? null, userId) });
});

communitiesRouter.post('/:id/leave', async (req, res) => {
  const userId = req.user!.id;
  const member = await assertCommunityMember(userId, req.params.id);
  if (member.role === 'OWNER') {
    throw new BadRequestError('Community owner cannot leave without transferring ownership');
  }

  await prisma.communityMember.delete({
    where: { communityId_userId: { communityId: req.params.id, userId } },
  });

  const channels = await prisma.conversation.findMany({
    where: { communityId: req.params.id },
    select: { id: true },
  });
  const io = getSocketServer();
  if (io) {
    for (const ch of channels) {
      io.in(`user:${userId}`).socketsLeave(`conv:${ch.id}`);
    }
  }

  res.json({ ok: true });
});

communitiesRouter.patch('/:id', async (req, res) => {
  const input = UpdateCommunitySchema.parse(req.body);
  const member = await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_ADMIN_ROLES);

  const existingComm = await prisma.community.findUniqueOrThrow({
    where: { id: req.params.id },
    select: { subjectKind: true },
  });

  const updated = await prisma.community.update({
    where: { id: req.params.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.subjectCode !== undefined ? { subjectCode: input.subjectCode } : {}),
      ...(input.subjectKind !== undefined && existingComm.subjectKind !== 'OFFICIAL'
        ? {
            subjectKind: input.subjectKind,
            ...(input.subjectKind === 'PERSONAL' ? { visibility: 'PRIVATE' } : {}),
          }
        : {}),
      ...(input.institution !== undefined ? { institution: input.institution } : {}),
      ...(input.department !== undefined ? { department: input.department } : {}),
      ...(input.semester !== undefined ? { semester: input.semester } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
      ...(input.requiresApprovalToJoin !== undefined
        ? { requiresApprovalToJoin: input.requiresApprovalToJoin }
        : {}),
      ...(input.allowStudentResources !== undefined
        ? { allowStudentResources: input.allowStudentResources }
        : {}),
      ...(input.requireResourceApproval !== undefined
        ? { requireResourceApproval: input.requireResourceApproval }
        : {}),
      ...(input.postingPolicy !== undefined ? { postingPolicy: input.postingPolicy } : {}),
      ...(input.membersCanInvite !== undefined ? { membersCanInvite: input.membersCanInvite } : {}),
      ...(input.iconUrl !== undefined ? { iconUrl: input.iconUrl } : {}),
    },
    include: buildCommunityInclude(req.user!.id),
  });

  const io = getSocketServer();
  if (io) {
    const linkedConversations = await prisma.conversation.findMany({
      where: { communityId: updated.id },
      select: { id: true },
    });
    for (const conv of linkedConversations) {
      io.to(`conv:${conv.id}`).emit('conversation:updated', { conversationId: conv.id });
    }
  }

  res.json({ community: serializeCommunity(updated, member, req.user!.id) });
});

communitiesRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  await assertCommunityMember(userId, req.params.id, ['OWNER']);
  await prisma.community.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
});

communitiesRouter.post('/:id/transfer-ownership', async (req, res) => {
  const { newOwnerId } = TransferOwnershipSchema.parse(req.body);
  const userId = req.user!.id;
  await assertCommunityMember(userId, req.params.id, ['OWNER']);

  if (newOwnerId === userId) {
    throw new BadRequestError('Select another active member to transfer ownership to');
  }

  const target = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: req.params.id, userId: newOwnerId } },
  });
  if (!target || target.status !== 'ACTIVE') {
    throw new BadRequestError('Target user must be an active member of this workspace');
  }

  const comm = await prisma.$transaction(async (tx) => {
    await tx.communityMember.update({
      where: { communityId_userId: { communityId: req.params.id, userId } },
      data: { role: 'ADMIN' },
    });
    await tx.communityMember.update({
      where: { id: target.id },
      data: { role: 'OWNER' },
    });
    return tx.community.update({
      where: { id: req.params.id },
      data: { ownerId: newOwnerId },
      select: { id: true, name: true, institutionId: true },
    });
  });

  await recordAuditLog({
    actorId: userId,
    institutionId: comm.institutionId,
    communityId: comm.id,
    action: 'OWNERSHIP_TRANSFERRED',
    targetType: 'SUBJECT',
    targetId: comm.id,
    metadata: { fromUserId: userId, toUserId: newOwnerId },
    ipAddress: req.ip ?? null,
  });

  await dispatchNotifications({
    recipientIds: [newOwnerId],
    excludeUserId: userId,
    type: 'ROLE_CHANGE',
    title: `Ownership transferred: ${comm.name}`,
    body: `You are now the Owner of ${comm.name}.`,
    linkUrl: `/subjects/${comm.id}`,
  });

  res.json({ ok: true, ownerId: newOwnerId });
});

communitiesRouter.get('/:id/invites', async (req, res) => {
  const member = await assertCommunityMember(req.user!.id, req.params.id);
  const comm = await prisma.community.findUniqueOrThrow({
    where: { id: req.params.id },
    select: { inviteCode: true, membersCanInvite: true },
  });
  if (!COMMUNITY_ADMIN_ROLES.includes(member.role) && !comm.membersCanInvite) {
    throw new ForbiddenError('Only workspace admins can manage invite links');
  }
  const invites = await prisma.communityInvite.findMany({
    where: { communityId: req.params.id, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  res.json({
    primaryInviteCode: comm.inviteCode,
    invites: invites.map(serializeCommunityInvite),
  });
});

communitiesRouter.post('/:id/invites', async (req, res) => {
  const input = CreateCommunityInviteSchema.parse(req.body ?? {});
  const member = await assertCommunityMember(req.user!.id, req.params.id);
  const comm = await prisma.community.findUniqueOrThrow({
    where: { id: req.params.id },
    select: { membersCanInvite: true },
  });
  if (!COMMUNITY_ADMIN_ROLES.includes(member.role) && !comm.membersCanInvite) {
    throw new ForbiddenError('Invite creation is restricted to workspace administrators');
  }

  const invite = await prisma.communityInvite.create({
    data: {
      communityId: req.params.id,
      code: generateInviteCode(),
      createdById: req.user!.id,
      label: input.label ?? null,
      maxUses: input.maxUses ?? null,
      expiresAt: input.expiresInHours ? new Date(Date.now() + input.expiresInHours * 3600 * 1000) : null,
    },
  });
  res.status(201).json({ invite: serializeCommunityInvite(invite) });
});

communitiesRouter.delete('/:id/invites/:inviteId', async (req, res) => {
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_ADMIN_ROLES);
  const inv = await prisma.communityInvite.findFirst({
    where: { id: req.params.inviteId, communityId: req.params.id, revokedAt: null },
  });
  if (!inv) throw new NotFoundError('Invite link not found');

  await prisma.communityInvite.update({
    where: { id: inv.id },
    data: { revokedAt: new Date() },
  });
  const comm = await prisma.community.findUnique({ where: { id: req.params.id }, select: { institutionId: true } });
  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: comm?.institutionId ?? null,
    communityId: req.params.id,
    action: 'INVITE_REVOKED',
    targetType: 'COMMUNITY_INVITE',
    targetId: inv.id,
    ipAddress: req.ip ?? null,
  });
  res.json({ ok: true });
});

communitiesRouter.post('/:id/invite-code/rotate', async (req, res) => {
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_ADMIN_ROLES);
  const nextCode = generateInviteCode();
  await prisma.community.update({
    where: { id: req.params.id },
    data: { inviteCode: nextCode },
  });
  res.json({ inviteCode: nextCode });
});

// ======================== SYLLABUS UNITS ========================
communitiesRouter.post('/:id/units', async (req, res) => {
  const input = CreateSubjectUnitSchema.parse(req.body);
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_MANAGER_ROLES);

  const count = await prisma.subjectUnit.count({ where: { communityId: req.params.id } });
  const unit = await prisma.subjectUnit.create({
    data: {
      communityId: req.params.id,
      title: input.title,
      description: input.description ?? null,
      orderIndex: input.orderIndex ?? count + 1,
    },
  });

  res.status(201).json({ unit: serializeSubjectUnit(unit) });
});

communitiesRouter.patch('/:id/units/:unitId', async (req, res) => {
  const input = UpdateSubjectUnitSchema.parse(req.body);
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_MANAGER_ROLES);

  const existing = await prisma.subjectUnit.findFirst({
    where: { id: req.params.unitId, communityId: req.params.id },
  });
  if (!existing) throw new NotFoundError('Unit not found in this subject');

  const unit = await prisma.subjectUnit.update({
    where: { id: existing.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.orderIndex !== undefined ? { orderIndex: input.orderIndex } : {}),
    },
  });

  res.json({ unit: serializeSubjectUnit(unit) });
});

communitiesRouter.delete('/:id/units/:unitId', async (req, res) => {
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_MANAGER_ROLES);
  await prisma.subjectUnit.deleteMany({
    where: { id: req.params.unitId, communityId: req.params.id },
  });
  res.json({ ok: true });
});

// ======================== REVISION & FLASHCARDS ========================
communitiesRouter.get('/:id/revision', async (req, res) => {
  const userId = req.user!.id;
  const communityId = req.params.id;
  await assertCommunityMember(userId, communityId);

  const [units, knowledgeCards, examResources, unresolvedDoubts, flashcards, deadlines] =
    await Promise.all([
      prisma.subjectUnit.findMany({
        where: { communityId },
        orderBy: [{ orderIndex: 'asc' }, { createdAt: 'asc' }],
        include: { revisionProgresses: { where: { userId } } },
      }),
      prisma.knowledgeCard.findMany({
        where: {
          communityId,
          OR: [{ authorId: userId }, { scope: 'SUBJECT', reviewStatus: 'APPROVED' }],
        },
        orderBy: { updatedAt: 'desc' },
        include: {
          author: { select: publicUserSelect },
          community: { select: { id: true, name: true } },
          unit: { select: { id: true, title: true } },
          sources: true,
          votes: true,
          bookmarks: true,
        },
      }),
      prisma.studyResource.findMany({
        where: {
          communityId,
          moderationStatus: 'APPROVED',
          category: { in: ['PYQ', 'IMPORTANT_QUESTIONS', 'NOTES', 'SLIDES'] },
        },
        orderBy: { createdAt: 'desc' },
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
        where: { communityId, status: 'OPEN' },
        orderBy: { createdAt: 'desc' },
        include: {
          author: { select: publicUserSelect },
          unit: { select: { id: true, title: true } },
          resource: { select: { id: true, title: true } },
          votes: true,
          answers: { include: { author: { select: publicUserSelect }, votes: true } },
        },
      }),
      prisma.flashcard.findMany({
        where: { communityId },
        orderBy: { createdAt: 'desc' },
        include: { progresses: { where: { userId } } },
      }),
      prisma.academicEvent.findMany({
        where: { communityId, startsAt: { gte: new Date() } },
        orderBy: { startsAt: 'asc' },
        include: {
          createdBy: { select: publicUserSelect },
          community: { select: { id: true, name: true } },
        },
      }),
    ]);

  const serializedUnits = units.map(serializeSubjectUnit);
  const completedCount = serializedUnits.filter((u) => u.completed).length;

  res.json({
    units: serializedUnits,
    progressSummary: {
      completedUnits: completedCount,
      totalUnits: serializedUnits.length,
      percentComplete:
        serializedUnits.length === 0 ? 0 : Math.round((completedCount / serializedUnits.length) * 100),
    },
    knowledgeCards: knowledgeCards.map((c) => serializeKnowledgeCard(c, userId)),
    examResources: examResources.map((r) => serializeStudyResource(r, userId)),
    unresolvedDoubts: unresolvedDoubts.map((q) => serializeQuestion(q, userId)),
    flashcards: flashcards.map(serializeFlashcard),
    deadlines: deadlines.map(serializeAcademicEvent),
  });
});

communitiesRouter.put('/:id/units/:unitId/revision', async (req, res) => {
  const input = UpdateRevisionProgressSchema.parse(req.body);
  const userId = req.user!.id;
  await assertCommunityMember(userId, req.params.id);

  const unit = await prisma.subjectUnit.findFirst({
    where: { id: req.params.unitId, communityId: req.params.id },
  });
  if (!unit) throw new NotFoundError('Unit not found in this subject');

  const progress = await prisma.revisionProgress.upsert({
    where: { userId_unitId: { userId, unitId: unit.id } },
    create: {
      userId,
      unitId: unit.id,
      completed: input.completed,
      completedAt: input.completed ? new Date() : null,
      notes: input.notes ?? null,
    },
    update: {
      completed: input.completed,
      completedAt: input.completed ? new Date() : null,
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    },
  });

  res.json({ progress });
});

communitiesRouter.post('/:id/flashcards', async (req, res) => {
  const input = CreateFlashcardSchema.parse({ ...req.body, communityId: req.params.id });
  const userId = req.user!.id;
  await assertCommunityMember(userId, req.params.id);

  const fc = await prisma.flashcard.create({
    data: {
      communityId: req.params.id,
      unitId: input.unitId ?? null,
      knowledgeCardId: input.knowledgeCardId ?? null,
      authorId: userId,
      front: input.front,
      back: input.back,
    },
    include: { progresses: { where: { userId } } },
  });

  res.status(201).json({ flashcard: serializeFlashcard(fc) });
});

communitiesRouter.post('/:id/flashcards/:flashcardId/rate', async (req, res) => {
  const { rating } = RateFlashcardSchema.parse(req.body);
  const userId = req.user!.id;
  await assertCommunityMember(userId, req.params.id);

  const fc = await prisma.flashcard.findUnique({ where: { id: req.params.flashcardId } });
  if (!fc || fc.communityId !== req.params.id) throw new NotFoundError('Flashcard not found');

  const intervalByRating: Record<typeof rating, number> = {
    REPEAT: 0,
    HARD: 1,
    OKAY: 3,
    EASY: 7,
  };
  const intervalDays = intervalByRating[rating];
  const nextReviewAt = new Date(Date.now() + intervalDays * 24 * 60 * 60 * 1000);

  await prisma.flashcardProgress.upsert({
    where: { userId_flashcardId: { userId, flashcardId: fc.id } },
    create: {
      userId,
      flashcardId: fc.id,
      rating,
      intervalDays,
      reviewCount: 1,
      nextReviewAt,
    },
    update: {
      rating,
      intervalDays,
      reviewCount: { increment: 1 },
      nextReviewAt,
    },
  });

  const updated = await prisma.flashcard.findUniqueOrThrow({
    where: { id: fc.id },
    include: { progresses: { where: { userId } } },
  });
  res.json({ flashcard: serializeFlashcard(updated) });
});

communitiesRouter.delete('/:id/flashcards/:flashcardId', async (req, res) => {
  const userId = req.user!.id;
  const member = await assertCommunityMember(userId, req.params.id);
  const fc = await prisma.flashcard.findUnique({ where: { id: req.params.flashcardId } });
  if (!fc || fc.communityId !== req.params.id) throw new NotFoundError('Flashcard not found');
  if (fc.authorId !== userId && !COMMUNITY_MANAGER_ROLES.includes(member.role)) {
    throw new ForbiddenError('Cannot delete this flashcard');
  }
  await prisma.flashcard.delete({ where: { id: fc.id } });
  res.json({ ok: true });
});

// ======================== MEMBERS & CHANNELS ========================
communitiesRouter.get('/:id/members', async (req, res) => {
  await assertCommunityMember(req.user!.id, req.params.id);

  const members = await prisma.communityMember.findMany({
    where: { communityId: req.params.id },
    orderBy: [{ status: 'asc' }, { role: 'asc' }, { joinedAt: 'asc' }],
    include: { user: { select: publicUserSelect } },
  });

  res.json({
    members: members.map((m) => ({
      userId: m.userId,
      role: m.role,
      status: m.status,
      isFacultyAssigned: m.isFacultyAssigned,
      mutedUntil: m.mutedUntil ? m.mutedUntil.toISOString() : null,
      joinedAt: m.joinedAt.toISOString(),
      user: serializeUser(m.user),
    })),
  });
});

// Admin / Faculty enrolls or updates member status (ACTIVE / PENDING / REMOVED / SUSPENDED)
communitiesRouter.post('/:id/enrollments', async (req, res) => {
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_ADMIN_ROLES);
  const input = z
    .object({
      userIds: z.array(z.string().uuid()).min(1).max(100),
      role: z.enum(['ADMIN', 'MODERATOR', 'MEMBER']).default('MEMBER'),
    })
    .parse(req.body);

  const comm = await prisma.community.findUniqueOrThrow({ where: { id: req.params.id } });

  for (const uid of input.userIds) {
    if (await isBlockedBetween(req.user!.id, uid)) {
      throw new ForbiddenError('Cannot add a blocked user to this subject', 'USER_BLOCKED');
    }
    if (comm.subjectKind === 'OFFICIAL' && comm.institutionId) {
      await assertInstitutionMember(uid, comm.institutionId);
    }
    await prisma.communityMember.upsert({
      where: { communityId_userId: { communityId: comm.id, userId: uid } },
      create: { communityId: comm.id, userId: uid, role: input.role, status: 'ACTIVE' },
      update: { status: 'ACTIVE', role: input.role },
    });
  }

  const channels = await prisma.conversation.findMany({
    where: { communityId: comm.id },
    select: { id: true },
  });
  const io = getSocketServer();
  if (io) {
    for (const ch of channels) {
      for (const uid of input.userIds) {
        io.in(`user:${uid}`).socketsJoin(`conv:${ch.id}`);
        io.to(`user:${uid}`).emit('conversation:updated', { conversationId: ch.id });
      }
    }
  }

  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: comm.institutionId,
    communityId: comm.id,
    action: 'ENROLLMENT_UPDATED',
    targetType: 'SUBJECT',
    targetId: comm.id,
    metadata: { enrolledUserIds: input.userIds, role: input.role },
    ipAddress: req.ip ?? null,
  });

  await dispatchNotifications({
    recipientIds: input.userIds,
    excludeUserId: req.user!.id,
    type: 'ENROLLMENT_APPROVED',
    title: `Enrolled in ${comm.name}`,
    body: `You now have access to ${comm.name} discussions, notes, and doubts.`,
    linkUrl: `/subjects/${comm.id}`,
  });

  res.status(201).json({ ok: true });
});

communitiesRouter.patch('/:id/members/:targetUserId/enrollment', async (req, res) => {
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_ADMIN_ROLES);
  const { status } = z
    .object({ status: z.enum(['ACTIVE', 'PENDING', 'REMOVED', 'SUSPENDED']) })
    .parse(req.body);

  const comm = await prisma.community.findUniqueOrThrow({ where: { id: req.params.id } });
  const target = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: req.params.id, userId: req.params.targetUserId } },
  });
  if (!target) throw new NotFoundError('Enrollment record not found');
  if (target.role === 'OWNER') throw new ForbiddenError('Cannot modify subject owner enrollment');

  const updated = await prisma.communityMember.update({
    where: { id: target.id },
    data: { status },
  });

  if (status === 'REMOVED' || status === 'SUSPENDED') {
    const channels = await prisma.conversation.findMany({
      where: { communityId: req.params.id },
      select: { id: true },
    });
    const io = getSocketServer();
    if (io) {
      for (const ch of channels) {
        io.in(`user:${req.params.targetUserId}`).socketsLeave(`conv:${ch.id}`);
      }
    }
  } else if (status === 'ACTIVE') {
    const publicChannels = await prisma.conversation.findMany({
      where: { communityId: req.params.id, isPrivate: false },
      select: { id: true },
    });
    const io = getSocketServer();
    if (io) {
      for (const ch of publicChannels) {
        io.in(`user:${req.params.targetUserId}`).socketsJoin(`conv:${ch.id}`);
        io.to(`user:${req.params.targetUserId}`).emit('conversation:updated', { conversationId: ch.id });
      }
    }
    await dispatchNotifications({
      recipientIds: [req.params.targetUserId],
      excludeUserId: req.user!.id,
      type: 'ENROLLMENT_APPROVED',
      title: `Enrollment approved: ${comm.name}`,
      body: `Your request to join ${comm.name} has been approved.`,
      linkUrl: `/subjects/${comm.id}`,
    });
  }

  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: comm.institutionId,
    communityId: comm.id,
    action: status === 'REMOVED' ? 'MEMBER_REMOVED' : 'ENROLLMENT_UPDATED',
    targetType: 'COMMUNITY_MEMBER',
    targetId: target.id,
    metadata: { targetUserId: req.params.targetUserId, status },
    ipAddress: req.ip ?? null,
  });

  res.json({ status: updated.status });
});

communitiesRouter.patch('/:id/members/:targetUserId/role', async (req, res) => {
  const { role } = UpdateMemberRoleSchema.parse(req.body);
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_ADMIN_ROLES);

  const comm = await prisma.community.findUniqueOrThrow({ where: { id: req.params.id } });
  const target = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: req.params.id, userId: req.params.targetUserId } },
  });
  if (!target) throw new NotFoundError('Community member not found');
  if (target.role === 'OWNER') throw new ForbiddenError('Cannot change the role of the community owner');

  const updated = await prisma.communityMember.update({
    where: { id: target.id },
    data: { role },
  });

  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: comm.institutionId,
    communityId: comm.id,
    action: 'ROLE_ASSIGNED',
    targetType: 'COMMUNITY_MEMBER',
    targetId: target.id,
    metadata: { targetUserId: req.params.targetUserId, role },
    ipAddress: req.ip ?? null,
  });

  await dispatchNotifications({
    recipientIds: [req.params.targetUserId],
    excludeUserId: req.user!.id,
    type: 'ROLE_CHANGE',
    title: 'Subject role updated',
    body: `Your role in ${comm.name} was updated to ${role}`,
    linkUrl: `/subjects/${req.params.id}`,
  });

  res.json({ role: updated.role });
});

communitiesRouter.post('/:id/members/:targetUserId/mute', async (req, res) => {
  const minutes = Math.min(Math.max(Number(req.body?.minutes ?? 60), 0), 10080);
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_MANAGER_ROLES);

  const target = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: req.params.id, userId: req.params.targetUserId } },
  });
  if (!target || target.role === 'OWNER') throw new ForbiddenError('Cannot mute this member');

  const mutedUntil = minutes === 0 ? null : new Date(Date.now() + minutes * 60 * 1000);
  await prisma.communityMember.update({
    where: { id: target.id },
    data: { mutedUntil },
  });

  res.json({ ok: true, mutedUntil: mutedUntil ? mutedUntil.toISOString() : null });
});

communitiesRouter.delete('/:id/members/:targetUserId', async (req, res) => {
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_MANAGER_ROLES);

  const target = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: req.params.id, userId: req.params.targetUserId } },
  });
  if (!target) throw new NotFoundError('Member not found');
  if (target.role === 'OWNER') throw new ForbiddenError('Cannot remove the community owner');

  const comm = await prisma.community.findUnique({ where: { id: req.params.id }, select: { institutionId: true } });
  await prisma.communityMember.update({
    where: { id: target.id },
    data: { status: 'REMOVED' },
  });
  const channels = await prisma.conversation.findMany({
    where: { communityId: req.params.id },
    select: { id: true },
  });
  const io = getSocketServer();
  if (io) {
    for (const ch of channels) {
      io.in(`user:${req.params.targetUserId}`).socketsLeave(`conv:${ch.id}`);
    }
  }
  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: comm?.institutionId ?? null,
    communityId: req.params.id,
    action: 'MEMBER_REMOVED',
    targetType: 'COMMUNITY_MEMBER',
    targetId: target.id,
    metadata: { targetUserId: req.params.targetUserId },
    ipAddress: req.ip ?? null,
  });
  res.json({ ok: true });
});

communitiesRouter.post('/:id/channels', async (req, res) => {
  const input = CreateChannelSchema.parse(req.body);
  const userId = req.user!.id;
  await assertCommunityMember(userId, req.params.id, COMMUNITY_ADMIN_ROLES);

  const channel = await prisma.conversation.create({
    data: {
      type: 'CHANNEL',
      title: input.title.toLowerCase().replace(/\s+/g, '-'),
      description: input.description ?? null,
      communityId: req.params.id,
      isPrivate: input.isPrivate,
      isAnnouncementOnly: input.isAnnouncementOnly,
      createdById: userId,
      participants: {
        create: { userId, role: 'ADMIN' },
      },
    },
    include: channelInclude,
  });

  const io = getSocketServer();
  if (io) {
    if (!input.isPrivate) {
      const members = await prisma.communityMember.findMany({
        where: { communityId: req.params.id, status: 'ACTIVE' },
        select: { userId: true },
      });
      for (const m of members) {
        io.in(`user:${m.userId}`).socketsJoin(`conv:${channel.id}`);
        io.to(`user:${m.userId}`).emit('conversation:updated', { conversationId: channel.id });
      }
    } else {
      io.in(`user:${userId}`).socketsJoin(`conv:${channel.id}`);
      io.to(`user:${userId}`).emit('conversation:updated', { conversationId: channel.id });
    }
  }

  res.status(201).json({ channel: serializeConversation(channel, 0, userId) });
});

communitiesRouter.delete('/:id/channels/:channelId', async (req, res) => {
  await assertCommunityMember(req.user!.id, req.params.id, COMMUNITY_ADMIN_ROLES);

  const deleted = await prisma.conversation.deleteMany({
    where: {
      id: req.params.channelId,
      communityId: req.params.id,
      type: 'CHANNEL',
    },
  });
  if (deleted.count === 0) throw new NotFoundError('Channel not found');

  const io = getSocketServer();
  if (io) {
    io.to(`conv:${req.params.channelId}`).emit('conversation:updated', { conversationId: req.params.channelId });
    io.in(`conv:${req.params.channelId}`).socketsLeave(`conv:${req.params.channelId}`);
  }

  res.json({ ok: true });
});
