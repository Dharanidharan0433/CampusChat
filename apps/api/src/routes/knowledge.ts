import { Router } from 'express';
import {
  CreateKnowledgeCardSchema,
  ReviewKnowledgeCardSchema,
  UpdateKnowledgeCardSchema,
} from '@mca/shared';
import { BadRequestError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { publicUserSelect, serializeKnowledgeCard } from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import {
  assertCommunityMember,
  assertConversationAccess,
  COMMUNITY_MANAGER_ROLES,
} from '../services/permissions.js';

export const knowledgeRouter = Router();
knowledgeRouter.use(requireAuth, requireVerifiedEmail);

const knowledgeInclude = {
  author: { select: publicUserSelect },
  community: { select: { id: true, name: true } },
  unit: { select: { id: true, title: true } },
  sources: true,
  votes: true,
  bookmarks: true,
} as const;

knowledgeRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q ?? '').trim();
  const scope = req.query.scope ? String(req.query.scope) : undefined;
  const communityId = req.query.communityId ? String(req.query.communityId) : undefined;
  const unitId = req.query.unitId ? String(req.query.unitId) : undefined;

  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true, role: true },
  });
  const joinedIds = memberships.map((m) => m.communityId);

  if (communityId) {
    await assertCommunityMember(userId, communityId);
  }

  const cards = await prisma.knowledgeCard.findMany({
    where: {
      ...(scope === 'PERSONAL' || scope === 'SUBJECT' ? { scope } : {}),
      ...(communityId ? { communityId } : {}),
      ...(unitId ? { unitId } : {}),
      AND: [
        {
          OR: [
            { authorId: userId },
            ...(joinedIds.length > 0
              ? [
                  {
                    scope: 'SUBJECT' as const,
                    communityId: { in: joinedIds },
                    reviewStatus: 'APPROVED' as const,
                  },
                ]
              : []),
          ],
        },
        ...(q
          ? [
              {
                OR: [
                  { title: { contains: q, mode: 'insensitive' as const } },
                  { topic: { contains: q, mode: 'insensitive' as const } },
                  { explanation: { contains: q, mode: 'insensitive' as const } },
                  { tags: { has: q.toLowerCase() } },
                ],
              },
            ]
          : []),
      ],
    },
    orderBy: { updatedAt: 'desc' },
    take: 60,
    include: knowledgeInclude,
  });

  res.json({ cards: cards.map((c) => serializeKnowledgeCard(c, userId)) });
});

knowledgeRouter.post('/', async (req, res) => {
  const input = CreateKnowledgeCardSchema.parse(req.body);
  const userId = req.user!.id;

  if (input.scope === 'SUBJECT' && !input.communityId) {
    throw new BadRequestError('A subject communityId is required for shared subject knowledge cards');
  }

  let myMemberRole: string | null = null;
  if (input.communityId) {
    const member = await assertCommunityMember(userId, input.communityId);
    myMemberRole = member.role;
  }

  // Validate source conversation & messages with strict privacy checks
  let verifiedConversationId: string | null = input.sourceConversationId ?? null;
  const sourceRecords: Array<{ messageId: string; sourceAuthor: string; quotedBody: string }> = [];

  if (input.sourceMessageIds.length > 0) {
    const messages = await prisma.message.findMany({
      where: { id: { in: input.sourceMessageIds } },
      include: {
        sender: { select: { displayName: true } },
        conversation: true,
      },
    });

    if (messages.length !== input.sourceMessageIds.length) {
      throw new NotFoundError('One or more source messages were not found');
    }

    for (const msg of messages) {
      if (msg.deletedAt) {
        throw new BadRequestError('Deleted messages cannot be converted into knowledge cards');
      }
      await assertConversationAccess(userId, msg.conversationId);

      // Private DM / external Group conversations cannot be published into shared subject cards without belonging to that subject
      if (input.scope === 'SUBJECT') {
        if (msg.conversation.type === 'DIRECT' || msg.conversation.isPrivate) {
          throw new ForbiddenError(
            'Private or direct messages cannot be published as shared subject knowledge. Save as a personal knowledge card instead.',
            'PRIVATE_SOURCE_FORBIDDEN',
          );
        }
        if (msg.conversation.communityId !== input.communityId) {
          throw new ForbiddenError(
            'Source messages for a shared subject card must originate from that subject workspace',
            'CROSS_SUBJECT_FORBIDDEN',
          );
        }
      } else if (msg.conversation.type === 'DIRECT' && !input.confirmPrivateConsent) {
        // Require explicit consent flag when saving private DMs even personally
        // (Clients pass confirmPrivateConsent: true after user confirms)
        throw new ForbiddenError('Explicit consent is required to save private messages as knowledge');
      }

      verifiedConversationId = verifiedConversationId ?? msg.conversationId;
      sourceRecords.push({
        messageId: msg.id,
        sourceAuthor: msg.sender.displayName,
        quotedBody: msg.body || '[Attachment]',
      });
    }
  }

  if (input.unitId && input.communityId) {
    const unit = await prisma.subjectUnit.findFirst({
      where: { id: input.unitId, communityId: input.communityId },
    });
    if (!unit) throw new BadRequestError('Selected unit does not belong to this subject');
  }

  let requiresMod = false;
  if (input.scope === 'SUBJECT' && input.communityId) {
    const comm = await prisma.community.findUnique({
      where: { id: input.communityId },
      select: { requireResourceApproval: true },
    });
    requiresMod = Boolean(comm?.requireResourceApproval);
  }

  const reviewStatus =
    input.scope === 'PERSONAL' ||
    !requiresMod ||
    (myMemberRole && COMMUNITY_MANAGER_ROLES.includes(myMemberRole as never))
      ? 'APPROVED'
      : 'PENDING';

  const card = await prisma.knowledgeCard.create({
    data: {
      title: input.title,
      topic: input.topic,
      explanation: input.explanation,
      tags: input.tags.map((t) => t.toLowerCase()),
      scope: input.scope,
      communityId: input.communityId ?? null,
      unitId: input.unitId ?? null,
      authorId: userId,
      sourceConversationId: verifiedConversationId,
      reviewStatus,
      sources: {
        create: sourceRecords,
      },
    },
    include: knowledgeInclude,
  });

  res.status(201).json({ card: serializeKnowledgeCard(card, userId) });
});

