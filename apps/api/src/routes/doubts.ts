import { Router } from 'express';
import { CreateAnswerSchema, CreateQuestionSchema, QuestionStatusSchema } from '@mca/shared';
import { BadRequestError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import {
  publicUserSelect,
  serializeAnswer,
  serializeKnowledgeCard,
  serializeQuestion,
} from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { dispatchNotifications } from '../services/notifications.js';
import { assertCommunityMember, COMMUNITY_MANAGER_ROLES } from '../services/permissions.js';

export const doubtsRouter = Router();
doubtsRouter.use(requireAuth, requireVerifiedEmail);

const questionInclude = {
  author: { select: publicUserSelect },
  unit: { select: { id: true, title: true } },
  resource: { select: { id: true, title: true } },
  votes: true,
  answers: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      author: { select: publicUserSelect },
      votes: true,
    },
  },
} as const;

doubtsRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const communityId = req.query.communityId ? String(req.query.communityId) : undefined;
  const unitId = req.query.unitId ? String(req.query.unitId) : undefined;
  const resourceId = req.query.resourceId ? String(req.query.resourceId) : undefined;
  const statusRaw = req.query.status ? String(req.query.status) : '';
  const status = statusRaw ? QuestionStatusSchema.parse(statusRaw) : undefined;
  const q = String(req.query.q ?? '').trim();

  if (communityId) {
    await assertCommunityMember(userId, communityId);
  }

  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true },
  });
  const joinedIds = memberships.map((m) => m.communityId);

  const questions = joinedIds.length
    ? await prisma.academicQuestion.findMany({
        where: {
          communityId: communityId ?? { in: joinedIds },
          ...(unitId ? { unitId } : {}),
          ...(resourceId ? { resourceId } : {}),
          ...(status ? { status } : {}),
          ...(q
            ? {
                OR: [
                  { title: { contains: q, mode: 'insensitive' } },
                  { topic: { contains: q, mode: 'insensitive' } },
                  { body: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: 60,
        include: questionInclude,
      })
    : [];

  res.json({ questions: questions.map((item) => serializeQuestion(item, userId)) });
});

doubtsRouter.post('/', async (req, res) => {
  const input = CreateQuestionSchema.parse(req.body);
  const userId = req.user!.id;

  await assertCommunityMember(userId, input.communityId);

  if (input.unitId) {
    const unit = await prisma.subjectUnit.findFirst({
      where: { id: input.unitId, communityId: input.communityId },
    });
    if (!unit) throw new BadRequestError('Unit does not belong to this subject');
  }

  if (input.resourceId) {
    const resource = await prisma.studyResource.findUnique({ where: { id: input.resourceId } });
    if (!resource) throw new NotFoundError('Referenced resource not found');
    if (resource.communityId && resource.communityId !== input.communityId) {
      throw new ForbiddenError('Resource belongs to a different subject community');
    }
  }

  const created = await prisma.academicQuestion.create({
    data: {
      communityId: input.communityId,
      unitId: input.unitId ?? null,
      topic: input.topic,
      title: input.title,
      body: input.body,
      resourceId: input.resourceId ?? null,
      pdfPage: input.pdfPage ?? null,
      authorId: userId,
    },
    include: questionInclude,
  });

  res.status(201).json({ question: serializeQuestion(created, userId) });
});

doubtsRouter.post('/:id/answers', async (req, res) => {
  const { body } = CreateAnswerSchema.parse(req.body);
  const userId = req.user!.id;

  const question = await prisma.academicQuestion.findUnique({ where: { id: req.params.id } });
  if (!question) throw new NotFoundError('Question not found');

  await assertCommunityMember(userId, question.communityId);

  const author = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { academicRole: true, isVerifiedFaculty: true, displayName: true },
  });
  // Only verified faculty accounts approved by an institution admin receive the badge
  const isFacultyReviewed = author.isVerifiedFaculty;

  const answer = await prisma.academicAnswer.create({
    data: {
      questionId: question.id,
      authorId: userId,
      body,
      isFacultyReviewed,
    },
    include: {
      author: { select: publicUserSelect },
      votes: true,
    },
  });

  if (question.authorId !== userId) {
    await dispatchNotifications({
      recipientIds: [question.authorId],
      excludeUserId: userId,
      type: 'DOUBT_ANSWERED',
      title: `${author.displayName} answered your doubt`,
      body: question.title,
      linkUrl: `/subjects/${question.communityId}?tab=doubts`,
    });
  }

  res.status(201).json({
    answer: serializeAnswer(answer, question.acceptedAnswerId, userId),
  });
});

doubtsRouter.post('/:id/accept/:answerId', async (req, res) => {
  const userId = req.user!.id;
  const question = await prisma.academicQuestion.findUnique({ where: { id: req.params.id } });
  if (!question) throw new NotFoundError('Question not found');

  const member = await assertCommunityMember(userId, question.communityId);
  const isMod = COMMUNITY_MANAGER_ROLES.includes(member.role);
  if (question.authorId !== userId && !isMod) {
    throw new ForbiddenError('Only the question author or subject moderator can accept an answer');
  }

  const answer = await prisma.academicAnswer.findFirst({
    where: { id: req.params.answerId, questionId: question.id },
  });
  if (!answer) throw new NotFoundError('Answer not found for this question');

  const updated = await prisma.academicQuestion.update({
    where: { id: question.id },
    data: {
      acceptedAnswerId: answer.id,
      status: 'RESOLVED',
    },
    include: questionInclude,
  });

  if (answer.authorId !== userId) {
    await dispatchNotifications({
      recipientIds: [answer.authorId],
      excludeUserId: userId,
      type: 'DOUBT_ACCEPTED',
      title: 'Your answer was marked accepted',
      body: question.title,
      linkUrl: `/subjects/${question.communityId}?tab=doubts`,
    });
  }

  res.json({ question: serializeQuestion(updated, userId) });
});

doubtsRouter.post('/:id/vote', async (req, res) => {
  const userId = req.user!.id;
  const question = await prisma.academicQuestion.findUnique({ where: { id: req.params.id } });
  if (!question) throw new NotFoundError('Question not found');
  await assertCommunityMember(userId, question.communityId);

  const existing = await prisma.questionVote.findUnique({
    where: { userId_questionId: { userId, questionId: question.id } },
  });
  if (existing) {
    await prisma.questionVote.delete({ where: { id: existing.id } });
  } else {
    await prisma.questionVote.create({ data: { userId, questionId: question.id } });
  }
  const votesCount = await prisma.questionVote.count({ where: { questionId: question.id } });
  res.json({ hasVoted: !existing, votesCount });
});

doubtsRouter.post('/answers/:answerId/vote', async (req, res) => {
  const userId = req.user!.id;
  const answer = await prisma.academicAnswer.findUnique({
    where: { id: req.params.answerId },
    include: { question: true },
  });
  if (!answer) throw new NotFoundError('Answer not found');
  await assertCommunityMember(userId, answer.question.communityId);

  const existing = await prisma.answerVote.findUnique({
    where: { userId_answerId: { userId, answerId: answer.id } },
  });
  if (existing) {
    await prisma.answerVote.delete({ where: { id: existing.id } });
  } else {
    await prisma.answerVote.create({ data: { userId, answerId: answer.id } });
  }
  const votesCount = await prisma.answerVote.count({ where: { answerId: answer.id } });
  res.json({ hasVoted: !existing, votesCount });
});

doubtsRouter.post('/answers/:answerId/to-knowledge', async (req, res) => {
  const userId = req.user!.id;
  const answer = await prisma.academicAnswer.findUnique({
    where: { id: req.params.answerId },
    include: {
      author: { select: { displayName: true } },
      question: true,
    },
  });
  if (!answer) throw new NotFoundError('Answer not found');
  await assertCommunityMember(userId, answer.question.communityId);

  const card = await prisma.knowledgeCard.create({
    data: {
      title: answer.question.title,
      topic: answer.question.topic,
      explanation: answer.body,
      tags: ['doubt-resolution'],
      scope: 'SUBJECT',
      communityId: answer.question.communityId,
      unitId: answer.question.unitId,
      authorId: userId,
      reviewStatus: 'APPROVED',
      sources: {
        create: {
          sourceAuthor: answer.author.displayName,
          quotedBody: `Q: ${answer.question.title}\nA: ${answer.body}`,
        },
      },
    },
    include: {
      author: { select: publicUserSelect },
      community: { select: { id: true, name: true } },
      unit: { select: { id: true, title: true } },
      sources: true,
      votes: true,
      bookmarks: true,
    },
  });

  res.status(201).json({ card: serializeKnowledgeCard(card, userId) });
});