knowledgeRouter.patch('/:id', async (req, res) => {
  const input = UpdateKnowledgeCardSchema.parse(req.body);
  const userId = req.user!.id;

  const existing = await prisma.knowledgeCard.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Knowledge card not found');

  let allowed = existing.authorId === userId;
  if (!allowed && existing.communityId) {
    const member = await prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId: existing.communityId, userId } },
    });
    if (member && COMMUNITY_MANAGER_ROLES.includes(member.role)) allowed = true;
  }
  if (!allowed) throw new ForbiddenError('Cannot edit this knowledge card');

  const updated = await prisma.knowledgeCard.update({
    where: { id: existing.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.topic !== undefined ? { topic: input.topic } : {}),
      ...(input.explanation !== undefined ? { explanation: input.explanation } : {}),
      ...(input.tags !== undefined ? { tags: input.tags.map((t) => t.toLowerCase()) } : {}),
      ...(input.unitId !== undefined ? { unitId: input.unitId } : {}),
    },
    include: knowledgeInclude,
  });

  res.json({ card: serializeKnowledgeCard(updated, userId) });
});

knowledgeRouter.patch('/:id/review', async (req, res) => {
  const { reviewStatus } = ReviewKnowledgeCardSchema.parse(req.body);
  const userId = req.user!.id;

  const existing = await prisma.knowledgeCard.findUnique({ where: { id: req.params.id } });
  if (!existing || !existing.communityId) {
    throw new NotFoundError('Subject knowledge card not found');
  }

  await assertCommunityMember(userId, existing.communityId, COMMUNITY_MANAGER_ROLES);

  const updated = await prisma.knowledgeCard.update({
    where: { id: existing.id },
    data: { reviewStatus, reviewedById: userId },
    include: knowledgeInclude,
  });

  res.json({ card: serializeKnowledgeCard(updated, userId) });
});

knowledgeRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.knowledgeCard.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Knowledge card not found');

  let allowed = existing.authorId === userId;
  if (!allowed && existing.communityId) {
    const member = await prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId: existing.communityId, userId } },
    });
    if (member && COMMUNITY_MANAGER_ROLES.includes(member.role)) allowed = true;
  }
  if (!allowed) throw new ForbiddenError('Cannot delete this knowledge card');

  await prisma.knowledgeCard.delete({ where: { id: existing.id } });
  res.json({ ok: true });
});

knowledgeRouter.post('/:id/vote', async (req, res) => {
  const userId = req.user!.id;
  const card = await prisma.knowledgeCard.findUnique({ where: { id: req.params.id } });
  if (!card) throw new NotFoundError('Knowledge card not found');
  if (card.communityId) await assertCommunityMember(userId, card.communityId);

  const existing = await prisma.knowledgeVote.findUnique({
    where: { userId_knowledgeCardId: { userId, knowledgeCardId: card.id } },
  });
  if (existing) {
    await prisma.knowledgeVote.delete({ where: { id: existing.id } });
  } else {
    await prisma.knowledgeVote.create({ data: { userId, knowledgeCardId: card.id } });
  }

  const votesCount = await prisma.knowledgeVote.count({ where: { knowledgeCardId: card.id } });
  res.json({ hasVoted: !existing, votesCount });
});

knowledgeRouter.post('/:id/bookmark', async (req, res) => {
  const userId = req.user!.id;
  const card = await prisma.knowledgeCard.findUnique({ where: { id: req.params.id } });
  if (!card) throw new NotFoundError('Knowledge card not found');
  if (card.communityId) await assertCommunityMember(userId, card.communityId);

  const existing = await prisma.knowledgeBookmark.findUnique({
    where: { userId_knowledgeCardId: { userId, knowledgeCardId: card.id } },
  });
  if (existing) {
    await prisma.knowledgeBookmark.delete({ where: { id: existing.id } });
  } else {
    await prisma.knowledgeBookmark.create({ data: { userId, knowledgeCardId: card.id } });
  }

  res.json({ isBookmarked: !existing });
});
